import { TRPCError } from "@trpc/server";
import { flow } from "@whatsapp-flow/db/schema/device";
import {
	getfyEventFlow,
	getfyReceivedEvent,
} from "@whatsapp-flow/db/schema/getfy";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { requireTenantMembership } from "../authorization/tenant-access";
import { protectedProcedure, router } from "../index";
import { GETFY_EVENT_SLUGS, GETFY_EVENTS } from "../integrations/getfy";

/**
 * Configuração da integração com o Getfy: mapeamento evento → fluxo e
 * últimos eventos recebidos. O recebimento em si é o endpoint HTTP
 * POST /api/integracoes/getfy/:tenantId/webhook (apps/server).
 */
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
				.where(eq(getfyEventFlow.tenantId, input.tenantId));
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

	/** Define (ou remove, com flowId null) o fluxo de um evento. */
	setMapping: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				event: z.enum(GETFY_EVENT_SLUGS),
				flowId: z.string().min(1).nullable(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const membership = await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			if (membership.role !== "owner") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message:
						"Só o dono da organização pode alterar a integração com o Getfy",
				});
			}
			if (!input.flowId) {
				await ctx.db
					.delete(getfyEventFlow)
					.where(
						and(
							eq(getfyEventFlow.tenantId, input.tenantId),
							eq(getfyEventFlow.event, input.event),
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
			await ctx.db
				.insert(getfyEventFlow)
				.values({
					id: crypto.randomUUID(),
					tenantId: input.tenantId,
					event: input.event,
					flowId: input.flowId,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: [getfyEventFlow.tenantId, getfyEventFlow.event],
					set: { flowId: input.flowId, isActive: true, updatedAt: new Date() },
				});
			return { event: input.event, flowId: input.flowId };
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
