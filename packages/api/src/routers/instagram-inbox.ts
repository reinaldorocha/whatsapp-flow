import { TRPCError } from "@trpc/server";
import { contact, contactTag, tag } from "@whatsapp-flow/db/schema/contact";
import { inboxMessage, inboxThread } from "@whatsapp-flow/db/schema/inbox";
import { instagramContact } from "@whatsapp-flow/db/schema/instagram";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
	requireTenantMembership,
	requireTenantWriteAccess,
} from "../authorization/tenant-access";
import { protectedProcedure, router } from "../index";
import {
	createGuardedInstagramClient,
	getInstagramSendState,
	INSTAGRAM_WINDOW_MS,
	instagramThreadKey,
} from "../instagram/guard";
import {
	clearContactPause,
	getContactPause,
	isPauseActive,
	setContactPause,
} from "../instagram/pause";
import {
	requireInstagramAccount,
	requireInstagramToken,
} from "../instagram/router-helpers";
import { createInstagramClientFromEnv } from "../instagram/service";

/**
 * Caixa de entrada do Instagram (frente Instagram, item 3): conversas do
 * device-sombra (inbox_thread/inbox_message), histórico, painel do
 * contato (tags, seguidor, opt-out, pausa) e resposta manual de DM —
 * que pausa a automação do contato por 24h (item 2).
 */

async function requireIgContact(
	db: Parameters<typeof requireTenantMembership>[0],
	accountId: string,
	instagramContactId: string,
) {
	const [row] = await db
		.select()
		.from(instagramContact)
		.where(
			and(
				eq(instagramContact.id, instagramContactId),
				eq(instagramContact.accountId, accountId),
			),
		)
		.limit(1);
	if (!row) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Contato do Instagram não encontrado nesta conta",
		});
	}
	return row;
}

export const instagramInboxRouter = router({
	/** Conversas da conta, mais recentes primeiro. */
	listConversations: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				limit: z.number().int().min(1).max(100).default(50),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			const threads = await ctx.db
				.select({
					id: inboxThread.id,
					threadKey: inboxThread.threadKey,
					contactId: inboxThread.contactId,
					contactName: inboxThread.contactName,
					lastMessageText: inboxThread.lastMessageText,
					lastMessageAt: inboxThread.lastMessageAt,
					unreadCount: inboxThread.unreadCount,
				})
				.from(inboxThread)
				.where(eq(inboxThread.deviceId, account.deviceId))
				.orderBy(desc(inboxThread.lastMessageAt))
				.limit(input.limit);
			if (!threads.length) return [];
			const igContacts = await ctx.db
				.select()
				.from(instagramContact)
				.where(eq(instagramContact.accountId, account.id));
			const byContactId = new Map(
				igContacts.map((row) => [row.contactId, row]),
			);
			const pauses = await Promise.all(
				threads.map((thread) =>
					thread.contactId
						? getContactPause(ctx.db, thread.contactId)
						: Promise.resolve(null),
				),
			);
			return threads.map((thread, index) => {
				const igContact = thread.contactId
					? byContactId.get(thread.contactId)
					: undefined;
				const pause = pauses[index] ?? null;
				return {
					...thread,
					instagramContactId: igContact?.id ?? null,
					igsid: igContact?.igsid ?? null,
					username: igContact?.username ?? thread.contactName,
					profilePictureUrl: igContact?.profilePictureUrl ?? null,
					optOut: igContact?.optOut ?? false,
					pause: isPauseActive(pause) ? pause : null,
				};
			});
		}),

	/** Histórico + painel do contato + estado da janela de 24h/pausa. */
	getConversation: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				instagramContactId: z.string().min(1),
				limit: z.number().int().min(1).max(300).default(100),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			const igContact = await requireIgContact(
				ctx.db,
				account.id,
				input.instagramContactId,
			);
			const [thread] = await ctx.db
				.select()
				.from(inboxThread)
				.where(
					and(
						eq(inboxThread.deviceId, account.deviceId),
						eq(inboxThread.threadKey, instagramThreadKey(igContact.igsid)),
					),
				)
				.limit(1);
			const messages = thread
				? await ctx.db
						.select({
							id: inboxMessage.id,
							direction: inboxMessage.direction,
							messageType: inboxMessage.messageType,
							text: inboxMessage.text,
							deliveryStatus: inboxMessage.deliveryStatus,
							error: inboxMessage.error,
							createdAt: inboxMessage.createdAt,
						})
						.from(inboxMessage)
						.where(eq(inboxMessage.threadId, thread.id))
						.orderBy(desc(inboxMessage.createdAt))
						.limit(input.limit)
				: [];
			if (thread && thread.unreadCount > 0) {
				await ctx.db
					.update(inboxThread)
					.set({ unreadCount: 0, updatedAt: new Date() })
					.where(eq(inboxThread.id, thread.id));
			}
			const [unified] = await ctx.db
				.select({
					id: contact.id,
					name: contact.name,
					email: contact.email,
					phoneNumber: contact.phoneNumber,
				})
				.from(contact)
				.where(eq(contact.id, igContact.contactId))
				.limit(1);
			const tagRows = await ctx.db
				.select({ name: tag.name })
				.from(contactTag)
				.innerJoin(tag, eq(contactTag.tagId, tag.id))
				.where(
					inArray(contactTag.contactId, [
						igContact.contactId,
						...(igContact.unifiedContactId ? [igContact.unifiedContactId] : []),
					]),
				);
			const pause = await getContactPause(ctx.db, igContact.contactId);
			const sendState = await getInstagramSendState(ctx.db, {
				accountId: account.id,
				deviceId: account.deviceId,
				igsid: igContact.igsid,
			});
			const windowExpiresAt = sendState.lastInboundAt
				? new Date(sendState.lastInboundAt.getTime() + INSTAGRAM_WINDOW_MS)
				: null;
			return {
				contact: {
					instagramContactId: igContact.id,
					contactId: igContact.contactId,
					unifiedContactId: igContact.unifiedContactId,
					igsid: igContact.igsid,
					username: igContact.username,
					name: igContact.name ?? unified?.name ?? null,
					profilePictureUrl: igContact.profilePictureUrl,
					isFollower: igContact.isFollower,
					optOut: igContact.optOut,
					email: unified?.email ?? null,
					phoneNumber: unified?.phoneNumber ?? null,
					lastInteractionAt: igContact.lastInteractionAt,
					tags: [...new Set(tagRows.map((row) => row.name))],
				},
				messages: messages.reverse(),
				pause: isPauseActive(pause) ? pause : null,
				windowOpen: Boolean(
					windowExpiresAt && windowExpiresAt.getTime() > Date.now(),
				),
				windowExpiresAt,
				outboundLastHour: sendState.outboundLastHour,
			};
		}),

	/**
	 * Resposta manual de DM: envia pelas proteções (janela de 24h e teto)
	 * e pausa a automação do contato por 24h para o humano assumir.
	 */
	sendManualMessage: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				instagramContactId: z.string().min(1),
				text: z.string().trim().min(1).max(1000),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireTenantWriteAccess(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			const igContact = await requireIgContact(
				ctx.db,
				account.id,
				input.instagramContactId,
			);
			const client = createGuardedInstagramClient({
				db: ctx.db,
				base: createInstagramClientFromEnv(),
				accountId: account.id,
				deviceId: account.deviceId,
				igsid: igContact.igsid,
				contactId: igContact.contactId,
				username: igContact.username,
				kind: "manual",
			});
			try {
				await client.sendDirectMessage({
					igUserId: account.igUserId,
					recipientId: igContact.igsid,
					accessToken: requireInstagramToken(account),
					text: input.text,
				});
			} catch (error) {
				if (error instanceof TRPCError) throw error;
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error
							? error.message
							: "Não foi possível enviar a DM",
				});
			}
			const pause = await setContactPause(ctx.db, {
				contactId: igContact.contactId,
				tenantId: input.tenantId,
				pausedUntil: new Date(Date.now() + 24 * 3600 * 1000),
				reason: "Atendimento humano pela caixa de entrada do Instagram",
				source: "instagram-inbox",
				pausedByUserId: ctx.session.user.id,
			});
			return { ok: true, pause };
		}),

	/** Pausa/retoma a automação do contato a partir da conversa. */
	setPause: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				instagramContactId: z.string().min(1),
				/** Horas de pausa; null = sem prazo; 0 = retomar agora. */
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
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			const igContact = await requireIgContact(
				ctx.db,
				account.id,
				input.instagramContactId,
			);
			if (input.hours === 0) {
				await clearContactPause(ctx.db, igContact.contactId);
				return { pause: null };
			}
			const pause = await setContactPause(ctx.db, {
				contactId: igContact.contactId,
				tenantId: input.tenantId,
				pausedUntil:
					input.hours === null
						? null
						: new Date(Date.now() + input.hours * 3600 * 1000),
				reason: input.reason || "Pausa manual na caixa de entrada",
				source: "instagram-inbox",
				pausedByUserId: ctx.session.user.id,
			});
			return { pause };
		}),

	/**
	 * Edita as tags do contato pela conversa (paridade UaiFlow: painel da
	 * caixa de entrada editava tags). Nomes separados; tag inexistente é
	 * criada para o usuário. Aplica no contato-sombra e no unificado,
	 * que é como a tela exibe (união dos dois).
	 */
	setContactTags: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				instagramContactId: z.string().min(1),
				tagNames: z.array(z.string().trim().min(1).max(60)).max(30),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireTenantWriteAccess(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			const igContact = await requireIgContact(
				ctx.db,
				account.id,
				input.instagramContactId,
			);
			const names = [
				...new Map(
					input.tagNames.map((name) => [name.toLowerCase(), name]),
				).values(),
			];
			const tagIds: string[] = [];
			for (const name of names) {
				const [existing] = await ctx.db
					.select({ id: tag.id })
					.from(tag)
					.where(and(eq(tag.userId, ctx.session.user.id), eq(tag.name, name)))
					.limit(1);
				if (existing) {
					tagIds.push(existing.id);
				} else {
					const id = crypto.randomUUID();
					await ctx.db
						.insert(tag)
						.values({ id, userId: ctx.session.user.id, name });
					tagIds.push(id);
				}
			}
			const contactIds = [
				igContact.contactId,
				...(igContact.unifiedContactId ? [igContact.unifiedContactId] : []),
			];
			for (const contactId of contactIds) {
				await ctx.db
					.delete(contactTag)
					.where(eq(contactTag.contactId, contactId));
				if (tagIds.length) {
					await ctx.db
						.insert(contactTag)
						.values(tagIds.map((tagId) => ({ contactId, tagId })));
				}
			}
			return { tags: names };
		}),
});
