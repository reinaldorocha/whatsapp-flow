import type { createDb } from "@whatsapp-flow/db";
import {
	contact as contactTable,
	contactTag,
	tag,
} from "@whatsapp-flow/db/schema/contact";
import { device } from "@whatsapp-flow/db/schema/device";
import { and, eq, sql } from "drizzle-orm";

/**
 * Ações dos blocos "add-tag", "remove-tag", "tag-condition" e "send-email".
 *
 * A lógica fica separada do executor (com dependências injetáveis) para poder
 * ser testada sem banco/SMTP reais. O executor injeta a implementação Drizzle
 * (createTagStore) e o envio real (sendGenericEmail).
 *
 * Como o contato é resolvido: igual ao restante do executor
 * (recordOutboundMessage) — pelo par (deviceId, identityKey), onde
 * identityKey é o contactKey do contexto de execução; com fallback para
 * (deviceId, jid) e (deviceId, phoneNumber).
 *
 * Dono da tag: a tabela `tag` pertence a um usuário (tag.userId), sem
 * coluna de organização. O dono usado é o usuário dono do device do fluxo
 * (device.userId) — o mesmo critério do router de contatos, que lista
 * contatos por device.userId e tags por tag.userId da sessão.
 *
 * Contato inexistente:
 * - add-tag: cria o contato (source "message", como recordOutboundMessage)
 *   e a tag (se não existir), depois vincula.
 * - remove-tag: não cria nada; é um no-op de sucesso (idempotente).
 * - tag-condition: retorna false; nunca cria contato nem tag. A leitura é
 *   feita no banco na hora da execução do bloco.
 * - Conversa não privada (grupo/canal/broadcast): add/remove retornam erro
 *   no nodeResult sem derrubar o fluxo; tag-condition retorna false.
 */

export type FlowContactRef = {
	deviceId: string;
	contactKey: string;
	contactNumber: string | null;
	replyJid: string;
};

export type NodeActionResult = {
	ok: boolean;
	output?: string;
	error?: string;
};

export interface TagStore {
	/** Usuário dono do device (dono das tags), ou null se o device sumiu. */
	resolveOwnerUserId(deviceId: string): Promise<string | null>;
	findContactId(ref: FlowContactRef): Promise<string | null>;
	/** Cria o contato se não existir e retorna o id. */
	ensureContact(ref: FlowContactRef): Promise<string>;
	/** Busca a tag pelo nome (sem diferenciar maiúsculas) ou cria. */
	findOrCreateTag(
		userId: string,
		name: string,
	): Promise<{ id: string; name: string }>;
	addContactTag(contactId: string, tagId: string): Promise<void>;
	/** Remove o vínculo pelo nome da tag; true se algo foi removido. */
	removeContactTagByName(
		contactId: string,
		userId: string,
		name: string,
	): Promise<boolean>;
	contactHasTag(
		contactId: string,
		userId: string,
		name: string,
	): Promise<boolean>;
}

type Db = ReturnType<typeof createDb>;

export function createTagStore(db: Db): TagStore {
	const findTagByName = async (userId: string, name: string) => {
		const [row] = await db
			.select({ id: tag.id, name: tag.name })
			.from(tag)
			.where(
				and(eq(tag.userId, userId), sql`lower(${tag.name}) = lower(${name})`),
			)
			.limit(1);
		return row ?? null;
	};

	async function findContactId(ref: FlowContactRef) {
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
		if (byIdentity[0]) return byIdentity[0].id;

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
		if (byJid[0]) return byJid[0].id;

		if (ref.contactNumber) {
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
			if (byPhone[0]) return byPhone[0].id;
		}
		return null;
	}

	return {
		async resolveOwnerUserId(deviceId) {
			const [row] = await db
				.select({ userId: device.userId })
				.from(device)
				.where(eq(device.id, deviceId))
				.limit(1);
			return row?.userId ?? null;
		},

		findContactId,
		async ensureContact(ref) {
			const existing = await findContactId(ref);
			if (existing) return existing;
			const [saved] = await db
				.insert(contactTable)
				.values({
					id: crypto.randomUUID(),
					deviceId: ref.deviceId,
					jid: ref.replyJid,
					identityKey: ref.contactKey,
					phoneNumber: ref.contactNumber,
					source: "message",
				})
				.onConflictDoUpdate({
					target: [contactTable.deviceId, contactTable.identityKey],
					set: {
						jid: ref.replyJid,
						phoneNumber: ref.contactNumber,
						updatedAt: new Date(),
					},
				})
				.returning({ id: contactTable.id });
			if (!saved) throw new Error("Não foi possível criar o contato");
			return saved.id;
		},

		async findOrCreateTag(userId, name) {
			const existing = await findTagByName(userId, name);
			if (existing) return existing;
			try {
				const [created] = await db
					.insert(tag)
					.values({ id: crypto.randomUUID(), userId, name })
					.returning({ id: tag.id, name: tag.name });
				if (created) return created;
			} catch {
				// Corrida com outra execução: o índice único
				// (userId, lower(name)) rejeita; busca a tag vencedora.
				const raced = await findTagByName(userId, name);
				if (raced) return raced;
				throw new Error("Não foi possível criar a tag");
			}
			throw new Error("Não foi possível criar a tag");
		},

		async addContactTag(contactId, tagId) {
			await db
				.insert(contactTag)
				.values({ contactId, tagId })
				.onConflictDoNothing();
		},

		async removeContactTagByName(contactId, userId, name) {
			const found = await findTagByName(userId, name);
			if (!found) return false;
			const removed = await db
				.delete(contactTag)
				.where(
					and(
						eq(contactTag.contactId, contactId),
						eq(contactTag.tagId, found.id),
					),
				)
				.returning({ contactId: contactTag.contactId });
			return removed.length > 0;
		},

		async contactHasTag(contactId, userId, name) {
			const rows = await db
				.select({ contactId: contactTag.contactId })
				.from(contactTag)
				.innerJoin(tag, eq(contactTag.tagId, tag.id))
				.where(
					and(
						eq(contactTag.contactId, contactId),
						eq(tag.userId, userId),
						sql`lower(${tag.name}) = lower(${name})`,
					),
				)
				.limit(1);
			return rows.length > 0;
		},
	};
}

export const TAG_NAME_MAX_LENGTH = 64;

export function normalizeTagName(value: unknown): string {
	return String(value ?? "").trim();
}

function validateTagName(name: string): string | null {
	if (!name) return "Informe o nome da tag";
	if (name.length > TAG_NAME_MAX_LENGTH)
		return `O nome da tag deve ter no máximo ${TAG_NAME_MAX_LENGTH} caracteres`;
	return null;
}

function isPrivateChat(replyJid: string) {
	// Conversa privada do WhatsApp ou DM do Instagram (<igsid>@instagram).
	return (
		replyJid.endsWith("@s.whatsapp.net") ||
		replyJid.endsWith("@lid") ||
		replyJid.endsWith("@instagram")
	);
}

export async function applyAddTag(
	store: TagStore,
	ref: FlowContactRef,
	rawName: unknown,
): Promise<NodeActionResult> {
	const name = normalizeTagName(rawName);
	const invalid = validateTagName(name);
	if (invalid) return { ok: false, error: invalid };
	if (!isPrivateChat(ref.replyJid)) {
		return {
			ok: false,
			error: "O bloco Adicionar tag só funciona em conversa privada",
		};
	}
	const ownerUserId = await store.resolveOwnerUserId(ref.deviceId);
	if (!ownerUserId) {
		return { ok: false, error: "Dispositivo do fluxo não encontrado" };
	}
	const contactId = await store.ensureContact(ref);
	const found = await store.findOrCreateTag(ownerUserId, name);
	await store.addContactTag(contactId, found.id);
	return { ok: true, output: `tag-adicionada:${found.name}` };
}

export async function applyRemoveTag(
	store: TagStore,
	ref: FlowContactRef,
	rawName: unknown,
): Promise<NodeActionResult> {
	const name = normalizeTagName(rawName);
	const invalid = validateTagName(name);
	if (invalid) return { ok: false, error: invalid };
	if (!isPrivateChat(ref.replyJid)) {
		return {
			ok: false,
			error: "O bloco Remover tag só funciona em conversa privada",
		};
	}
	const ownerUserId = await store.resolveOwnerUserId(ref.deviceId);
	if (!ownerUserId) {
		return { ok: false, error: "Dispositivo do fluxo não encontrado" };
	}
	const contactId = await store.findContactId(ref);
	if (!contactId) {
		// Contato inexistente: nada para remover, sem criar contato/tag.
		return { ok: true, output: `tag-nao-aplicada:${name}` };
	}
	const removed = await store.removeContactTagByName(
		contactId,
		ownerUserId,
		name,
	);
	return {
		ok: true,
		output: removed ? `tag-removida:${name}` : `tag-nao-aplicada:${name}`,
	};
}

/**
 * Condição por tag: lê o banco na hora da execução. Contato ou tag
 * inexistentes (ou conversa não privada) resultam em false.
 */
export async function evaluateTagCondition(
	store: TagStore,
	ref: FlowContactRef,
	rawName: unknown,
): Promise<boolean> {
	const name = normalizeTagName(rawName);
	if (validateTagName(name)) return false;
	if (!isPrivateChat(ref.replyJid)) return false;
	const ownerUserId = await store.resolveOwnerUserId(ref.deviceId);
	if (!ownerUserId) return false;
	const contactId = await store.findContactId(ref);
	if (!contactId) return false;
	return store.contactHasTag(contactId, ownerUserId, name);
}

// ── send-email ───────────────────────────────────────────────────

export type SendEmailNodeData = {
	/** Destinatário configurável; aceita {{variavel}}. Vazio = e-mail do contato. */
	emailTo?: unknown;
	emailSubject?: unknown;
	emailBody?: unknown;
};

export type SendEmailFn = (message: {
	to: string;
	subject: string;
	text: string;
}) => Promise<{ sent: boolean; error?: string }>;

/** Variáveis do fluxo onde o e-mail do contato pode estar, em ordem. */
const CONTACT_EMAIL_VARIABLES = ["email", "contactEmail", "contact_email"];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function resolveEmailRecipient(input: {
	configuredTo: string;
	variables: Record<string, string>;
}): string | null {
	const configured = input.configuredTo.trim();
	// Template não resolvido ({{variavel}} sem valor) não é destinatário.
	if (configured && !configured.includes("{{")) return configured;
	for (const key of CONTACT_EMAIL_VARIABLES) {
		const value = input.variables[key]?.trim();
		if (value) return value;
	}
	return null;
}

export async function executeSendEmailNode(input: {
	data: SendEmailNodeData;
	variables: Record<string, string>;
	render: (text: string) => string;
	send: SendEmailFn;
}): Promise<NodeActionResult> {
	const subject = input.render(String(input.data.emailSubject ?? "")).trim();
	const body = input.render(String(input.data.emailBody ?? ""));
	if (!subject) {
		return { ok: false, error: "O bloco Enviar e-mail precisa de um assunto" };
	}
	if (!body.trim()) {
		return { ok: false, error: "O bloco Enviar e-mail precisa de um corpo" };
	}
	const to = resolveEmailRecipient({
		configuredTo: input.render(String(input.data.emailTo ?? "")),
		variables: input.variables,
	});
	if (!to) {
		return {
			ok: false,
			error:
				"Sem destinatário: configure o campo Para ou a variável {{email}} do contato",
		};
	}
	if (!EMAIL_PATTERN.test(to)) {
		return { ok: false, error: `E-mail do destinatário inválido: ${to}` };
	}
	const result = await input.send({ to, subject, text: body });
	if (!result.sent) {
		return {
			ok: false,
			error: result.error
				? `Falha ao enviar e-mail: ${result.error}`
				: "Falha ao enviar e-mail",
		};
	}
	return { ok: true, output: `email-enviado:${to}` };
}
