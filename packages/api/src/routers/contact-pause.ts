import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
	requireTenantMembership,
	requireTenantWriteAccess,
} from "../authorization/tenant-access";
import { protectedProcedure, router } from "../index";
import {
	clearContactPause,
	getContactPause,
	isPauseActive,
	resolveContactTenantId,
	setContactPause,
} from "../instagram/pause";

/**
 * Pausa humana por contato (frente Instagram, item 2) para qualquer
 * canal: a tela de Contatos e a conversa usam estes procedimentos. O
 * motor respeita a pausa em WhatsApp, Instagram, Getfy/webhook,
 * agendamento, retomada de sessão e continuação após delay.
 */
export const contactPauseRouter = router({
	get: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), contactId: z.string().min(1) }),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const tenantId = await resolveContactTenantId(ctx.db, input.contactId);
			if (tenantId !== input.tenantId) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Contato não encontrado nesta organização",
				});
			}
			const pause = await getContactPause(ctx.db, input.contactId);
			return { pause: isPauseActive(pause) ? pause : null };
		}),

	/** hours: null = sem prazo; 0 = retomar agora. */
	set: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				contactId: z.string().min(1),
				hours: z
					.number()
					.min(0)
					.max(24 * 365)
					.nullable(),
				reason: z.string().trim().max(300).optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireTenantWriteAccess(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const tenantId = await resolveContactTenantId(ctx.db, input.contactId);
			if (tenantId !== input.tenantId) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Contato não encontrado nesta organização",
				});
			}
			if (input.hours === 0) {
				await clearContactPause(ctx.db, input.contactId);
				return { pause: null };
			}
			const pause = await setContactPause(ctx.db, {
				contactId: input.contactId,
				tenantId: input.tenantId,
				pausedUntil:
					input.hours === null
						? null
						: new Date(Date.now() + input.hours * 3600 * 1000),
				reason: input.reason || "Pausa manual do atendimento",
				source: "contato",
				pausedByUserId: ctx.session.user.id,
			});
			return { pause };
		}),
});
