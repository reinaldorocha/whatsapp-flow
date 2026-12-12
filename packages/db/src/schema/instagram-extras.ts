import { relations } from "drizzle-orm";
import {
	boolean,
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { contact } from "./contact";
import { flow } from "./device";
import { instagramAccount } from "./instagram";
import { tenant } from "./tenant";

/**
 * Frente Instagram (itens 1, 2, 6, 8 e 10): tabelas novas, sem alterar as
 * existentes, para minimizar conflito com as outras frentes.
 *
 * - `instagram_account_settings`: por conta conectada — fluxo padrão
 *   (boas-vindas) para DM sem palavra-chave, palavras e respostas de
 *   opt-in/opt-out configuráveis, fluxos opcionais de opt-in/opt-out e o
 *   menu persistente + ice breakers do direct (rascunho salvo aqui;
 *   publicação na Meta registra a data).
 * - `contact_automation_pause`: pausa humana por contato (vale para o
 *   contato unificado, então o motor respeita em WhatsApp, Instagram,
 *   Getfy/webhook e continuações agendadas). `paused_until` nulo = pausa
 *   sem prazo, até alguém retomar manualmente.
 * - `instagram_publication`: publicação de conteúdo (feed, reel, story,
 *   carrossel) por URL de mídia, imediata ou agendada pela fila de jobs.
 * - `instagram_public_page_settings`: nome/contato exibidos nas páginas
 *   públicas de privacidade e exclusão de dados do app da Meta.
 */

export const instagramAccountSettings = pgTable(
	"instagram_account_settings",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => instagramAccount.id, { onDelete: "cascade" }),
		/** Canal ligado: desligado, eventos da conta não disparam automação (sem desconectar). */
		channelActive: boolean("channel_active").default(true).notNull(),
		/** Conta principal da organização (padrão em seletores/publicação). */
		isDefault: boolean("is_default").default(false).notNull(),
		/** Fluxo padrão (boas-vindas) p/ DM sem palavra-chave correspondente. */
		defaultFlowId: text("default_flow_id").references(() => flow.id, {
			onDelete: "set null",
		}),
		defaultFlowEnabled: boolean("default_flow_enabled")
			.default(false)
			.notNull(),
		/** Fluxos opcionais disparados no opt-in/opt-out (ex.: etiquetar). */
		optInFlowId: text("opt_in_flow_id").references(() => flow.id, {
			onDelete: "set null",
		}),
		optOutFlowId: text("opt_out_flow_id").references(() => flow.id, {
			onDelete: "set null",
		}),
		/** Palavras/frases extras de opt-out (além das padrão), JSON string[]. */
		optOutWords: jsonb("opt_out_words").default("[]").notNull(),
		/** Palavras/frases extras de opt-in (além das padrão), JSON string[]. */
		optInWords: jsonb("opt_in_words").default("[]").notNull(),
		/** Se false, só as palavras configuradas aqui valem (sem as padrão). */
		useDefaultOptWords: boolean("use_default_opt_words")
			.default(true)
			.notNull(),
		/** Confirmação enviada na DM quando a pessoa pede para parar. */
		optOutReply: text("opt_out_reply"),
		/** Confirmação enviada na DM quando a pessoa volta a aceitar. */
		optInReply: text("opt_in_reply"),
		/** Menu persistente: JSON [{title,type,payload?,url?}] (máx. 5). */
		persistentMenu: jsonb("persistent_menu").default("[]").notNull(),
		/** Ice breakers: JSON [{question,payload}] (máx. 4, limite da Meta). */
		iceBreakers: jsonb("ice_breakers").default("[]").notNull(),
		menuPublishedAt: timestamp("menu_published_at"),
		iceBreakersPublishedAt: timestamp("ice_breakers_published_at"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("instagram_account_settings_account_unique_idx").on(
			table.accountId,
		),
	],
);

export const contactAutomationPause = pgTable(
	"contact_automation_pause",
	{
		id: text("id").primaryKey(),
		contactId: text("contact_id")
			.notNull()
			.references(() => contact.id, { onDelete: "cascade" }),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		/** Até quando a automação fica pausada; nulo = sem prazo. */
		pausedUntil: timestamp("paused_until"),
		reason: text("reason"),
		/** manual | instagram-inbox | contato | conversa */
		source: text("source").default("manual").notNull(),
		pausedByUserId: text("paused_by_user_id").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("contact_automation_pause_contact_unique_idx").on(
			table.contactId,
		),
		index("contact_automation_pause_tenant_idx").on(table.tenantId),
		index("contact_automation_pause_until_idx").on(table.pausedUntil),
	],
);

export const instagramPublication = pgTable(
	"instagram_publication",
	{
		id: text("id").primaryKey(),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		accountId: text("account_id")
			.notNull()
			.references(() => instagramAccount.id, { onDelete: "cascade" }),
		/** feed | reel | story-imagem | story-video | carrossel */
		kind: text("kind").notNull(),
		caption: text("caption"),
		/** JSON [{type:"image"|"video",url,coverUrl?}] — URLs públicas. */
		mediaItems: jsonb("media_items").default("[]").notNull(),
		/** agendada | publicando | publicada | erro | cancelada */
		status: text("status").default("agendada").notNull(),
		scheduledAt: timestamp("scheduled_at"),
		publishedAt: timestamp("published_at"),
		containerId: text("container_id"),
		mediaId: text("media_id"),
		permalink: text("permalink"),
		error: text("error"),
		createdByUserId: text("created_by_user_id").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("instagram_publication_account_idx").on(table.accountId),
		index("instagram_publication_status_schedule_idx").on(
			table.status,
			table.scheduledAt,
		),
	],
);

export const instagramPublicPageSettings = pgTable(
	"instagram_public_page_settings",
	{
		id: text("id").primaryKey(),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		/** Nome exibido nas páginas públicas (vazio = nome da organização). */
		displayName: text("display_name"),
		/** E-mail de contato p/ privacidade/exclusão de dados. */
		contactEmail: text("contact_email"),
		/** Texto extra opcional ao final da política de privacidade. */
		privacyExtra: text("privacy_extra"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("instagram_public_page_settings_tenant_unique_idx").on(
			table.tenantId,
		),
	],
);

export const instagramAccountSettingsRelations = relations(
	instagramAccountSettings,
	({ one }) => ({
		account: one(instagramAccount, {
			fields: [instagramAccountSettings.accountId],
			references: [instagramAccount.id],
		}),
		defaultFlow: one(flow, {
			fields: [instagramAccountSettings.defaultFlowId],
			references: [flow.id],
		}),
	}),
);

export const contactAutomationPauseRelations = relations(
	contactAutomationPause,
	({ one }) => ({
		contact: one(contact, {
			fields: [contactAutomationPause.contactId],
			references: [contact.id],
		}),
		tenant: one(tenant, {
			fields: [contactAutomationPause.tenantId],
			references: [tenant.id],
		}),
	}),
);

export const instagramPublicationRelations = relations(
	instagramPublication,
	({ one }) => ({
		account: one(instagramAccount, {
			fields: [instagramPublication.accountId],
			references: [instagramAccount.id],
		}),
		tenant: one(tenant, {
			fields: [instagramPublication.tenantId],
			references: [tenant.id],
		}),
	}),
);
