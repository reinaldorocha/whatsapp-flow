import { db } from "@whatsapp-flow/db";
import { chatGroup } from "@whatsapp-flow/db/schema/contact";
import {
	groupAutomationSetting,
	groupModerationLog,
} from "@whatsapp-flow/db/schema/group-automation";
import {
	type ConnectionManagerEvents,
	deleteGroupMessage,
	type IncomingMessage,
	isOwnNumberGroupAdmin,
	removeGroupParticipant,
	sendDeviceMessage,
} from "@whatsapp-flow/whatsapp";
import type { WAMessageKey } from "baileys";
import { and, count, eq, inArray } from "drizzle-orm";
import { isOwnGroupMessage } from "./group-core";
import {
	type GroupAutomationSettings,
	type GroupServiceDeps,
	moderateGroupMessage,
	sendGroupWelcome,
} from "./group-service";

/** Implementação real (Postgres + Baileys) das boas-vindas/moderação. */

export async function loadGroupSettings(
	deviceId: string,
	groupJid: string,
): Promise<GroupAutomationSettings | null> {
	const [row] = await db
		.select({ setting: groupAutomationSetting })
		.from(groupAutomationSetting)
		.innerJoin(chatGroup, eq(groupAutomationSetting.groupId, chatGroup.id))
		.where(and(eq(chatGroup.deviceId, deviceId), eq(chatGroup.jid, groupJid)))
		.limit(1);
	if (!row) return null;
	const s = row.setting;
	return {
		groupId: s.groupId,
		deviceId: s.deviceId,
		welcomeEnabled: s.welcomeEnabled,
		welcomeGroupMessage: s.welcomeGroupMessage,
		welcomeDmMessage: s.welcomeDmMessage,
		moderationEnabled: s.moderationEnabled,
		blockLinks: s.blockLinks,
		forbiddenWords: Array.isArray(s.forbiddenWords) ? s.forbiddenWords : [],
		warnInGroup: s.warnInGroup,
		warnMessage: s.warnMessage,
		removeRepeatOffender: s.removeRepeatOffender,
		repeatThreshold: s.repeatThreshold,
	};
}

const realDeps: GroupServiceDeps = {
	sendText: async (deviceId, jid, text) => {
		await sendDeviceMessage(deviceId, jid, { type: "text", text });
	},
	deleteMessage: async (deviceId, groupJid, messageKey) => {
		await deleteGroupMessage(deviceId, groupJid, messageKey as WAMessageKey);
	},
	removeParticipant: removeGroupParticipant,
	isOwnAdmin: isOwnNumberGroupAdmin,
	recordLog: async (entry) => {
		await db.insert(groupModerationLog).values({
			id: crypto.randomUUID(),
			...entry,
		});
	},
	countPreviousOffenses: async (groupId, participantJid) => {
		const [row] = await db
			.select({ total: count() })
			.from(groupModerationLog)
			.where(
				and(
					eq(groupModerationLog.groupId, groupId),
					eq(groupModerationLog.participantJid, participantJid),
					inArray(groupModerationLog.action, ["apagada", "sem_admin"]),
				),
			);
		return Number(row?.total ?? 0);
	},
};

/**
 * Modera a mensagem de grupo recebida. Retorna true se a mensagem foi
 * apagada (o dispatcher não dispara fluxo para mensagem apagada).
 */
export async function moderateIncomingGroupMessage(
	event: IncomingMessage,
): Promise<boolean> {
	const groupJid = event.chat?.jid ?? event.group?.jid;
	if (!groupJid || event.chat?.type !== "group") return false;
	const sender = event.sender;
	if (
		isOwnGroupMessage({
			fromMe: event.message.messageKey?.fromMe ?? undefined,
			senderJid: sender?.jid,
			senderNumber: sender?.number,
			senderLid: sender?.lid,
			ownJid: event.own?.jid,
			ownNumber: event.own?.number,
			ownLid: event.own?.lid,
		})
	) {
		return false;
	}
	const settings = await loadGroupSettings(event.deviceId, groupJid);
	if (!settings?.moderationEnabled) return false;
	const outcome = await moderateGroupMessage(realDeps, {
		settings,
		groupJid,
		groupName: event.group?.name,
		text: event.message.text ?? "",
		messageKey: event.message.messageKey,
		providerMessageId: event.message.providerMessageId,
		senderJid: sender?.jid,
		senderNumber: sender?.number,
		senderName: sender?.name,
		senderIsAdmin: sender?.isAdmin,
	});
	return outcome.status === "apagada";
}

/** Boas-vindas configuradas por grupo para quem acabou de entrar. */
export async function welcomeNewGroupParticipants(
	event: ConnectionManagerEvents["device:group-participants"],
): Promise<void> {
	if (event.action !== "add") return;
	const settings = await loadGroupSettings(event.deviceId, event.groupJid);
	if (!settings?.welcomeEnabled) return;
	for (const participant of event.participants) {
		if (
			isOwnGroupMessage({
				senderJid: participant.jid,
				senderNumber: participant.number,
				senderLid: participant.lid,
				ownJid: event.own?.jid,
				ownNumber: event.own?.number,
				ownLid: event.own?.lid,
			})
		) {
			continue;
		}
		await sendGroupWelcome(realDeps, {
			settings,
			groupJid: event.groupJid,
			groupName: event.groupName,
			participantJid: participant.jid,
			participantNumber: participant.number,
			participantName: participant.name,
		}).catch((error) => {
			console.error("Falha nas boas-vindas do grupo", {
				deviceId: event.deviceId,
				groupJid: event.groupJid,
				error,
			});
		});
	}
}
