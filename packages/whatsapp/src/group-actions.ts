import type { WAMessageKey } from "baileys";
import { connectionManager } from "./connection-manager";
import { isGroupAdminParticipant } from "./group-helpers";

/**
 * Ações de moderação de grupo via Baileys (só número por QR; a API
 * oficial da Meta não tem grupos).
 *
 * Evidência da lib (baileys 7.0.0-rc13):
 * - Apagar mensagem de outra pessoa: `sendMessage(jid, { delete: key })`
 *   — o tipo `AnyMessageContent` documenta "Delete your message or
 *   anyone's message in a group (admin required)".
 * - Remover participante: `groupParticipantsUpdate(jid, [participante],
 *   "remove")` (exige admin).
 * - Saber se o próprio número é admin: `groupMetadata(jid).participants`
 *   com `admin: "admin" | "superadmin"`.
 */

function requireSocket(deviceId: string) {
	const connection = connectionManager.getConnection(deviceId);
	if (!connection?.socket || connection.status !== "connected") {
		throw new Error("Dispositivo não conectado (grupo exige número por QR)");
	}
	return connection.socket;
}

/**
 * O próprio número é admin do grupo? `null` = não foi possível saber
 * (desconectado ou metadados indisponíveis) — quem chama não deve
 * tentar apagar/remover nesse caso.
 */
export async function isOwnNumberGroupAdmin(
	deviceId: string,
	groupJid: string,
): Promise<boolean | null> {
	const connection = connectionManager.getConnection(deviceId);
	if (!connection?.socket || connection.status !== "connected") return null;
	try {
		const metadata = await connection.socket.groupMetadata(groupJid);
		const own = connection.socket.user;
		const result = isGroupAdminParticipant(metadata.participants, [
			own?.id,
			own?.lid,
			own?.phoneNumber,
		]);
		return result ?? false;
	} catch {
		return null;
	}
}

/** Apaga (para todos) uma mensagem do grupo. Exige admin. */
export async function deleteGroupMessage(
	deviceId: string,
	groupJid: string,
	messageKey: WAMessageKey,
): Promise<void> {
	const socket = requireSocket(deviceId);
	await socket.sendMessage(groupJid, { delete: messageKey });
}

/** Remove um participante do grupo. Exige admin. */
export async function removeGroupParticipant(
	deviceId: string,
	groupJid: string,
	participantJid: string,
): Promise<void> {
	const socket = requireSocket(deviceId);
	await socket.groupParticipantsUpdate(groupJid, [participantJid], "remove");
}
