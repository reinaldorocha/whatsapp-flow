import { TRPCError } from "@trpc/server";
import { user } from "@whatsapp-flow/db/schema/auth";
import { campaignOptOut } from "@whatsapp-flow/db/schema/campaign";
import {
	channel,
	chatGroup,
	contact,
	contactTag,
	tag,
} from "@whatsapp-flow/db/schema/contact";
import { device, flow } from "@whatsapp-flow/db/schema/device";
import { inboxMessage, inboxThread } from "@whatsapp-flow/db/schema/inbox";
import { contactAutomationPause } from "@whatsapp-flow/db/schema/instagram-extras";
import { connectionManager, sendDeviceMessage } from "@whatsapp-flow/whatsapp";
import {
	and,
	asc,
	desc,
	eq,
	gt,
	ilike,
	inArray,
	ne,
	or,
	sql,
} from "drizzle-orm";
import { z } from "zod";
import {
	requireTenantMembership,
	requireTenantWriteAccess,
} from "../authorization/tenant-access";
import { protectedProcedure, router } from "../index";
import {
	getContactPause,
	isPauseActive,
	setContactPause,
} from "../instagram/pause";

/**
 * Caixa de entrada do WhatsApp (frente caixa WhatsApp).
 *
 * Complementa o router antigo `inbox` (lista/histórico por dono do device,
 * sem compositor na tela): aqui tudo é escopado pela organização
 * (tenantId + membro ativo), só entram devices de WhatsApp (Baileys QR e
 * Meta oficial; o device-sombra do Instagram fica na caixa do Direct),
 * a conversa traz o painel do contato (tags, opt-out de campanhas, pausa,
 * canal/device, origem) e a resposta manual é registrada no histórico com
 * origem "manual" e pausa a automação do contato por 24h (pausa humana
 * existente, a mesma do Instagram/Contatos).
 *
 * Histórico: recebidas (Baileys e Meta) e enviadas pela automação já eram
 * persistidas em inbox_thread/inbox_message; a migração 0011 adiciona a
 * origem (contato/automacao/manual/campanha), quem respondeu manualmente
 * e o fluxo que enviou. Mensagens anteriores à 0011 têm origem nula:
 * recebidas são derivadas da direção; enviadas antigas aparecem como
 * "origem não registrada" (não dá para afirmar se foi automação ou manual).
 */

export const WHATSAPP_META_WINDOW_MS = 24 * 3600 * 1000;
export const MANUAL_REPLY_PAUSE_HOURS = 24;

export type WhatsappChatType = "private" | "group" | "channel" | "broadcast";
export type WhatsappProvider = "baileys" | "meta_cloud";

export type MessageOriginView =
	| "contato"
	| "automacao"
	| "manual"
	| "campanha"
	| "desconhecida";

/** Origem exibida: recebida é sempre do contato; enviada sem origem é antiga. */
export function deriveMessageOrigin(message: {
	direction: string;
	origin?: string | null;
}): MessageOriginView {
	if (message.direction === "inbound") return "contato";
	if (
		message.origin === "automacao" ||
		message.origin === "manual" ||
		message.origin === "campanha"
	) {
		return message.origin;
	}
	return "desconhecida";
}

export function originLabel(origin: MessageOriginView): string {
	switch (origin) {
		case "contato":
			return "Recebida";
		case "automacao":
			return "Automação";
		case "manual":
			return "Manual";
		case "campanha":
			return "Campanha";
		default:
			return "Enviada (origem não registrada)";
	}
}

export type ThreadRef = {
	id: string;
	deviceId: string;
	chatType: WhatsappChatType;
	chatJid: string | null;
	contactId: string | null;
	contactNumber: string | null;
	provider: WhatsappProvider;
};

/** JID de destino da resposta, ou null quando a conversa não tem destino válido. */
export function resolveReplyJid(thread: ThreadRef): string | null {
	if (thread.chatJid) return thread.chatJid;
	if (thread.chatType === "private" && thread.contactNumber) {
		return `${thread.contactNumber.replace(/\D/g, "")}@s.whatsapp.net`;
	}
	return null;
}

/**
 * Pode responder manualmente? Canal/newsletter e transmissão são só
 * leitura; na Meta oficial, texto livre só dentro da janela de 24h da
 * última mensagem recebida (fora dela a Meta exige template aprovado,
 * que esta caixa não envia). Devolve o motivo em pt-BR quando não pode.
 */
export function manualReplyBlockReason(input: {
	thread: ThreadRef;
	lastInboundAt: Date | null;
	now?: Date;
}): string | null {
	if (input.thread.chatType === "channel") {
		return "Canal/newsletter é só leitura: não dá para responder por aqui.";
	}
	if (input.thread.chatType === "broadcast") {
		return "Lista de transmissão é só leitura: não dá para responder por aqui.";
	}
	if (!resolveReplyJid(input.thread)) {
		return "Esta conversa não tem um destino válido para resposta.";
	}
	if (input.thread.provider === "meta_cloud") {
		const now = input.now ?? new Date();
		const open =
			input.lastInboundAt !== null &&
			now.getTime() - input.lastInboundAt.getTime() < WHATSAPP_META_WINDOW_MS;
		if (!open) {
			return "Janela de 24h da Meta fechada: fora dela só template aprovado (esta caixa envia texto livre). Aguarde o contato escrever ou use um fluxo com template.";
		}
	}
	return null;
}

export type ManualSendResult = {
	provider: WhatsappProvider;
	messageId: string | null;
	deliveryStatus: "sent" | "accepted";
	recorded: boolean;
	pauseApplied: boolean;
	pausedUntil: Date | null;
	warning: string | null;
};

export type ManualSendDeps = {
	/** Envio pelo provedor conectado (Baileys/Meta); injetável nos testes. */
	send: (
		deviceId: string,
		jid: string,
		message: { type: "text"; text: string },
	) => Promise<{
		provider: WhatsappProvider;
		messageId?: string;
		raw?: unknown;
	}>;
	/** Grava a mensagem manual no histórico (origem "manual"). */
	record: (input: {
		threadId: string;
		text: string;
		providerMessageId: string | null;
		deliveryStatus: "sent" | "accepted";
		raw: Record<string, unknown> | null;
		sentByUserId: string;
	}) => Promise<void>;
	/** Atualiza última mensagem/horário da conversa. */
	touchThread: (input: {
		threadId: string;
		text: string;
		at: Date;
	}) => Promise<void>;
	/** Pausa humana existente; devolve até quando ficou pausado. */
	pauseContact: (input: {
		contactId: string;
		tenantId: string;
		pausedUntil: Date;
		pausedByUserId: string;
	}) => Promise<Date | null>;
	emit?: (input: { deviceId: string; threadId: string }) => void;
	now?: () => Date;
};

function providerErrorMessage(error: unknown): string {
	const message = error instanceof Error ? error.message : "";
	if (/not connected/i.test(message)) {
		return "O dispositivo está desconectado. Reconecte o WhatsApp (QR ou Meta) e tente de novo.";
	}
	if (/device not found/i.test(message)) {
		return "Dispositivo não encontrado nesta organização.";
	}
	return (
		message || "Não foi possível enviar a mensagem pelo provedor conectado."
	);
}

/**
 * Resposta manual pelo painel: valida, envia pelo provedor conectado,
 * registra no histórico e pausa a automação do contato por 24h.
 * Grupo não tem um contato único: envia e registra, sem pausa.
 * Falha de registro/pausa depois do envio não desfaz o envio: volta
 * como aviso (recorded/pauseApplied/warning) para a tela mostrar.
 */
export async function sendManualWhatsappMessage(
	deps: ManualSendDeps,
	input: {
		thread: ThreadRef;
		tenantId: string;
		userId: string;
		text: string;
		lastInboundAt: Date | null;
	},
): Promise<ManualSendResult> {
	const text = input.text.trim();
	if (!text) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Escreva uma mensagem antes de enviar.",
		});
	}
	const now = deps.now?.() ?? new Date();
	const block = manualReplyBlockReason({
		thread: input.thread,
		lastInboundAt: input.lastInboundAt,
		now,
	});
	if (block) {
		throw new TRPCError({ code: "BAD_REQUEST", message: block });
	}
	const jid = resolveReplyJid(input.thread) as string;

	let sendResult: Awaited<ReturnType<ManualSendDeps["send"]>>;
	try {
		sendResult = await deps.send(input.thread.deviceId, jid, {
			type: "text",
			text,
		});
	} catch (error) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: providerErrorMessage(error),
		});
	}

	const deliveryStatus =
		sendResult.provider === "meta_cloud" ? "accepted" : "sent";
	const warnings: string[] = [];
	let recorded = true;
	try {
		await deps.record({
			threadId: input.thread.id,
			text,
			providerMessageId: sendResult.messageId ?? null,
			deliveryStatus,
			raw:
				sendResult.raw && typeof sendResult.raw === "object"
					? (sendResult.raw as Record<string, unknown>)
					: null,
			sentByUserId: input.userId,
		});
		await deps.touchThread({ threadId: input.thread.id, text, at: now });
	} catch {
		recorded = false;
		warnings.push(
			"A mensagem foi enviada, mas não foi possível registrar no histórico.",
		);
	}

	let pauseApplied = false;
	let pausedUntil: Date | null = null;
	if (input.thread.contactId) {
		pausedUntil = new Date(
			now.getTime() + MANUAL_REPLY_PAUSE_HOURS * 3600 * 1000,
		);
		try {
			pausedUntil =
				(await deps.pauseContact({
					contactId: input.thread.contactId,
					tenantId: input.tenantId,
					pausedUntil,
					pausedByUserId: input.userId,
				})) ?? pausedUntil;
			pauseApplied = true;
		} catch {
			pausedUntil = null;
			warnings.push(
				"A mensagem foi enviada, mas não foi possível pausar a automação do contato.",
			);
		}
	}

	deps.emit?.({ deviceId: input.thread.deviceId, threadId: input.thread.id });
	return {
		provider: sendResult.provider,
		messageId: sendResult.messageId ?? null,
		deliveryStatus,
		recorded,
		pauseApplied,
		pausedUntil,
		warning: warnings.length ? warnings.join(" ") : null,
	};
}

type Db = Parameters<typeof requireTenantMembership>[0];

const threadSelection = {
	id: inboxThread.id,
	deviceId: inboxThread.deviceId,
	chatType: inboxThread.chatType,
	chatJid: inboxThread.chatJid,
	contactId: inboxThread.contactId,
	groupId: inboxThread.groupId,
	channelId: inboxThread.channelId,
	contactNumber: inboxThread.contactNumber,
	contactName: inboxThread.contactName,
	lastMessageText: inboxThread.lastMessageText,
	lastMessageAt: inboxThread.lastMessageAt,
	unreadCount: inboxThread.unreadCount,
	deviceName: device.name,
	deviceProvider: device.provider,
	deviceStatus: device.status,
	devicePhone: device.phoneNumber,
	deviceDisplayPhone: device.displayPhoneNumber,
	contactRecordName: contact.name,
	contactPushName: contact.pushName,
	contactPhone: contact.phoneNumber,
	contactEmail: contact.email,
	contactSource: contact.source,
	contactAvatarUrl: contact.avatarUrl,
	groupSubject: chatGroup.subject,
	channelName: channel.name,
};

function threadQuery(db: Db) {
	return db
		.select(threadSelection)
		.from(inboxThread)
		.innerJoin(device, eq(inboxThread.deviceId, device.id))
		.leftJoin(contact, eq(inboxThread.contactId, contact.id))
		.leftJoin(chatGroup, eq(inboxThread.groupId, chatGroup.id))
		.leftJoin(channel, eq(inboxThread.channelId, channel.id));
}

type ThreadRow = Awaited<ReturnType<typeof threadQuery>>[number];

function toThreadView(row: ThreadRow) {
	const title =
		row.chatType === "group"
			? (row.groupSubject ?? row.chatJid ?? "Grupo")
			: row.chatType === "channel"
				? (row.channelName ?? row.chatJid ?? "Canal")
				: row.chatType === "broadcast"
					? (row.chatJid ?? "Transmissão")
					: (row.contactRecordName ??
						row.contactName ??
						row.contactPushName ??
						row.contactPhone ??
						row.contactNumber ??
						row.chatJid ??
						"Conversa");
	return {
		id: row.id,
		deviceId: row.deviceId,
		deviceName: row.deviceName,
		provider: row.deviceProvider as WhatsappProvider,
		deviceStatus: row.deviceStatus,
		devicePhone: row.deviceDisplayPhone ?? row.devicePhone,
		chatType: row.chatType as WhatsappChatType,
		chatJid: row.chatJid,
		contactId: row.contactId,
		title,
		contactNumber: row.contactPhone ?? row.contactNumber,
		contactName: row.contactRecordName ?? row.contactName,
		avatarUrl: row.contactAvatarUrl,
		lastMessageText: row.lastMessageText,
		lastMessageAt: row.lastMessageAt,
		unreadCount: row.unreadCount,
	};
}

async function loadThread(db: Db, tenantId: string, threadId: string) {
	const [row] = await threadQuery(db)
		.where(
			and(
				eq(inboxThread.id, threadId),
				eq(device.tenantId, tenantId),
				ne(device.provider, "instagram"),
			),
		)
		.limit(1);
	if (!row) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Conversa não encontrada nesta organização.",
		});
	}
	return row;
}

async function lastInboundAt(db: Db, threadId: string): Promise<Date | null> {
	const [row] = await db
		.select({ at: sql<string | null>`max(${inboxMessage.createdAt})` })
		.from(inboxMessage)
		.where(
			and(
				eq(inboxMessage.threadId, threadId),
				eq(inboxMessage.direction, "inbound"),
			),
		);
	return row?.at ? new Date(row.at) : null;
}

/** Contato da conversa; se a thread ainda não tem vínculo, tenta telefone/JID. */
async function resolveThreadContactId(
	db: Db,
	row: ThreadRow,
): Promise<string | null> {
	if (row.contactId) return row.contactId;
	if (row.chatType !== "private") return null;
	const conditions = [];
	if (row.chatJid) conditions.push(eq(contact.jid, row.chatJid));
	const number = row.contactNumber?.replace(/\D/g, "");
	if (number) conditions.push(eq(contact.phoneNumber, number));
	if (!conditions.length) return null;
	const [found] = await db
		.select({ id: contact.id })
		.from(contact)
		.where(and(eq(contact.deviceId, row.deviceId), or(...conditions)))
		.limit(1);
	return found?.id ?? null;
}

const tenantInput = z.object({ tenantId: z.string().min(1) });

export const whatsappInboxRouter = router({
	/** Devices de WhatsApp da organização (filtro da lista + estado). */
	listDevices: protectedProcedure
		.input(tenantInput)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const rows = await ctx.db
				.select({
					id: device.id,
					name: device.name,
					provider: device.provider,
					status: device.status,
					phoneNumber: device.phoneNumber,
					displayPhoneNumber: device.displayPhoneNumber,
				})
				.from(device)
				.where(
					and(
						eq(device.tenantId, input.tenantId),
						ne(device.provider, "instagram"),
					),
				)
				.orderBy(asc(device.name));
			return rows.map((row) => ({
				...row,
				provider: row.provider as WhatsappProvider,
				phone: row.displayPhoneNumber ?? row.phoneNumber,
			}));
		}),

	/** Conversas por contato/device, mais recentes primeiro, com busca. */
	listConversations: protectedProcedure
		.input(
			tenantInput.extend({
				search: z.string().trim().max(120).optional(),
				deviceId: z.string().min(1).optional(),
				onlyUnread: z.boolean().default(false),
				limit: z.number().int().min(1).max(200).default(100),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const conditions = [
				eq(device.tenantId, input.tenantId),
				ne(device.provider, "instagram"),
			];
			if (input.deviceId) {
				conditions.push(eq(inboxThread.deviceId, input.deviceId));
			}
			if (input.onlyUnread) {
				conditions.push(gt(inboxThread.unreadCount, 0));
			}
			if (input.search) {
				const term = `%${input.search.replace(/[%_\\]/g, "\\$&")}%`;
				conditions.push(
					or(
						ilike(inboxThread.contactName, term),
						ilike(inboxThread.contactNumber, term),
						ilike(inboxThread.lastMessageText, term),
						ilike(contact.name, term),
						ilike(contact.phoneNumber, term),
						ilike(chatGroup.subject, term),
						ilike(channel.name, term),
					) as never,
				);
			}
			const rows = await threadQuery(ctx.db)
				.where(and(...conditions))
				.orderBy(desc(inboxThread.lastMessageAt))
				.limit(input.limit);

			const contactIds = [
				...new Set(
					rows.map((row) => row.contactId).filter((id): id is string => !!id),
				),
			];
			const pauses = contactIds.length
				? await ctx.db
						.select()
						.from(contactAutomationPause)
						.where(inArray(contactAutomationPause.contactId, contactIds))
				: [];
			const pauseByContact = new Map(
				pauses
					.filter((pause) => isPauseActive(pause))
					.map((pause) => [pause.contactId, pause]),
			);
			return rows.map((row) => ({
				...toThreadView(row),
				paused: row.contactId ? pauseByContact.has(row.contactId) : false,
			}));
		}),

	/** Histórico em ordem + painel do contato + estado de resposta. */
	getConversation: protectedProcedure
		.input(
			tenantInput.extend({
				threadId: z.string().min(1),
				limit: z.number().int().min(1).max(500).default(100),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const row = await loadThread(ctx.db, input.tenantId, input.threadId);
			const thread = toThreadView(row);
			const contactId = await resolveThreadContactId(ctx.db, row);

			const messageRows = await ctx.db
				.select({
					id: inboxMessage.id,
					direction: inboxMessage.direction,
					origin: inboxMessage.origin,
					messageType: inboxMessage.messageType,
					text: inboxMessage.text,
					deliveryStatus: inboxMessage.deliveryStatus,
					error: inboxMessage.error,
					raw: inboxMessage.raw,
					sentAt: inboxMessage.sentAt,
					deliveredAt: inboxMessage.deliveredAt,
					readAt: inboxMessage.readAt,
					createdAt: inboxMessage.createdAt,
					flowName: flow.name,
					sentByName: user.name,
				})
				.from(inboxMessage)
				.leftJoin(flow, eq(inboxMessage.flowId, flow.id))
				.leftJoin(user, eq(inboxMessage.sentByUserId, user.id))
				.where(eq(inboxMessage.threadId, row.id))
				.orderBy(desc(inboxMessage.createdAt), desc(inboxMessage.id))
				.limit(input.limit);
			const messages = messageRows.reverse().map((message) => {
				const origin = deriveMessageOrigin(message);
				return { ...message, origin, originLabel: originLabel(origin) };
			});

			const tagRows = contactId
				? await ctx.db
						.select({ id: tag.id, name: tag.name })
						.from(contactTag)
						.innerJoin(tag, eq(contactTag.tagId, tag.id))
						.where(eq(contactTag.contactId, contactId))
						.orderBy(asc(tag.name))
				: [];

			const digits = (row.contactPhone ?? row.contactNumber ?? "").replace(
				/\D/g,
				"",
			);
			const optOutConditions = [];
			if (contactId)
				optOutConditions.push(eq(campaignOptOut.contactId, contactId));
			if (digits) optOutConditions.push(eq(campaignOptOut.destination, digits));
			const [optOut] = optOutConditions.length
				? await ctx.db
						.select({
							source: campaignOptOut.source,
							createdAt: campaignOptOut.createdAt,
						})
						.from(campaignOptOut)
						.where(
							and(
								eq(campaignOptOut.tenantId, input.tenantId),
								eq(campaignOptOut.channel, "whatsapp"),
								or(...optOutConditions),
							),
						)
						.limit(1)
				: [];

			const pause = contactId ? await getContactPause(ctx.db, contactId) : null;
			const inboundAt = await lastInboundAt(ctx.db, row.id);
			const blockReason = manualReplyBlockReason({
				thread: { ...thread, contactId },
				lastInboundAt: inboundAt,
			});
			const windowExpiresAt =
				thread.provider === "meta_cloud" && inboundAt
					? new Date(inboundAt.getTime() + WHATSAPP_META_WINDOW_MS)
					: null;

			return {
				thread: { ...thread, contactId },
				messages,
				hasMoreMessages: messageRows.length >= input.limit,
				contact: {
					contactId,
					name: thread.contactName,
					phoneNumber: thread.contactNumber,
					email: row.contactEmail,
					avatarUrl: row.contactAvatarUrl,
					source: row.contactSource,
					tags: tagRows,
					optOut: optOut
						? { source: optOut.source, createdAt: optOut.createdAt }
						: null,
					pause: isPauseActive(pause) ? pause : null,
				},
				canReply: blockReason === null,
				replyBlockReason: blockReason,
				metaWindow: {
					applies: thread.provider === "meta_cloud",
					open: Boolean(
						windowExpiresAt && windowExpiresAt.getTime() > Date.now(),
					),
					expiresAt: windowExpiresAt,
					lastInboundAt: inboundAt,
				},
			};
		}),

	/** Marca a conversa como lida (zera as não lidas). */
	markRead: protectedProcedure
		.input(tenantInput.extend({ threadId: z.string().min(1) }))
		.mutation(async ({ ctx, input }) => {
			await requireTenantWriteAccess(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const row = await loadThread(ctx.db, input.tenantId, input.threadId);
			await ctx.db
				.update(inboxThread)
				.set({ unreadCount: 0, updatedAt: new Date() })
				.where(eq(inboxThread.id, row.id));
			return { ok: true };
		}),

	/**
	 * Resposta manual: envia pelo provedor conectado (Baileys QR ou Meta
	 * oficial, conforme o device), registra no histórico com origem
	 * "manual" e pausa a automação do contato por 24h.
	 */
	sendManualMessage: protectedProcedure
		.input(
			tenantInput.extend({
				threadId: z.string().min(1),
				text: z.string().trim().min(1).max(4000),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireTenantWriteAccess(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const row = await loadThread(ctx.db, input.tenantId, input.threadId);
			const contactId = await resolveThreadContactId(ctx.db, row);
			const inboundAt = await lastInboundAt(ctx.db, row.id);
			return sendManualWhatsappMessage(
				{
					send: (deviceId, jid, message) =>
						sendDeviceMessage(deviceId, jid, message),
					record: async (record) => {
						await ctx.db.insert(inboxMessage).values({
							id: crypto.randomUUID(),
							threadId: record.threadId,
							direction: "outbound",
							origin: "manual",
							sentByUserId: record.sentByUserId,
							messageType: "text",
							text: record.text,
							providerMessageId: record.providerMessageId,
							deliveryStatus: record.deliveryStatus,
							raw: record.raw,
							sentAt: new Date(),
						});
					},
					touchThread: async ({ threadId, text, at }) => {
						await ctx.db
							.update(inboxThread)
							.set({ lastMessageText: text, lastMessageAt: at, updatedAt: at })
							.where(eq(inboxThread.id, threadId));
					},
					pauseContact: async ({
						contactId: id,
						tenantId,
						pausedUntil,
						pausedByUserId,
					}) => {
						const pause = await setContactPause(ctx.db, {
							contactId: id,
							tenantId,
							pausedUntil,
							reason: "Atendimento humano pela caixa de entrada do WhatsApp",
							source: "whatsapp-inbox",
							pausedByUserId,
						});
						return pause.pausedUntil;
					},
					emit: ({ deviceId, threadId }) =>
						connectionManager.emit("inbox:updated", { deviceId, threadId }),
				},
				{
					thread: { ...toThreadView(row), contactId },
					tenantId: input.tenantId,
					userId: ctx.session.user.id,
					text: input.text,
					lastInboundAt: inboundAt,
				},
			);
		}),
});
