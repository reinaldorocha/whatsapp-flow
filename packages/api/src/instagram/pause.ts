import type { createDb } from "@whatsapp-flow/db";
import { contact as contactTable } from "@whatsapp-flow/db/schema/contact";
import { device } from "@whatsapp-flow/db/schema/device";
import { contactAutomationPause } from "@whatsapp-flow/db/schema/instagram-extras";
import { and, eq } from "drizzle-orm";

/**
 * Pausa humana por contato (frente Instagram, item 2).
 *
 * A pausa é gravada no contato unificado (`contact`), então o motor a
 * respeita em todos os canais aplicáveis: início de fluxo (WhatsApp,
 * Instagram, Getfy/webhook/agendamento), retomada de sessão aguardando
 * resposta e continuação após "Aguardar" (delay). Responder manualmente
 * na caixa de entrada do Instagram pausa por 24h automaticamente.
 *
 * Limite conhecido: o mesmo cliente em dois dispositivos/canais sem
 * vínculo tem dois registros de contato; a pausa vale para o registro
 * pausado (no Instagram, o contato da conta; no WhatsApp, o do número).
 */

export type ContactPause = {
	contactId: string;
	tenantId: string;
	pausedUntil: Date | null;
	reason: string | null;
	source: string;
	pausedByUserId: string | null;
	createdAt: Date;
	updatedAt: Date;
};

export function isPauseActive(
	pause: Pick<ContactPause, "pausedUntil"> | null | undefined,
	now = new Date(),
): boolean {
	if (!pause) return false;
	if (!pause.pausedUntil) return true;
	return pause.pausedUntil.getTime() > now.getTime();
}

export function pauseRemainingLabel(
	pause: Pick<ContactPause, "pausedUntil">,
	now = new Date(),
): string {
	if (!pause.pausedUntil) return "pausado sem prazo";
	const ms = pause.pausedUntil.getTime() - now.getTime();
	if (ms <= 0) return "pausa vencida";
	const hours = Math.floor(ms / 3_600_000);
	const minutes = Math.round((ms % 3_600_000) / 60_000);
	if (hours >= 24) return `pausado por mais ${Math.ceil(hours / 24)} dia(s)`;
	if (hours >= 1)
		return `pausado por mais ${hours}h${minutes ? ` ${minutes}min` : ""}`;
	return `pausado por mais ${Math.max(1, minutes)}min`;
}

type Db = ReturnType<typeof createDb>;

function toPause(
	row: typeof contactAutomationPause.$inferSelect | undefined,
): ContactPause | null {
	if (!row) return null;
	return {
		contactId: row.contactId,
		tenantId: row.tenantId,
		pausedUntil: row.pausedUntil,
		reason: row.reason,
		source: row.source,
		pausedByUserId: row.pausedByUserId,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

export async function getContactPause(
	db: Db,
	contactId: string,
): Promise<ContactPause | null> {
	const [row] = await db
		.select()
		.from(contactAutomationPause)
		.where(eq(contactAutomationPause.contactId, contactId))
		.limit(1);
	return toPause(row);
}

export async function getActiveContactPause(
	db: Db,
	contactId: string,
	now = new Date(),
): Promise<ContactPause | null> {
	const pause = await getContactPause(db, contactId);
	return isPauseActive(pause, now) ? pause : null;
}

/**
 * Resolve o contato do fluxo como o restante do executor:
 * (deviceId, identityKey=contactKey), com fallback (deviceId, jid) e
 * (deviceId, phoneNumber). Devolve a pausa ativa, se houver.
 */
export async function getActivePauseForFlowContact(
	db: Db,
	ref: {
		deviceId: string;
		contactKey: string;
		contactNumber?: string | null;
		replyJid?: string | null;
	},
	now = new Date(),
): Promise<ContactPause | null> {
	const byIdentity = await db
		.select({ id: contactTable.id })
		.from(contactTable)
		.where(
			and(
				eq(contactTable.deviceId, ref.deviceId),
				eq(contactTable.identityKey, ref.contactKey),
			),
		)
		.limit(1);
	let contactId = byIdentity[0]?.id;
	if (!contactId && ref.replyJid) {
		const byJid = await db
			.select({ id: contactTable.id })
			.from(contactTable)
			.where(
				and(
					eq(contactTable.deviceId, ref.deviceId),
					eq(contactTable.jid, ref.replyJid),
				),
			)
			.limit(1);
		contactId = byJid[0]?.id;
	}
	if (!contactId && ref.contactNumber) {
		const byPhone = await db
			.select({ id: contactTable.id })
			.from(contactTable)
			.where(
				and(
					eq(contactTable.deviceId, ref.deviceId),
					eq(contactTable.phoneNumber, ref.contactNumber),
				),
			)
			.limit(1);
		contactId = byPhone[0]?.id;
	}
	if (!contactId) return null;
	return getActiveContactPause(db, contactId, now);
}

export async function setContactPause(
	db: Db,
	input: {
		contactId: string;
		tenantId: string;
		pausedUntil: Date | null;
		reason?: string | null;
		source?: string;
		pausedByUserId?: string | null;
	},
): Promise<ContactPause> {
	const values = {
		contactId: input.contactId,
		tenantId: input.tenantId,
		pausedUntil: input.pausedUntil,
		reason: input.reason?.trim() ? input.reason.trim().slice(0, 300) : null,
		source: input.source ?? "manual",
		pausedByUserId: input.pausedByUserId ?? null,
	};
	const [row] = await db
		.insert(contactAutomationPause)
		.values({ id: crypto.randomUUID(), ...values })
		.onConflictDoUpdate({
			target: contactAutomationPause.contactId,
			set: { ...values, updatedAt: new Date() },
		})
		.returning();
	const pause = toPause(row);
	if (!pause) throw new Error("Não foi possível salvar a pausa do contato");
	return pause;
}

export async function clearContactPause(
	db: Db,
	contactId: string,
): Promise<void> {
	await db
		.delete(contactAutomationPause)
		.where(eq(contactAutomationPause.contactId, contactId));
}

/** Tenant do contato (via device), para autorização nas telas. */
export async function resolveContactTenantId(
	db: Db,
	contactId: string,
): Promise<string | null> {
	const [row] = await db
		.select({ tenantId: device.tenantId })
		.from(contactTable)
		.innerJoin(device, eq(contactTable.deviceId, device.id))
		.where(eq(contactTable.id, contactId))
		.limit(1);
	return row?.tenantId ?? null;
}
