import { relations } from "drizzle-orm";
import {
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { chatGroup, contact } from "./contact";
import { device } from "./device";
import type { GroupMessageType } from "./group-messaging";
import { tenant } from "./tenant";

/**
 * Módulo de campanhas (WhatsApp + e-mail).
 *
 * - `campaign`: campanha de um canal, com público (lista/tag/segmento),
 *   agendamento e proteções (intervalo aleatório, teto diário crescente,
 *   só relação prévia por padrão).
 * - `campaign_recipient`: destinatário materializado no início/agendamento,
 *   com relatório por destinatário (enviado/entregue/erro/opt-out...).
 * - `campaign_opt_out`: opt-out por organização+canal+destino, respeitado
 *   na montagem do público e de novo na hora do envio.
 * - `campaign_email_setting`: provedor/subdomínio SEPARADO para campanhas
 *   de e-mail (não mistura com o SMTP transacional de recuperação sem
 *   opt-in explícito em `allow_transactional_fallback`).
 *
 * Status/canal são `text` (não enum) para a integração poder evoluir sem
 * migração de enum, no mesmo espírito de `getfy_received_event.status`.
 */

export type CampaignChannel = "whatsapp" | "email";
export type CampaignStatus =
	| "rascunho"
	| "agendada"
	| "enviando"
	| "pausada"
	| "cancelada"
	| "concluida";
export type CampaignRecipientStatus =
	| "pendente"
	| "enviando"
	| "enviado"
	| "entregue"
	| "erro"
	| "opt_out"
	| "ignorado"
	| "cancelado";

export type CampaignAudience = {
	/** lista = contatos escolhidos; tag = quem tem alguma das tags;
	 * segmento = filtros combinados (tags, origem, produto comprado);
	 * grupos = grupos do WhatsApp do dispositivo (só Baileys/QR). */
	tipo: "lista" | "tag" | "segmento" | "grupos";
	tagIds?: string[];
	contactIds?: string[];
	/** Grupos: seleção manual (chat_group.id). */
	groupIds?: string[];
	/** Grupos: tags de grupo (group_tag). */
	groupTagIds?: string[];
	/** Grupos: todos os grupos do dispositivo. */
	todosGrupos?: boolean;
	/** Origem do contato (contact.source), ex.: "getfy", "message". */
	origens?: string[];
	/** Produto comprado (getfy, evento pedido_pago) — trecho do nome. */
	produtoComprado?: string;
};

export const campaign = pgTable(
	"campaign",
	{
		id: text("id").primaryKey(),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		createdByUserId: text("created_by_user_id")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
		/** Dispositivo WhatsApp (Baileys/Meta). Nulo em campanha de e-mail. */
		deviceId: text("device_id").references(() => device.id, {
			onDelete: "set null",
		}),
		channel: text("channel").$type<CampaignChannel>().notNull(),
		name: text("name").notNull(),
		/** rascunho | agendada | enviando | pausada | cancelada | concluida */
		status: text("status")
			.$type<CampaignStatus>()
			.default("rascunho")
			.notNull(),
		/** Detalhe legível do status (ex.: aguardando teto diário). */
		statusDetail: text("status_detail"),
		subject: text("subject"),
		body: text("body").notNull(),
		/** texto | imagem | link (WhatsApp; e-mail ignora e usa o corpo). */
		messageType: text("message_type")
			.$type<GroupMessageType>()
			.default("texto")
			.notNull(),
		/** URL pública https da imagem/link (quando messageType != texto). */
		mediaUrl: text("media_url"),
		audience: jsonb("audience").$type<CampaignAudience>().notNull(),
		/**
		 * Por padrão só contatos com relação prévia (já conversaram ou
		 * compraram/checkout). Desligar exige confirmação explícita na tela.
		 */
		onlyPriorRelationship: boolean("only_prior_relationship")
			.default(true)
			.notNull(),
		/** Intervalo aleatório entre mensagens, em segundos. */
		intervalMinSeconds: integer("interval_min_seconds").default(30).notNull(),
		intervalMaxSeconds: integer("interval_max_seconds").default(90).notNull(),
		/** Teto diário inicial e crescimento por dia de campanha. */
		dailyLimit: integer("daily_limit").default(50).notNull(),
		dailyLimitGrowth: integer("daily_limit_growth").default(10).notNull(),
		/**
		 * E-mail: permitir usar o SMTP transacional (recuperação) quando não
		 * há provedor de campanhas configurado. Padrão desligado, com aviso.
		 */
		allowTransactionalSmtp: boolean("allow_transactional_smtp")
			.default(false)
			.notNull(),
		scheduledAt: timestamp("scheduled_at"),
		startedAt: timestamp("started_at"),
		finishedAt: timestamp("finished_at"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("campaign_tenant_status_idx").on(table.tenantId, table.status),
		index("campaign_tenant_created_idx").on(table.tenantId, table.createdAt),
		index("campaign_device_idx").on(table.deviceId),
	],
);

export const campaignRecipient = pgTable(
	"campaign_recipient",
	{
		id: text("id").primaryKey(),
		campaignId: text("campaign_id")
			.notNull()
			.references(() => campaign.id, { onDelete: "cascade" }),
		contactId: text("contact_id").references(() => contact.id, {
			onDelete: "set null",
		}),
		/** Grupo do WhatsApp (campanha de grupos); destination = JID @g.us. */
		groupId: text("group_id").references(() => chatGroup.id, {
			onDelete: "set null",
		}),
		channel: text("channel").$type<CampaignChannel>().notNull(),
		/** Telefone (só dígitos, com DDI) ou e-mail normalizado. */
		destination: text("destination").notNull(),
		name: text("name"),
		/** pendente | enviando | enviado | entregue | erro | opt_out | ignorado | cancelado */
		status: text("status")
			.$type<CampaignRecipientStatus>()
			.default("pendente")
			.notNull(),
		error: text("error"),
		providerMessageId: text("provider_message_id"),
		attempts: integer("attempts").default(0).notNull(),
		sentAt: timestamp("sent_at"),
		deliveredAt: timestamp("delivered_at"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("campaign_recipient_campaign_destination_unique_idx").on(
			table.campaignId,
			table.destination,
		),
		index("campaign_recipient_campaign_status_idx").on(
			table.campaignId,
			table.status,
		),
		index("campaign_recipient_contact_idx").on(table.contactId),
		index("campaign_recipient_group_idx").on(table.groupId),
		index("campaign_recipient_sent_idx").on(table.sentAt),
	],
);

export const campaignOptOut = pgTable(
	"campaign_opt_out",
	{
		id: text("id").primaryKey(),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		channel: text("channel").$type<CampaignChannel>().notNull(),
		/** Telefone (só dígitos) ou e-mail normalizado. */
		destination: text("destination").notNull(),
		contactId: text("contact_id").references(() => contact.id, {
			onDelete: "set null",
		}),
		/** palavra_chave | link_descadastro | manual */
		source: text("source").notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [
		uniqueIndex("campaign_opt_out_tenant_channel_destination_unique_idx").on(
			table.tenantId,
			table.channel,
			table.destination,
		),
		index("campaign_opt_out_tenant_idx").on(table.tenantId),
	],
);

/**
 * Provedor de e-mail SÓ para campanhas (subdomínio separado, ex.:
 * noticias@envios.seudominio.com), por organização. Senha cifrada com o
 * mesmo mecanismo do SMTP transacional (SETTINGS_ENCRYPTION_KEY).
 */
export const campaignEmailSetting = pgTable(
	"campaign_email_setting",
	{
		id: text("id").primaryKey(),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		/** Nome do provedor (ex.: Amazon SES, Resend, Mailgun) — informativo. */
		providerName: text("provider_name"),
		host: text("host"),
		port: integer("port"),
		secure: boolean("secure").default(false).notNull(),
		user: text("user"),
		passwordEncrypted: text("password_encrypted"),
		passwordUpdatedAt: timestamp("password_updated_at"),
		fromAddress: text("from_address"),
		fromName: text("from_name"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("campaign_email_setting_tenant_unique_idx").on(table.tenantId),
	],
);

export const campaignRelations = relations(campaign, ({ one, many }) => ({
	tenant: one(tenant, {
		fields: [campaign.tenantId],
		references: [tenant.id],
	}),
	device: one(device, {
		fields: [campaign.deviceId],
		references: [device.id],
	}),
	recipients: many(campaignRecipient),
}));

export const campaignRecipientRelations = relations(
	campaignRecipient,
	({ one }) => ({
		campaign: one(campaign, {
			fields: [campaignRecipient.campaignId],
			references: [campaign.id],
		}),
		contact: one(contact, {
			fields: [campaignRecipient.contactId],
			references: [contact.id],
		}),
		group: one(chatGroup, {
			fields: [campaignRecipient.groupId],
			references: [chatGroup.id],
		}),
	}),
);

export const campaignOptOutRelations = relations(campaignOptOut, ({ one }) => ({
	tenant: one(tenant, {
		fields: [campaignOptOut.tenantId],
		references: [tenant.id],
	}),
	contact: one(contact, {
		fields: [campaignOptOut.contactId],
		references: [contact.id],
	}),
}));
