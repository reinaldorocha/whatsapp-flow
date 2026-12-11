import type { createDb } from "@whatsapp-flow/db";
import { chatGroup, groupParticipant } from "@whatsapp-flow/db/schema/contact";
import { device } from "@whatsapp-flow/db/schema/device";
import {
	groupManualBroadcast,
	groupManualBroadcastRecipient,
} from "@whatsapp-flow/db/schema/group-broadcast";
import { inboxMessage, inboxThread } from "@whatsapp-flow/db/schema/inbox";
import {
	connectionManager,
	deriveThreadKey,
	sendDeviceMessage,
} from "@whatsapp-flow/whatsapp";
import { and, asc, eq } from "drizzle-orm";
import {
	buildGroupOutgoingMessage,
	type GroupManualMessageInput,
	groupMessageHistoryText,
	resolveMentions,
	runGroupBroadcastDispatch,
} from "./manual";

type Db = ReturnType<typeof createDb>;

/**
 * Serviço da frente B: grava o envio manual no histórico do grupo
 * (inbox_thread chat_type=group + inbox_message origem "manual", a
 * mesma estrutura da caixa de entrada) e processa o job do disparo
 * para vários grupos com intervalo aleatório e relatório por grupo.
 */

export type GroupRef = {
	id: string;
	deviceId: string;
	jid: string;
	subject: string;
};

export async function listGroupParticipantJids(
	db: Db,
	groupId: string,
): Promise<string[]> {
	const rows = await db
		.select({ jid: groupParticipant.jid })
		.from(groupParticipant)
		.where(eq(groupParticipant.groupId, groupId));
	return rows.map((row) => row.jid);
}

/** Thread da conversa do grupo, criada se ainda não existir. */
export async function ensureGroupThread(
	db: Db,
	group: GroupRef,
	now = new Date(),
): Promise<string> {
	const threadKey = deriveThreadKey({
		chatType: "group",
		chatJid: group.jid,
		groupJid: group.jid,
	});
	const [saved] = await db
		.insert(inboxThread)
		.values({
			id: crypto.randomUUID(),
			deviceId: group.deviceId,
			chatType: "group",
			threadKey,
			chatJid: group.jid,
			groupId: group.id,
			groupJid: group.jid,
			contactName: group.subject,
			lastMessageText: null,
			lastMessageAt: now,
			unreadCount: 0,
		})
		.onConflictDoUpdate({
			target: [inboxThread.deviceId, inboxThread.threadKey],
			set: {
				chatType: "group",
				chatJid: group.jid,
				groupId: group.id,
				groupJid: group.jid,
			},
		})
		.returning({ id: inboxThread.id });
	if (!saved) throw new Error("Não foi possível abrir a conversa do grupo.");
	return saved.id;
}

export type RecordGroupOutboundInput = {
	group: GroupRef;
	message: GroupManualMessageInput;
	providerMessageId: string | null;
	raw: unknown;
	sentByUserId: string | null;
	broadcastId?: string | null;
	participantJids?: string[] | null;
	now?: Date;
};

/** Grava a mensagem manual enviada no histórico do grupo. */
export async function recordGroupOutboundMessage(
	db: Db,
	input: RecordGroupOutboundInput,
): Promise<{ threadId: string; inboxMessageId: string }> {
	const now = input.now ?? new Date();
	const threadId = await ensureGroupThread(db, input.group, now);
	const { mentions, mentionAll } = resolveMentions(
		input.message,
		input.participantJids,
	);
	const historyText = groupMessageHistoryText(input.message);
	const messageId = crypto.randomUUID();
	await db
		.insert(inboxMessage)
		.values({
			id: messageId,
			threadId,
			direction: "outbound",
			origin: "manual",
			sentByUserId: input.sentByUserId,
			messageType: input.message.type,
			text: historyText,
			providerMessageId: input.providerMessageId,
			deliveryStatus: "sent",
			mentionedJids: mentions.length ? mentions : null,
			mentionAll,
			groupBroadcastId: input.broadcastId ?? null,
			raw: {
				manualGroupMessage: {
					type: input.message.type,
					text: input.message.text ?? null,
					mediaUrl: input.message.mediaUrl ?? null,
					fileName: input.message.fileName ?? null,
					linkUrl: input.message.linkUrl ?? null,
				},
				response: input.raw && typeof input.raw === "object" ? input.raw : null,
			},
			sentAt: now,
		})
		.onConflictDoNothing();
	await db
		.update(inboxThread)
		.set({ lastMessageText: historyText, lastMessageAt: now, updatedAt: now })
		.where(eq(inboxThread.id, threadId));
	connectionManager.emit("inbox:updated", {
		deviceId: input.group.deviceId,
		threadId,
	});
	return { threadId, inboxMessageId: messageId };
}

export type SendGroupManualDeps = {
	send?: typeof sendDeviceMessage;
};

/**
 * Envia uma mensagem manual para um grupo (resposta na conversa ou um
 * destinatário do disparo) e registra no histórico. Devolve o ID da
 * mensagem do provedor e o registro no histórico; falha de registro
 * depois do envio vira aviso, não desfaz o envio.
 */
export async function sendManualMessageToGroup(
	db: Db,
	input: {
		group: GroupRef;
		message: GroupManualMessageInput;
		sentByUserId: string | null;
		broadcastId?: string | null;
	},
	deps: SendGroupManualDeps = {},
): Promise<{
	providerMessageId: string | null;
	inboxMessageId: string | null;
	threadId: string | null;
	mentionsApplied: string[];
	mentionAllApplied: boolean;
	warning: string | null;
}> {
	const participantJids = await listGroupParticipantJids(db, input.group.id);
	const outgoing = buildGroupOutgoingMessage(input.message, participantJids);
	const send = deps.send ?? sendDeviceMessage;
	const result = await send(input.group.deviceId, input.group.jid, outgoing);
	const { mentions, mentionAll } = resolveMentions(
		input.message,
		participantJids,
	);
	let inboxMessageId: string | null = null;
	let threadId: string | null = null;
	let warning: string | null = null;
	try {
		const recorded = await recordGroupOutboundMessage(db, {
			group: input.group,
			message: input.message,
			providerMessageId: result.messageId ?? null,
			raw: result.raw ?? null,
			sentByUserId: input.sentByUserId,
			broadcastId: input.broadcastId ?? null,
			participantJids,
		});
		inboxMessageId = recorded.inboxMessageId;
		threadId = recorded.threadId;
	} catch {
		warning =
			"A mensagem foi enviada, mas não foi possível registrar no histórico do grupo.";
	}
	return {
		providerMessageId: result.messageId ?? null,
		inboxMessageId,
		threadId,
		mentionsApplied: mentions,
		mentionAllApplied: mentionAll,
		warning,
	};
}

export type ProcessBroadcastDeps = SendGroupManualDeps & {
	sleep?: (ms: number) => Promise<void>;
	random?: () => number;
};

/**
 * Job `group.broadcast`: envia para cada destinatário pendente, um por
 * vez, com intervalo aleatório entre grupos, atualizando o relatório
 * por grupo e os contadores do disparo. Destinatário marcado
 * "enviando" antes do envio: se o processo cair no meio, ele não é
 * reenviado na retomada do job (evita duplicar no grupo) e fica
 * visível no relatório para conferência manual.
 */
export async function processGroupBroadcast(
	db: Db,
	broadcastId: string,
	deps: ProcessBroadcastDeps = {},
): Promise<{ sent: number; failed: number; status: string }> {
	const [broadcast] = await db
		.select()
		.from(groupManualBroadcast)
		.where(eq(groupManualBroadcast.id, broadcastId))
		.limit(1);
	if (!broadcast) return { sent: 0, failed: 0, status: "inexistente" };

	const recipients = await db
		.select()
		.from(groupManualBroadcastRecipient)
		.where(
			and(
				eq(groupManualBroadcastRecipient.broadcastId, broadcastId),
				eq(groupManualBroadcastRecipient.status, "pendente"),
			),
		)
		.orderBy(asc(groupManualBroadcastRecipient.createdAt));

	await db
		.update(groupManualBroadcast)
		.set({ status: "enviando", updatedAt: new Date() })
		.where(eq(groupManualBroadcast.id, broadcastId));

	const message: GroupManualMessageInput = {
		type: broadcast.messageType,
		text: broadcast.text,
		mediaUrl: broadcast.mediaUrl,
		fileName: broadcast.fileName,
		mimetype: broadcast.mimetype,
		linkUrl: broadcast.linkUrl,
		linkTitle: broadcast.linkTitle,
		linkDescription: broadcast.linkDescription,
		mentionMode: broadcast.mentionMode,
		mentionJids: broadcast.mentionJids ?? [],
	};

	await runGroupBroadcastDispatch({
		targets: recipients,
		intervalMinSeconds: broadcast.intervalMinSeconds,
		intervalMaxSeconds: broadcast.intervalMaxSeconds,
		sleep: deps.sleep,
		random: deps.random,
		sendOne: async (recipient) => {
			if (!recipient.groupId || !recipient.deviceId) {
				throw new Error("Grupo ou dispositivo não existe mais.");
			}
			// Reconfere posse/provedor na hora do envio: o grupo pode ter
			// mudado de device ou o device virado Meta desde a confirmação.
			const [current] = await db
				.select({
					groupId: chatGroup.id,
					deviceId: chatGroup.deviceId,
					jid: chatGroup.jid,
					subject: chatGroup.subject,
					isMember: chatGroup.isMember,
					provider: device.provider,
					tenantId: device.tenantId,
				})
				.from(chatGroup)
				.innerJoin(device, eq(chatGroup.deviceId, device.id))
				.where(eq(chatGroup.id, recipient.groupId))
				.limit(1);
			if (!current || current.tenantId !== broadcast.tenantId) {
				throw new Error("Grupo não encontrado nesta organização.");
			}
			if (current.provider !== "baileys") {
				throw new Error(
					"Grupo não existe na Meta oficial. Use um dispositivo WhatsApp QR (Baileys).",
				);
			}
			if (!current.isMember) {
				throw new Error("O número não é mais membro deste grupo.");
			}
			await db
				.update(groupManualBroadcastRecipient)
				.set({ status: "enviando", updatedAt: new Date() })
				.where(eq(groupManualBroadcastRecipient.id, recipient.id));
			const sent = await sendManualMessageToGroup(
				db,
				{
					group: {
						id: current.groupId,
						deviceId: current.deviceId,
						jid: current.jid,
						subject: current.subject,
					},
					message,
					sentByUserId: broadcast.createdByUserId,
					broadcastId,
				},
				deps,
			);
			await db
				.update(groupManualBroadcastRecipient)
				.set({
					status: "enviado",
					error: sent.warning,
					providerMessageId: sent.providerMessageId,
					inboxMessageId: sent.inboxMessageId,
					sentAt: new Date(),
					updatedAt: new Date(),
				})
				.where(eq(groupManualBroadcastRecipient.id, recipient.id));
		},
		onResult: async (result) => {
			if (!result.ok) {
				await db
					.update(groupManualBroadcastRecipient)
					.set({
						status: "erro",
						error: friendlySendError(result.error),
						updatedAt: new Date(),
					})
					.where(eq(groupManualBroadcastRecipient.id, result.target.id));
			}
		},
	});

	const all = await db
		.select({ status: groupManualBroadcastRecipient.status })
		.from(groupManualBroadcastRecipient)
		.where(eq(groupManualBroadcastRecipient.broadcastId, broadcastId));
	const sent = all.filter((row) => row.status === "enviado").length;
	const failed = all.filter((row) => row.status === "erro").length;
	const pending = all.filter(
		(row) => row.status === "pendente" || row.status === "enviando",
	).length;
	const status =
		pending > 0 ? "enviando" : failed > 0 ? "concluido_com_erros" : "concluido";
	await db
		.update(groupManualBroadcast)
		.set({
			status,
			sentGroups: sent,
			failedGroups: failed,
			totalGroups: all.length,
			finishedAt: pending > 0 ? null : new Date(),
			updatedAt: new Date(),
		})
		.where(eq(groupManualBroadcast.id, broadcastId));
	return { sent, failed, status };
}

export function friendlySendError(error: string | null): string {
	if (!error) return "Falha ao enviar para este grupo.";
	if (/not connected/i.test(error)) {
		return "Dispositivo desconectado na hora do envio. Reconecte o WhatsApp por QR.";
	}
	if (/device not found/i.test(error)) {
		return "Dispositivo não encontrado nesta organização.";
	}
	return error;
}
