import { TRPCError } from "@trpc/server";
import { flow, flowExecutionLog } from "@whatsapp-flow/db/schema/device";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { normalizePhone } from "../contacts/phone";
import { executeFlow } from "../engine/flow-executor";
import { simulateFlow } from "../engine/whatsapp-node-actions";
import { organizationPermissionProcedure, router } from "../index";

/**
 * Ferramentas do fluxo (item 16 do ZapRei): simulador (testar com dados
 * fictícios, sem enviar nada) e reexecutar uma execução passada com as
 * mesmas variáveis/contato.
 */
export const fluxoFerramentasRouter = router({
	/** Simula o caminho do fluxo; não envia mensagem nem grava nada. */
	simular: organizationPermissionProcedure("organization.flows.read")
		.input(
			z.object({
				tenantId: z.string().min(1),
				nodes: z.array(
					z.object({
						id: z.string(),
						type: z.string(),
						data: z.record(z.string(), z.unknown()).default({}),
					}),
				),
				edges: z.array(
					z.object({
						source: z.string(),
						target: z.string(),
						sourceHandle: z.string().nullable().optional(),
					}),
				),
				variables: z.record(z.string(), z.string()).default({}),
				tags: z.array(z.string()).default([]),
				reply: z.string().default(""),
				phone: z.string().default(""),
			}),
		)
		.mutation(async ({ input }) => {
			return simulateFlow({
				nodes: input.nodes,
				edges: input.edges,
				variables: { ...input.variables },
				tags: input.tags,
				reply: input.reply,
				phone: input.phone,
			});
		}),

	/**
	 * Teste REAL do fluxo (paridade ZapRei "testar fluxo"): envia de verdade
	 * para o número informado, com variáveis fictícias. Separado do
	 * simulador (que não envia). Exige confirmação explícita e fluxo ativo
	 * publicado num dispositivo WhatsApp.
	 */
	testarReal: organizationPermissionProcedure("organization.flows.manage")
		.input(
			z.object({
				tenantId: z.string().min(1),
				flowId: z.string().min(1),
				phone: z.string().min(8).max(30),
				confirm: z.literal(true),
				variables: z.record(z.string(), z.string()).default({}),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const phone = normalizePhone(input.phone);
			if (!phone) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Informe um telefone válido com DDD para o teste real",
				});
			}
			const [flowRow] = await ctx.db
				.select()
				.from(flow)
				.where(
					and(
						eq(flow.id, input.flowId),
						eq(flow.tenantId, ctx.organization.id),
					),
				)
				.limit(1);
			if (!flowRow) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Fluxo não encontrado nesta organização",
				});
			}
			if (flowRow.status !== "active" || !flowRow.deviceId) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						"Para o teste real, o fluxo precisa estar ativo e publicado num dispositivo",
				});
			}
			const execution = await executeFlow(
				flowRow,
				phone,
				"Teste real do fluxo (número informado)",
				{
					triggerSource: "teste_real",
					contactKey: phone,
					variables: {
						nome: "Maria Exemplo",
						primeiro_nome: "Maria",
						email: "maria@exemplo.com",
						telefone: phone,
						produto: "Produto Exemplo",
						valor_formatado: "R$ 197,00",
						pedido_id: "12345",
						...input.variables,
						_teste_real: "1",
					},
				},
			);
			return {
				status: execution.status,
				logId: execution.logId ?? null,
				error: execution.error ?? null,
				phone,
			};
		}),

	/**
	 * Reexecuta uma execução passada: mesmo fluxo (versão atual dele),
	 * mesmo contato e mesmas variáveis iniciais gravadas no log.
	 * Atenção: envia de verdade (WhatsApp/e-mail), como a execução original.
	 */
	reexecutar: organizationPermissionProcedure("organization.flows.manage")
		.input(
			z.object({
				tenantId: z.string().min(1),
				executionLogId: z.string().min(1),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const [row] = await ctx.db
				.select({ log: flowExecutionLog, flowRow: flow })
				.from(flowExecutionLog)
				.innerJoin(flow, eq(flowExecutionLog.flowId, flow.id))
				.where(
					and(
						eq(flowExecutionLog.id, input.executionLogId),
						eq(flow.tenantId, ctx.organization.id),
					),
				)
				.limit(1);
			if (!row) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Execução não encontrada nesta organização",
				});
			}
			if (row.flowRow.status !== "active") {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: `O fluxo "${row.flowRow.name}" precisa estar ativo para reexecutar`,
				});
			}
			const variables = normalizeVariables(row.log.variables);
			const execution = await executeFlow(
				row.flowRow,
				row.log.contactNumber,
				`Reexecução da execução ${row.log.id}`,
				{
					triggerSource: "reexecucao",
					contactKey: row.log.contactKey,
					variables: {
						...variables,
						_reexecucao_de: row.log.id,
						// Execução original só por e-mail continua só por e-mail.
						...(row.log.contactNumber
							? {}
							: { _sem_whatsapp: variables._sem_whatsapp ?? "1" }),
					},
				},
			);
			return {
				status: execution.status,
				logId: execution.logId ?? null,
				error: execution.error ?? null,
			};
		}),
});

function normalizeVariables(value: unknown): Record<string, string> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const out: Record<string, string> = {};
	for (const [key, item] of Object.entries(value)) {
		if (typeof item === "string") out[key] = item;
		else if (typeof item === "number" || typeof item === "boolean")
			out[key] = String(item);
	}
	return out;
}
