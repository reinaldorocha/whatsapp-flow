import { TRPCError } from "@trpc/server";
import { user } from "@whatsapp-flow/db/schema/auth";
import {
	chatGroup,
	contact,
	groupParticipant,
	groupTag,
	tag,
} from "@whatsapp-flow/db/schema/contact";
import { device, flow } from "@whatsapp-flow/db/schema/device";
import {
	groupManualBroadcast,
	groupManualBroadcastRecipient,
} from "@whatsapp-flow/db/schema/group-broadcast";
import { inboxMessage, inboxThread } from "@whatsapp-flow/db/schema/inbox";
import { and, asc, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { z } from "zod";
import {
	requireTenantMembership,
	requireTenantWriteAccess,
} from "../authorization/tenant-access";
import { enqueueJob } from "../engine/job-queue";
import { groupBroadcastJobIdempotencyKey } from "../engine/job-types";
import {
	type BroadcastTargetGroup,
	type GroupManualMessageInput,
	groupReplyBlockReason,
	resolveBroadcastTargets,
	validateBroadcastInterval,
	validateGroupManualMessage,
} from "../groups/manual";
import { friendlySendError, sendManualMessageToGroup } from "../groups/service";
import { protectedProcedure, router } from "../index";
import { deriveMessageOrigin, originLabel } from "./whatsapp-inbox";

/**
 * Conversa do grupo + disparo manual para grupos (frente B).
 *
 * Tudo escopado pela organização (tenantId + membro ativo + device da
 * organização). Grupo só existe no WhatsApp QR (Baileys): device Meta
 * oficial/Instagram recebe erro/aviso claro em pt-BR. O histórico é o
 * mesmo da caixa de entrada (inbox_thread chat_type=group +
 * inbox_message com origem recebida/automação/manual e, desde a
 * migração 0012, o participante remetente nas recebidas).
 */

type Db = Parameters<typeof requireTenantMembership>[0];

const tenantInput = z.object({ tenantId: z.string().min(1) });

const messageInput = z.object({
	type: z.enum([
		"text",
		"image",
		"video",
		"audio",
		"document",
		"sticker",
		"link-preview",
	]),
	text: z.string().max(4000).nullish(),
	mediaUrl: z.string().max(2048).nullish(),
	fileName: z.string().max(255).nullish(),
	mimetype: z.string().max(120).nullish(),
	linkUrl: z.string().max(2048).nullish(),
	linkTitle: z.string().max(300).nullish(),
	linkDescription: z.string().max(1000).nullish(),
	mentionMode: z.enum(["nenhuma", "todos", "selecionados"]).default("nenhuma"),
	mentionJids: z.array(z.string().min(1).max(80)).max(1024).default([]),
});

const groupSelection = {
	id: chatGroup.id,
	deviceId: chatGroup.deviceId,
	jid: chatGroup.jid,
	subject: chatGroup.subject,
	description: chatGroup.description,
	participantCount: chatGroup.participantCount,
	isMember: chatGroup.isMember,
	source: chatGroup.source,
	updatedAt: chatGroup.updatedAt,
	deviceName: device.name,
	provider: device.provider,
	deviceStatus: device.status,
	devicePhone: device.displayPhoneNumber,
};

type GroupRow = {
	id: string;
	deviceId: string;
	jid: string;
	subject: string;
	description: string | null;
	participantCount: number;
	isMember: boolean;
	source: string;
	updatedAt: Date;
	deviceName: string;
	provider: string;
	deviceStatus: string;
	devicePhone: string | null;
};

async function loadGroup(
	db: Db,
	tenantId: string,
	groupId: string,
): Promise<GroupRow> {
	const [row] = await db
		.select(groupSelection)
		.from(chatGroup)
		.innerJoin(device, eq(chatGroup.deviceId, device.id))
		.where(and(eq(chatGroup.id, groupId), eq(device.tenantId, tenantId)))
		.limit(1);
	if (!row) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Grupo não encontrado nesta organização.",
		});
	}
	return row as GroupRow;
}

async function tagsByGroup(db: Db, groupIds: string[]) {
	const map = new Map<string, { id: string; name: string }[]>();
	if (groupIds.length === 0) return map;
	const rows = await db
		.select({ groupId: groupTag.groupId, id: tag.id, name: tag.name })
		.from(groupTag)
		.innerJoin(tag, eq(groupTag.tagId, tag.id))
		.where(inArray(groupTag.groupId, groupIds))
		.orderBy(asc(tag.name));
	for (const row of rows) {
		const list = map.get(row.groupId) ?? [];
		list.push({ id: row.id, name: row.name });
		map.set(row.groupId, list);
	}
	return map;
}

async function participantsOf(db: Db, group: GroupRow) {
	const rows = await db
		.select({
			id: groupParticipant.id,
			jid: groupParticipant.jid,
			role: groupParticipant.role,
		})
		.from(groupParticipant)
		.where(eq(groupParticipant.groupId, group.id))
		.orderBy(asc(groupParticipant.jid));
	if (rows.length === 0) return [];
	const contacts = await db
		.select({
			jid: contact.jid,
			name: contact.name,
			pushName: contact.pushName,
			phoneNumber: contact.phoneNumber,
		})
		.from(contact)
		.where(
			and(
				eq(contact.deviceId, group.deviceId),
				inArray(
					contact.jid,
					rows.map((row) => row.jid),
				),
			),
		);
	const byJid = new Map(contacts.map((row) => [row.jid, row]));
	return rows.map((row) => {
		const found = byJid.get(row.jid);
		const phone =
			found?.phoneNumber ??
			(row.jid.endsWith("@s.whatsapp.net")
				? (row.jid.split("@")[0]?.replace(/\D/g, "") ?? null)
				: null);
		return {
			id: row.id,
			jid: row.jid,
			role: row.role,
			name: found?.name ?? found?.pushName ?? null,
			phone,
		};
	});
}

/** Grupos da seleção (ids diretos ∪ grupos com alguma das tags). */
async function resolveSelection(
	db: Db,
	tenantId: string,
	groupIds: string[],
	tagIds: string[],
): Promise<GroupRow[]> {
	const conditions = [eq(device.tenantId, tenantId)];
	const selectors = [];
	if (groupIds.length) selectors.push(inArray(chatGroup.id, groupIds));
	if (tagIds.length) {
		const tagged = await db
			.select({ groupId: groupTag.groupId })
			.from(groupTag)
			.where(inArray(groupTag.tagId, tagIds));
		const taggedIds = [...new Set(tagged.map((row) => row.groupId))];
		if (taggedIds.length) selectors.push(inArray(chatGroup.id, taggedIds));
	}
	if (selectors.length === 0) return [];
	conditions.push(or(...selectors) as never);
	const rows = await db
		.select(groupSelection)
		.from(chatGroup)
		.innerJoin(device, eq(chatGroup.deviceId, device.id))
		.where(and(...conditions))
		.orderBy(asc(chatGroup.subject))
		.limit(500);
	return rows as GroupRow[];
}

function toTarget(group: GroupRow): BroadcastTargetGroup {
	return {
		id: group.id,
		deviceId: group.deviceId,
		jid: group.jid,
		subject: group.subject,
		provider: group.provider,
		deviceStatus: group.deviceStatus,
		isMember: group.isMember,
	};
}

function mediaUrlFromRaw(raw: unknown): string | null {
	if (!raw || typeof raw !== "object") return null;
	const manual = (raw as Record<string, unknown>).manualGroupMessage;
	if (manual && typeof manual === "object") {
		const record = manual as Record<string, unknown>;
		if (typeof record.mediaUrl === "string") return record.mediaUrl;
		if (typeof record.linkUrl === "string") return record.linkUrl;
	}
	return null;
}

export const groupConversationRouter = router({
	/** Grupos da organização (lista + seleção do disparo). */
	listGroups: protectedProcedure
		.input(
			tenantInput.extend({
				search: z.string().trim().max(120).optional(),
				deviceId: z.string().min(1).optional(),
				limit: z.number().int().min(1).max(500).default(200),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const conditions = [eq(device.tenantId, input.tenantId)];
			if (input.deviceId)
				conditions.push(eq(chatGroup.deviceId, input.deviceId));
			if (input.search) {
				const term = `%${input.search.replace(/[%_\\]/g, "\\$&")}%`;
				conditions.push(
					or(
						ilike(chatGroup.subject, term),
						ilike(chatGroup.description, term),
						ilike(chatGroup.jid, term),
					) as never,
				);
			}
			const rows = (await ctx.db
				.select(groupSelection)
				.from(chatGroup)
				.innerJoin(device, eq(chatGroup.deviceId, device.id))
				.where(and(...conditions))
				.orderBy(desc(chatGroup.updatedAt))
				.limit(input.limit)) as GroupRow[];
			const tags = await tagsByGroup(
				ctx.db,
				rows.map((row) => row.id),
			);
			const threads = rows.length
				? await ctx.db
						.select({
							groupId: inboxThread.groupId,
							lastMessageText: inboxThread.lastMessageText,
							lastMessageAt: inboxThread.lastMessageAt,
							unreadCount: inboxThread.unreadCount,
						})
						.from(inboxThread)
						.where(
							inArray(
								inboxThread.groupId,
								rows.map((row) => row.id),
							),
						)
						.orderBy(desc(inboxThread.lastMessageAt))
				: [];
			const threadByGroup = new Map<string, (typeof threads)[number]>();
			for (const thread of threads) {
				if (thread.groupId && !threadByGroup.has(thread.groupId)) {
					threadByGroup.set(thread.groupId, thread);
				}
			}
			return rows.map((row) => ({
				...row,
				tags: tags.get(row.id) ?? [],
				lastMessageText: threadByGroup.get(row.id)?.lastMessageText ?? null,
				lastMessageAt: threadByGroup.get(row.id)?.lastMessageAt ?? null,
				unreadCount: threadByGroup.get(row.id)?.unreadCount ?? 0,
				canUseGroups: row.provider === "baileys",
			}));
		}),

	/** Tags usadas em grupos da organização (seleção do disparo por tag). */
	listGroupTags: protectedProcedure
		.input(tenantInput)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const rows = await ctx.db
				.select({ id: tag.id, name: tag.name, groupId: groupTag.groupId })
				.from(groupTag)
				.innerJoin(tag, eq(groupTag.tagId, tag.id))
				.innerJoin(chatGroup, eq(groupTag.groupId, chatGroup.id))
				.innerJoin(device, eq(chatGroup.deviceId, device.id))
				.where(eq(device.tenantId, input.tenantId))
				.orderBy(asc(tag.name));
			const byId = new Map<
				string,
				{ id: string; name: string; groupCount: number }
			>();
			for (const row of rows) {
				const entry = byId.get(row.id) ?? {
					id: row.id,
					name: row.name,
					groupCount: 0,
				};
				entry.groupCount += 1;
				byId.set(row.id, entry);
			}
			return [...byId.values()];
		}),

	/** Participantes (união dos grupos pedidos) para escolher menções. */
	listParticipants: protectedProcedure
		.input(
			tenantInput.extend({
				groupIds: z.array(z.string().min(1)).min(1).max(200),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const groups = await resolveSelection(
				ctx.db,
				input.tenantId,
				input.groupIds,
				[],
			);
			const byJid = new Map<
				string,
				{
					jid: string;
					name: string | null;
					phone: string | null;
					role: string;
					groupIds: string[];
				}
			>();
			for (const group of groups) {
				for (const participant of await participantsOf(ctx.db, group)) {
					const entry = byJid.get(participant.jid) ?? {
						jid: participant.jid,
						name: participant.name,
						phone: participant.phone,
						role: participant.role,
						groupIds: [],
					};
					entry.groupIds.push(group.id);
					if (!entry.name && participant.name) entry.name = participant.name;
					byJid.set(participant.jid, entry);
				}
			}
			return [...byJid.values()].sort((a, b) =>
				(a.name ?? a.phone ?? a.jid).localeCompare(b.name ?? b.phone ?? b.jid),
			);
		}),

	/** Conversa do grupo: histórico com remetente/origem + participantes. */
	getConversation: protectedProcedure
		.input(
			tenantInput.extend({
				groupId: z.string().min(1),
				limit: z.number().int().min(1).max(500).default(200),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const group = await loadGroup(ctx.db, input.tenantId, input.groupId);
			const [thread] = await ctx.db
				.select({
					id: inboxThread.id,
					unreadCount: inboxThread.unreadCount,
					lastMessageAt: inboxThread.lastMessageAt,
				})
				.from(inboxThread)
				.where(
					and(
						eq(inboxThread.deviceId, group.deviceId),
						or(
							eq(inboxThread.groupId, group.id),
							eq(inboxThread.groupJid, group.jid),
							eq(inboxThread.chatJid, group.jid),
						),
					),
				)
				.orderBy(desc(inboxThread.lastMessageAt))
				.limit(1);

			const messageRows = thread
				? await ctx.db
						.select({
							id: inboxMessage.id,
							direction: inboxMessage.direction,
							origin: inboxMessage.origin,
							messageType: inboxMessage.messageType,
							text: inboxMessage.text,
							deliveryStatus: inboxMessage.deliveryStatus,
							error: inboxMessage.error,
							raw: inboxMessage.raw,
							groupSenderJid: inboxMessage.groupSenderJid,
							groupSenderName: inboxMessage.groupSenderName,
							groupSenderPhone: inboxMessage.groupSenderPhone,
							mentionedJids: inboxMessage.mentionedJids,
							mentionAll: inboxMessage.mentionAll,
							groupBroadcastId: inboxMessage.groupBroadcastId,
							sentAt: inboxMessage.sentAt,
							createdAt: inboxMessage.createdAt,
							flowName: flow.name,
							sentByName: user.name,
						})
						.from(inboxMessage)
						.leftJoin(flow, eq(inboxMessage.flowId, flow.id))
						.leftJoin(user, eq(inboxMessage.sentByUserId, user.id))
						.where(eq(inboxMessage.threadId, thread.id))
						.orderBy(desc(inboxMessage.createdAt), desc(inboxMessage.id))
						.limit(input.limit)
				: [];
			const messages = messageRows.reverse().map((message) => {
				const origin = deriveMessageOrigin(message);
				return {
					...message,
					raw: undefined,
					mediaUrl: mediaUrlFromRaw(message.raw),
					origin,
					originLabel: origin === "contato" ? "Recebida" : originLabel(origin),
				};
			});

			const blockReason = groupReplyBlockReason({
				provider: group.provider,
				deviceStatus: group.deviceStatus,
				isMember: group.isMember,
			});
			const tags = await tagsByGroup(ctx.db, [group.id]);
			return {
				group: { ...group, tags: tags.get(group.id) ?? [] },
				threadId: thread?.id ?? null,
				unreadCount: thread?.unreadCount ?? 0,
				messages,
				hasHistory: messages.length > 0,
				hasMoreMessages: messageRows.length >= input.limit,
				participants: await participantsOf(ctx.db, group),
				canReply: blockReason === null,
				replyBlockReason: blockReason,
			};
		}),

	markRead: protectedProcedure
		.input(tenantInput.extend({ groupId: z.string().min(1) }))
		.mutation(async ({ ctx, input }) => {
			await requireTenantWriteAccess(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const group = await loadGroup(ctx.db, input.tenantId, input.groupId);
			await ctx.db
				.update(inboxThread)
				.set({ unreadCount: 0, updatedAt: new Date() })
				.where(
					and(
						eq(inboxThread.deviceId, group.deviceId),
						or(
							eq(inboxThread.groupId, group.id),
							eq(inboxThread.groupJid, group.jid),
						),
					),
				);
			return { ok: true };
		}),

	/** Resposta manual na conversa do grupo (origem "manual"). */
	sendManualMessage: protectedProcedure
		.input(
			tenantInput.extend({
				groupId: z.string().min(1),
				message: messageInput,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireTenantWriteAccess(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const group = await loadGroup(ctx.db, input.tenantId, input.groupId);
			const blockReason = groupReplyBlockReason({
				provider: group.provider,
				deviceStatus: group.deviceStatus,
				isMember: group.isMember,
			});
			if (blockReason) {
				throw new TRPCError({ code: "BAD_REQUEST", message: blockReason });
			}
			const message = input.message as GroupManualMessageInput;
			const validation = validateGroupManualMessage(message);
			if (validation) {
				throw new TRPCError({ code: "BAD_REQUEST", message: validation });
			}
			try {
				return await sendManualMessageToGroup(ctx.db, {
					group: {
						id: group.id,
						deviceId: group.deviceId,
						jid: group.jid,
						subject: group.subject,
					},
					message,
					sentByUserId: ctx.session.user.id,
				});
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: friendlySendError(
						error instanceof Error ? error.message : null,
					),
				});
			}
		}),

	/** Prévia da seleção do disparo: quantos grupos, quais ficam fora. */
	previewBroadcast: protectedProcedure
		.input(
			tenantInput.extend({
				groupIds: z.array(z.string().min(1)).max(500).default([]),
				tagIds: z.array(z.string().min(1)).max(100).default([]),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const groups = await resolveSelection(
				ctx.db,
				input.tenantId,
				input.groupIds,
				input.tagIds,
			);
			const resolution = resolveBroadcastTargets(groups.map(toTarget));
			return {
				totalSelected: groups.length,
				totalTargets: resolution.targets.length,
				targets: resolution.targets,
				rejected: resolution.rejected.map(({ group, reason }) => ({
					group,
					reason,
				})),
				warnings: resolution.warnings.map(({ group, warning }) => ({
					group,
					warning,
				})),
			};
		}),

	/**
	 * Disparo manual confirmado: cria o disparo + destinatários e
	 * enfileira o job (intervalo aleatório entre grupos). Grupos
	 * inelegíveis (Meta oficial, saiu do grupo) já nascem como erro no
	 * relatório. Exige `confirmado: true` (a tela mostra a revisão).
	 */
	createBroadcast: protectedProcedure
		.input(
			tenantInput.extend({
				groupIds: z.array(z.string().min(1)).max(500).default([]),
				tagIds: z.array(z.string().min(1)).max(100).default([]),
				message: messageInput,
				intervalMinSeconds: z.number().int().min(0).max(300).default(5),
				intervalMaxSeconds: z.number().int().min(0).max(300).default(15),
				confirmado: z.literal(true),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireTenantWriteAccess(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const message = input.message as GroupManualMessageInput;
			const validation =
				validateGroupManualMessage(message) ??
				validateBroadcastInterval(
					input.intervalMinSeconds,
					input.intervalMaxSeconds,
				);
			if (validation) {
				throw new TRPCError({ code: "BAD_REQUEST", message: validation });
			}
			const groups = await resolveSelection(
				ctx.db,
				input.tenantId,
				input.groupIds,
				input.tagIds,
			);
			if (groups.length === 0) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Selecione ao menos um grupo (direto ou por tag).",
				});
			}
			if (groups.length > 200) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Disparo limitado a 200 grupos por vez.",
				});
			}
			const resolution = resolveBroadcastTargets(groups.map(toTarget));
			const broadcastId = crypto.randomUUID();
			const now = new Date();
			await ctx.db.insert(groupManualBroadcast).values({
				id: broadcastId,
				tenantId: input.tenantId,
				createdByUserId: ctx.session.user.id,
				status:
					resolution.targets.length > 0 ? "pendente" : "concluido_com_erros",
				messageType: message.type,
				text: message.text?.trim() || null,
				mediaUrl: message.mediaUrl?.trim() || null,
				fileName: message.fileName?.trim() || null,
				mimetype: message.mimetype?.trim() || null,
				linkUrl: message.linkUrl?.trim() || null,
				linkTitle: message.linkTitle?.trim() || null,
				linkDescription: message.linkDescription?.trim() || null,
				mentionMode: message.mentionMode ?? "nenhuma",
				mentionJids: message.mentionJids ?? [],
				intervalMinSeconds: input.intervalMinSeconds,
				intervalMaxSeconds: input.intervalMaxSeconds,
				totalGroups: resolution.targets.length + resolution.rejected.length,
				sentGroups: 0,
				failedGroups: resolution.rejected.length,
				finishedAt: resolution.targets.length > 0 ? null : now,
				createdAt: now,
				updatedAt: now,
			});
			const recipientValues = [
				...resolution.targets.map((group) => ({
					id: crypto.randomUUID(),
					broadcastId,
					groupId: group.id,
					deviceId: group.deviceId,
					groupJid: group.jid,
					groupSubject: group.subject,
					status: "pendente" as const,
					error: null,
					createdAt: now,
					updatedAt: now,
				})),
				...resolution.rejected.map(({ group, reason }) => ({
					id: crypto.randomUUID(),
					broadcastId,
					groupId: group.id,
					deviceId: group.deviceId,
					groupJid: group.jid,
					groupSubject: group.subject,
					status: "erro" as const,
					error: reason,
					createdAt: now,
					updatedAt: now,
				})),
			];
			await ctx.db
				.insert(groupManualBroadcastRecipient)
				.values(recipientValues);
			if (resolution.targets.length > 0) {
				await enqueueJob(
					{
						kind: "group.broadcast",
						payload: { broadcastId },
						idempotencyKey: groupBroadcastJobIdempotencyKey(broadcastId),
					},
					ctx.db,
				);
			}
			return {
				broadcastId,
				totalGroups: recipientValues.length,
				pendingGroups: resolution.targets.length,
				rejectedGroups: resolution.rejected.length,
				warnings: resolution.warnings.map(({ group, warning }) => ({
					groupSubject: group.subject,
					warning,
				})),
			};
		}),

	/** Relatório do disparo, grupo a grupo. */
	getBroadcast: protectedProcedure
		.input(tenantInput.extend({ broadcastId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const [broadcast] = await ctx.db
				.select()
				.from(groupManualBroadcast)
				.where(
					and(
						eq(groupManualBroadcast.id, input.broadcastId),
						eq(groupManualBroadcast.tenantId, input.tenantId),
					),
				)
				.limit(1);
			if (!broadcast) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Disparo não encontrado nesta organização.",
				});
			}
			const recipients = await ctx.db
				.select()
				.from(groupManualBroadcastRecipient)
				.where(eq(groupManualBroadcastRecipient.broadcastId, broadcast.id))
				.orderBy(asc(groupManualBroadcastRecipient.createdAt));
			return { broadcast, recipients };
		}),

	listBroadcasts: protectedProcedure
		.input(
			tenantInput.extend({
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
				.select()
				.from(groupManualBroadcast)
				.where(eq(groupManualBroadcast.tenantId, input.tenantId))
				.orderBy(desc(groupManualBroadcast.createdAt))
				.limit(input.limit);
		}),
});
