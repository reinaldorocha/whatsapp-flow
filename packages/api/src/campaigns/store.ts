import { decryptSecret } from "@whatsapp-flow/auth/crypto";
import type { createDb } from "@whatsapp-flow/db";
import {
	type CampaignAudience,
	campaign,
	campaignEmailSetting,
	campaignOptOut,
	campaignRecipient,
} from "@whatsapp-flow/db/schema/campaign";
import { contact } from "@whatsapp-flow/db/schema/contact";
import { device } from "@whatsapp-flow/db/schema/device";
import { getfyReceivedEvent } from "@whatsapp-flow/db/schema/getfy";
import { env } from "@whatsapp-flow/env/server";
import { sendDeviceMessage, toPhoneJid } from "@whatsapp-flow/whatsapp";
import {
	and,
	asc,
	count,
	eq,
	gte,
	inArray,
	lt,
	ne,
	or,
	sql,
} from "drizzle-orm";
import { sendEmailWithConfig, sendGenericEmail } from "../email";
import { enviarMensagemParaGrupo, resolverGruposDoAlvo } from "../grupos/store";
import { type CampaignEmailSettingRow, sendCampaignEmail } from "./email";
import {
	appendWhatsAppOptOutHint,
	type CampaignChannel,
	normalizeDestination,
} from "./protections";
import type { CampaignRecord, CampaignSenders, CampaignStore } from "./service";

type Database = ReturnType<typeof createDb>;

export function unsubscribeSecret(): string {
	return env.SETTINGS_ENCRYPTION_KEY ?? env.AUTH_SECRET;
}

export function publicBaseUrl(): string {
	return env.PUBLIC_BASE_URL ?? env.AUTH_URL;
}

function toCampaignRecord(row: typeof campaign.$inferSelect): CampaignRecord {
	return {
		id: row.id,
		tenantId: row.tenantId,
		createdByUserId: row.createdByUserId,
		deviceId: row.deviceId,
		channel: row.channel,
		name: row.name,
		status: row.status,
		subject: row.subject,
		body: row.body,
		onlyPriorRelationship: row.onlyPriorRelationship,
		intervalMinSeconds: row.intervalMinSeconds,
		intervalMaxSeconds: row.intervalMaxSeconds,
		dailyLimit: row.dailyLimit,
		dailyLimitGrowth: row.dailyLimitGrowth,
		allowTransactionalSmtp: row.allowTransactionalSmtp,
		scheduledAt: row.scheduledAt,
		startedAt: row.startedAt,
		audienceTipo: row.audience?.tipo,
		messageType: row.messageType,
		mediaUrl: row.mediaUrl,
	};
}

export function createCampaignStore(db: Database): CampaignStore {
	return {
		async getCampaign(campaignId) {
			const [row] = await db
				.select()
				.from(campaign)
				.where(eq(campaign.id, campaignId))
				.limit(1);
			return row ? toCampaignRecord(row) : null;
		},
		async updateCampaign(campaignId, patch) {
			await db
				.update(campaign)
				.set({ ...patch, updatedAt: new Date() })
				.where(eq(campaign.id, campaignId));
		},
		async claimNextPendingRecipient(campaignId) {
			for (let attempt = 0; attempt < 5; attempt += 1) {
				const [candidate] = await db
					.select()
					.from(campaignRecipient)
					.where(
						and(
							eq(campaignRecipient.campaignId, campaignId),
							eq(campaignRecipient.status, "pendente"),
						),
					)
					.orderBy(asc(campaignRecipient.createdAt), asc(campaignRecipient.id))
					.limit(1);
				if (!candidate) return null;
				const [claimed] = await db
					.update(campaignRecipient)
					.set({
						status: "enviando",
						attempts: candidate.attempts + 1,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(campaignRecipient.id, candidate.id),
							eq(campaignRecipient.status, "pendente"),
						),
					)
					.returning();
				if (claimed) {
					return {
						id: claimed.id,
						campaignId: claimed.campaignId,
						contactId: claimed.contactId,
						groupId: claimed.groupId,
						channel: claimed.channel,
						destination: claimed.destination,
						name: claimed.name,
						status: claimed.status,
						attempts: claimed.attempts,
					};
				}
			}
			return null;
		},
		async resetStaleSending(campaignId, before) {
			const rows = await db
				.update(campaignRecipient)
				.set({ status: "pendente", updatedAt: new Date() })
				.where(
					and(
						eq(campaignRecipient.campaignId, campaignId),
						eq(campaignRecipient.status, "enviando"),
						lt(campaignRecipient.updatedAt, before),
					),
				)
				.returning({ id: campaignRecipient.id });
			return rows.length;
		},
		async countPendingRecipients(campaignId) {
			const [row] = await db
				.select({ total: count() })
				.from(campaignRecipient)
				.where(
					and(
						eq(campaignRecipient.campaignId, campaignId),
						eq(campaignRecipient.status, "pendente"),
					),
				);
			return Number(row?.total ?? 0);
		},
		async cancelPendingRecipients(campaignId) {
			const rows = await db
				.update(campaignRecipient)
				.set({ status: "cancelado", updatedAt: new Date() })
				.where(
					and(
						eq(campaignRecipient.campaignId, campaignId),
						inArray(campaignRecipient.status, ["pendente", "enviando"]),
					),
				)
				.returning({ id: campaignRecipient.id });
			return rows.length;
		},
		async updateRecipient(recipientId, patch) {
			await db
				.update(campaignRecipient)
				.set({ ...patch, updatedAt: new Date() })
				.where(eq(campaignRecipient.id, recipientId));
		},
		async isOptedOut({ tenantId, channel, destination }) {
			const [row] = await db
				.select({ id: campaignOptOut.id })
				.from(campaignOptOut)
				.where(
					and(
						eq(campaignOptOut.tenantId, tenantId),
						eq(campaignOptOut.channel, channel),
						eq(campaignOptOut.destination, destination),
					),
				)
				.limit(1);
			return Boolean(row);
		},
		async countSentSince({ tenantId, channel, since, somenteGrupos }) {
			const [row] = await db
				.select({ total: count() })
				.from(campaignRecipient)
				.innerJoin(campaign, eq(campaignRecipient.campaignId, campaign.id))
				.where(
					and(
						eq(campaign.tenantId, tenantId),
						eq(campaignRecipient.channel, channel),
						// Teto separado: campanha de grupos conta só grupos;
						// campanha de contatos/e-mail conta só não-grupos.
						somenteGrupos
							? sql`${campaignRecipient.groupId} is not null`
							: sql`${campaignRecipient.groupId} is null`,
						or(
							and(
								inArray(campaignRecipient.status, ["enviado", "entregue"]),
								gte(campaignRecipient.sentAt, since),
							),
							eq(campaignRecipient.status, "enviando"),
						),
					),
				);
			return Number(row?.total ?? 0);
		},
	};
}

// ── Opt-out ──────────────────────────────────────────────────────────

export async function recordCampaignOptOut(
	db: Database,
	input: {
		tenantId: string;
		channel: CampaignChannel;
		destination: string;
		source: "palavra_chave" | "link_descadastro" | "manual";
		contactId?: string | null;
	},
): Promise<boolean> {
	const destination = normalizeDestination(input.channel, input.destination);
	if (!destination) return false;
	await db
		.insert(campaignOptOut)
		.values({
			id: crypto.randomUUID(),
			tenantId: input.tenantId,
			channel: input.channel,
			destination,
			contactId: input.contactId ?? null,
			source: input.source,
		})
		.onConflictDoNothing();
	// Destinatários ainda pendentes deste destino viram opt_out no relatório.
	await db.execute(sql`
		update campaign_recipient r
		set status = 'opt_out',
			error = 'Contato em opt-out (pediu para não receber)',
			updated_at = now()
		from campaign c
		where r.campaign_id = c.id
			and c.tenant_id = ${input.tenantId}
			and r.channel = ${input.channel}
			and r.destination = ${destination}
			and r.status = 'pendente'
	`);
	return true;
}

export async function removeCampaignOptOut(
	db: Database,
	input: { tenantId: string; channel: CampaignChannel; destination: string },
): Promise<boolean> {
	const destination = normalizeDestination(input.channel, input.destination);
	if (!destination) return false;
	const rows = await db
		.delete(campaignOptOut)
		.where(
			and(
				eq(campaignOptOut.tenantId, input.tenantId),
				eq(campaignOptOut.channel, input.channel),
				eq(campaignOptOut.destination, destination),
			),
		)
		.returning({ id: campaignOptOut.id });
	return rows.length > 0;
}

// ── Público (lista / tag / segmento) ─────────────────────────────────

export type ResolvedAudienceRecipient = {
	contactId: string;
	destination: string;
	name: string | null;
	optedOut: boolean;
};

export type ResolvedAudience = {
	recipients: ResolvedAudienceRecipient[];
	/** Contatos que casaram mas sem telefone/e-mail válido ou bloqueados. */
	withoutDestination: number;
};

/**
 * Relação prévia = já conversou (mensagem recebida na caixa de entrada),
 * origem "message"/"getfy", ou evento do getfy (checkout/compra) com o
 * mesmo telefone/e-mail. Importado (CSV), sincronizado da agenda e manual
 * NÃO contam como relação prévia.
 */
const priorRelationshipSql = sql`(
	${contact.source} in ('message', 'getfy')
	or exists (
		select 1 from inbox_thread t
		join inbox_message m on m.thread_id = t.id
		where t.contact_id = ${contact.id} and m.direction = 'inbound'
	)
	or exists (
		select 1 from getfy_received_event g
		where g.tenant_id = ${device.tenantId}
			and (
				(${contact.phoneNumber} is not null and g.contact_phone = ${contact.phoneNumber})
				or (${contact.email} is not null and lower(g.contact_email) = lower(${contact.email}))
			)
	)
)`;

export async function resolveCampaignAudience(
	db: Database,
	input: {
		tenantId: string;
		channel: CampaignChannel;
		deviceId: string | null;
		audience: CampaignAudience;
		onlyPriorRelationship: boolean;
		limit?: number;
	},
): Promise<ResolvedAudience> {
	const conditions = [
		eq(device.tenantId, input.tenantId),
		ne(device.provider, "instagram"),
		eq(contact.isBlocked, false),
	];
	// WhatsApp: público é dos contatos do próprio dispositivo que envia.
	if (input.channel === "whatsapp" && input.deviceId) {
		conditions.push(eq(contact.deviceId, input.deviceId));
	}
	const audience = input.audience;
	if (audience.tipo === "lista") {
		const ids = audience.contactIds ?? [];
		if (ids.length === 0) return { recipients: [], withoutDestination: 0 };
		conditions.push(inArray(contact.id, ids));
	}
	const tagIds = audience.tagIds ?? [];
	if (
		(audience.tipo === "tag" || audience.tipo === "segmento") &&
		tagIds.length > 0
	) {
		conditions.push(
			sql`exists (select 1 from contact_tag ct where ct.contact_id = ${contact.id} and ct.tag_id in ${tagIds})`,
		);
	}
	if (audience.tipo === "tag" && tagIds.length === 0) {
		return { recipients: [], withoutDestination: 0 };
	}
	if (audience.tipo === "segmento" && (audience.origens?.length ?? 0) > 0) {
		conditions.push(
			sql`${contact.source}::text in ${audience.origens as string[]}`,
		);
	}
	if (audience.tipo === "segmento" && audience.produtoComprado?.trim()) {
		const pattern = `%${audience.produtoComprado.trim()}%`;
		conditions.push(sql`exists (
			select 1 from getfy_received_event g
			where g.tenant_id = ${input.tenantId}
				and g.event = 'pedido_pago'
				and g.summary->>'produto' ilike ${pattern}
				and (
					(${contact.phoneNumber} is not null and g.contact_phone = ${contact.phoneNumber})
					or (${contact.email} is not null and lower(g.contact_email) = lower(${contact.email}))
				)
		)`);
	}
	if (input.onlyPriorRelationship) {
		conditions.push(priorRelationshipSql);
	}

	const rows = await db
		.select({
			contactId: contact.id,
			phoneNumber: contact.phoneNumber,
			email: contact.email,
			name: contact.name,
			pushName: contact.pushName,
			profileName: contact.profileName,
		})
		.from(contact)
		.innerJoin(device, eq(contact.deviceId, device.id))
		.where(and(...conditions))
		.orderBy(asc(contact.createdAt))
		.limit(input.limit ?? 20000);

	const optOutRows = await db
		.select({ destination: campaignOptOut.destination })
		.from(campaignOptOut)
		.where(
			and(
				eq(campaignOptOut.tenantId, input.tenantId),
				eq(campaignOptOut.channel, input.channel),
			),
		);
	const optedOut = new Set(optOutRows.map((row) => row.destination));

	const byDestination = new Map<string, ResolvedAudienceRecipient>();
	let withoutDestination = 0;
	for (const row of rows) {
		const destination = normalizeDestination(
			input.channel,
			input.channel === "whatsapp" ? row.phoneNumber : row.email,
		);
		if (!destination) {
			withoutDestination += 1;
			continue;
		}
		if (byDestination.has(destination)) continue;
		byDestination.set(destination, {
			contactId: row.contactId,
			destination,
			name: row.name ?? row.pushName ?? row.profileName ?? null,
			optedOut: optedOut.has(destination),
		});
	}
	return { recipients: [...byDestination.values()], withoutDestination };
}

export type ResolvedGroupRecipient = {
	groupId: string;
	destination: string;
	name: string;
	isMember: boolean;
};

/**
 * Público de grupos da campanha: todos os grupos do dispositivo, por
 * tag de grupo e/ou seleção manual. Quem o número não é mais membro
 * entra no relatório como ignorado (não recebe).
 */
export async function resolveGroupCampaignAudience(
	db: Database,
	input: { deviceId: string; audience: CampaignAudience },
): Promise<{
	recipients: ResolvedGroupRecipient[];
	withoutDestination: number;
}> {
	const groups = await resolverGruposDoAlvo(db, input.deviceId, {
		tipo: input.audience.todosGrupos
			? "todos"
			: (input.audience.groupIds?.length ?? 0) > 0 &&
					(input.audience.groupTagIds?.length ?? 0) > 0
				? "misto"
				: (input.audience.groupTagIds?.length ?? 0) > 0
					? "tags"
					: "grupos",
		groupIds: input.audience.groupIds ?? [],
		tagIds: input.audience.groupTagIds ?? [],
	});
	return {
		recipients: groups.map((group) => ({
			groupId: group.id,
			destination: group.jid,
			name: group.subject,
			isMember: group.isMember,
		})),
		withoutDestination: groups.filter((group) => !group.isMember).length,
	};
}

/** Produtos comprados conhecidos via getfy (para o filtro de segmento). */
export async function listPurchasedProducts(
	db: Database,
	tenantId: string,
): Promise<string[]> {
	const rows = await db
		.selectDistinct({
			produto: sql<string>`${getfyReceivedEvent.summary}->>'produto'`,
		})
		.from(getfyReceivedEvent)
		.where(
			and(
				eq(getfyReceivedEvent.tenantId, tenantId),
				eq(getfyReceivedEvent.event, "pedido_pago"),
				sql`${getfyReceivedEvent.summary}->>'produto' is not null`,
			),
		)
		.limit(200);
	return rows
		.map((row) => row.produto)
		.filter(Boolean)
		.sort();
}

// ── Provedor de e-mail de campanhas ──────────────────────────────────

export async function getCampaignEmailSetting(
	db: Database,
	tenantId: string,
): Promise<CampaignEmailSettingRow | null> {
	const [row] = await db
		.select()
		.from(campaignEmailSetting)
		.where(eq(campaignEmailSetting.tenantId, tenantId))
		.limit(1);
	if (!row) return null;
	let password: string | null = null;
	if (row.passwordEncrypted) {
		try {
			password = decryptSecret(row.passwordEncrypted);
		} catch {
			password = null;
		}
	}
	return {
		providerName: row.providerName,
		host: row.host,
		port: row.port,
		secure: row.secure,
		user: row.user,
		password,
		fromAddress: row.fromAddress,
		fromName: row.fromName,
	};
}

// ── Remetentes reais (Baileys/Meta + SMTP) ───────────────────────────

export function createCampaignSenders(db: Database): CampaignSenders {
	return {
		async sendWhatsApp({ campaign: campaignRow, recipient, text }) {
			if (!campaignRow.deviceId) {
				throw new Error("Campanha de WhatsApp sem dispositivo");
			}
			const messageType = campaignRow.messageType ?? "texto";
			if (recipient.groupId) {
				// Grupo: sem instrução PARAR (opt-out é sair do grupo) e
				// só Baileys/QR — enviarMensagemParaGrupo barra Meta.
				return enviarMensagemParaGrupo(db, {
					deviceId: campaignRow.deviceId,
					jid: recipient.destination,
					mensagem: {
						messageType,
						body: text,
						mediaUrl: campaignRow.mediaUrl ?? null,
					},
				});
			}
			const textoComOptOut = appendWhatsAppOptOutHint(text);
			const media = campaignRow.mediaUrl ?? "";
			const result =
				messageType === "video"
					? await sendDeviceMessage(
							campaignRow.deviceId,
							toPhoneJid(recipient.destination),
							{ type: "video", url: media, caption: textoComOptOut },
						)
					: messageType === "audio"
						? await sendDeviceMessage(
								campaignRow.deviceId,
								toPhoneJid(recipient.destination),
								{ type: "audio", url: media },
							)
						: messageType === "documento"
							? await sendDeviceMessage(
									campaignRow.deviceId,
									toPhoneJid(recipient.destination),
									{
										type: "document",
										url: media,
										fileName: "documento",
										caption: textoComOptOut,
									},
								)
							: messageType === "figurinha"
								? await sendDeviceMessage(
										campaignRow.deviceId,
										toPhoneJid(recipient.destination),
										{ type: "sticker", url: media },
									)
								: messageType === "imagem"
									? await sendDeviceMessage(
											campaignRow.deviceId,
											toPhoneJid(recipient.destination),
											{
												type: "image",
												url: campaignRow.mediaUrl ?? "",
												caption: textoComOptOut,
											},
										)
									: messageType === "link"
										? await sendDeviceMessage(
												campaignRow.deviceId,
												toPhoneJid(recipient.destination),
												{
													type: "link-preview",
													text: textoComOptOut.includes(
														campaignRow.mediaUrl ?? "",
													)
														? textoComOptOut
														: `${textoComOptOut}\n${campaignRow.mediaUrl ?? ""}`,
													url: campaignRow.mediaUrl ?? "",
												},
											)
										: await sendDeviceMessage(
												campaignRow.deviceId,
												toPhoneJid(recipient.destination),
												{ type: "text", text: textoComOptOut },
											);
			return { providerMessageId: result.messageId ?? null };
		},
		async sendEmail({ campaign: campaignRow, recipient, subject, body }) {
			return sendCampaignEmail(
				{ campaign: campaignRow, recipient, subject, body },
				{
					getSetting: (tenantId) => getCampaignEmailSetting(db, tenantId),
					sendWithProvider: async (config, message) => {
						await sendEmailWithConfig(config, message);
					},
					sendTransactional: async (message) => {
						const result = await sendGenericEmail(message, { db });
						return result.sent ? null : result.error;
					},
					baseUrl: publicBaseUrl(),
					unsubscribeSecret: unsubscribeSecret(),
				},
			);
		},
	};
}

export type { CampaignAudience };
