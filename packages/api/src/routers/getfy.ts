import { TRPCError } from "@trpc/server";
import { flow } from "@whatsapp-flow/db/schema/device";
import {
	getfyEventFlow,
	getfyReceivedEvent,
} from "@whatsapp-flow/db/schema/getfy";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { requireTenantMembership } from "../authorization/tenant-access";
import { protectedProcedure, router } from "../index";
import { GETFY_EVENT_SLUGS, GETFY_EVENTS } from "../integrations/getfy";

/**
 * Configuração da integração com o Getfy: mapeamento evento → fluxo e
 * últimos eventos recebidos. O recebimento em si é o endpoint HTTP
 * POST /api/integracoes/getfy/:tenantId/webhook (apps/server).
 *
 * Item 13: vários fluxos por evento com filtro por produto/oferta.
 * listMappings/setMapping continuam sendo a regra geral (sem filtro) de
 * cada evento — compatível com o mapeamento antigo de 1 fluxo.
 * listRules/addRule/removeRule gerenciam as regras com filtro.
 */

const semFiltro = and(
	isNull(getfyEventFlow.productId),
	isNull(getfyEventFlow.offerId),
	isNull(getfyEventFlow.productNameContains),
	isNull(getfyEventFlow.offerNameContains),
);

async function requireOwner(
	db: Parameters<typeof requireTenantMembership>[0],
	tenantId: string,
	userId: string,
) {
	const membership = await requireTenantMembership(db, tenantId, userId);
	if (membership.role !== "owner") {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Só o dono da organização pode alterar a integração com o Getfy",
		});
	}
	return membership;
}
export const getfyRouter = router({
	/** Todos os eventos do Getfy com o fluxo mapeado (ou null). */
	listMappings: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const rows = await ctx.db
				.select({
					event: getfyEventFlow.event,
					flowId: getfyEventFlow.flowId,
					isActive: getfyEventFlow.isActive,
					flowName: flow.name,
					flowStatus: flow.status,
				})
				.from(getfyEventFlow)
				.innerJoin(flow, eq(getfyEventFlow.flowId, flow.id))
				.where(and(eq(getfyEventFlow.tenantId, input.tenantId), semFiltro));
			const byEvent = new Map(rows.map((row) => [row.event, row]));
			return GETFY_EVENTS.map((event) => ({
				event: event.slug,
				label: event.label,
				flowId: byEvent.get(event.slug)?.flowId ?? null,
				flowName: byEvent.get(event.slug)?.flowName ?? null,
				flowStatus: byEvent.get(event.slug)?.flowStatus ?? null,
				isActive: byEvent.get(event.slug)?.isActive ?? true,
			}));
		}),

	/** Define (ou remove, com flowId null) a regra geral de um evento. */
	setMapping: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				event: z.enum(GETFY_EVENT_SLUGS),
				flowId: z.string().min(1).nullable(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireOwner(ctx.db, input.tenantId, ctx.session.user.id);
			if (!input.flowId) {
				await ctx.db
					.delete(getfyEventFlow)
					.where(
						and(
							eq(getfyEventFlow.tenantId, input.tenantId),
							eq(getfyEventFlow.event, input.event),
							semFiltro,
						),
					);
				return { event: input.event, flowId: null };
			}
			const [flowRow] = await ctx.db
				.select({ id: flow.id })
				.from(flow)
				.where(
					and(eq(flow.id, input.flowId), eq(flow.tenantId, input.tenantId)),
				)
				.limit(1);
			if (!flowRow) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Fluxo não encontrado nesta organização",
				});
			}
			const [existing] = await ctx.db
				.select({ id: getfyEventFlow.id })
				.from(getfyEventFlow)
				.where(
					and(
						eq(getfyEventFlow.tenantId, input.tenantId),
						eq(getfyEventFlow.event, input.event),
						semFiltro,
					),
				)
				.limit(1);
			if (existing) {
				await ctx.db
					.update(getfyEventFlow)
					.set({ flowId: input.flowId, isActive: true, updatedAt: new Date() })
					.where(eq(getfyEventFlow.id, existing.id));
			} else {
				await ctx.db.insert(getfyEventFlow).values({
					id: crypto.randomUUID(),
					tenantId: input.tenantId,
					event: input.event,
					flowId: input.flowId,
					isActive: true,
				});
			}
			return { event: input.event, flowId: input.flowId };
		}),

	/** Todas as regras (geral + filtradas), maior prioridade primeiro. */
	listRules: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			return ctx.db
				.select({
					id: getfyEventFlow.id,
					event: getfyEventFlow.event,
					flowId: getfyEventFlow.flowId,
					flowName: flow.name,
					flowStatus: flow.status,
					productId: getfyEventFlow.productId,
					offerId: getfyEventFlow.offerId,
					productNameContains: getfyEventFlow.productNameContains,
					offerNameContains: getfyEventFlow.offerNameContains,
					priority: getfyEventFlow.priority,
					isActive: getfyEventFlow.isActive,
				})
				.from(getfyEventFlow)
				.innerJoin(flow, eq(getfyEventFlow.flowId, flow.id))
				.where(eq(getfyEventFlow.tenantId, input.tenantId))
				.orderBy(desc(getfyEventFlow.priority), getfyEventFlow.createdAt);
		}),

	/** Adiciona uma regra com filtro por produto/oferta (item 13). */
	addRule: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				event: z.enum(GETFY_EVENT_SLUGS),
				flowId: z.string().min(1),
				productId: z.string().trim().max(120).optional(),
				offerId: z.string().trim().max(120).optional(),
				productNameContains: z.string().trim().max(120).optional(),
				offerNameContains: z.string().trim().max(120).optional(),
				priority: z.number().int().min(-100).max(100).default(0),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const [flowRow] = await ctx.db
				.select({ id: flow.id })
				.from(flow)
				.where(
					and(eq(flow.id, input.flowId), eq(flow.tenantId, input.tenantId)),
				)
				.limit(1);
			if (!flowRow) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Fluxo não encontrado nesta organização",
				});
			}
			const id = crypto.randomUUID();
			try {
				await ctx.db.insert(getfyEventFlow).values({
					id,
					tenantId: input.tenantId,
					event: input.event,
					flowId: input.flowId,
					productId: input.productId || null,
					offerId: input.offerId || null,
					productNameContains: input.productNameContains || null,
					offerNameContains: input.offerNameContains || null,
					priority: input.priority,
					isActive: true,
				});
			} catch {
				throw new TRPCError({
					code: "CONFLICT",
					message: "Já existe uma regra igual (mesmo evento, fluxo e filtros)",
				});
			}
			return { id };
		}),

	/** Remove uma regra pelo id. */
	removeRule: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				ruleId: z.string().min(1),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireOwner(ctx.db, input.tenantId, ctx.session.user.id);
			await ctx.db
				.delete(getfyEventFlow)
				.where(
					and(
						eq(getfyEventFlow.id, input.ruleId),
						eq(getfyEventFlow.tenantId, input.tenantId),
					),
				);
			return { ok: true };
		}),

	/** Últimos eventos recebidos do Getfy, com o resultado. */
	recentEvents: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				limit: z.number().int().min(1).max(100).default(20),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			return ctx.db
				.select({
					id: getfyReceivedEvent.id,
					event: getfyReceivedEvent.event,
					orderId: getfyReceivedEvent.orderId,
					contactPhone: getfyReceivedEvent.contactPhone,
					contactEmail: getfyReceivedEvent.contactEmail,
					status: getfyReceivedEvent.status,
					resultDetail: getfyReceivedEvent.resultDetail,
					attempts: getfyReceivedEvent.attempts,
					createdAt: getfyReceivedEvent.createdAt,
					flowName: flow.name,
				})
				.from(getfyReceivedEvent)
				.leftJoin(flow, eq(getfyReceivedEvent.flowId, flow.id))
				.where(eq(getfyReceivedEvent.tenantId, input.tenantId))
				.orderBy(desc(getfyReceivedEvent.createdAt))
				.limit(input.limit);
		}),
});
