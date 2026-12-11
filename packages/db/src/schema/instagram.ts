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
import { contact } from "./contact";
import { device, flow, flowExecutionLog } from "./device";
import { tenant } from "./tenant";

/**
 * Módulo Instagram (port do UaiFlow, sem Supabase).
 *
 * Decisão de arquitetura: a automação do Instagram reaproveita o modelo de
 * fluxo existente (`flow` + canvas + executor). Cada conta conectada ganha um
 * "device-sombra" (`device.provider = 'instagram'`), então logs de execução,
 * sessões de espera, delay agendado, contatos e tags funcionam sem duplicar
 * o motor. O gatilho IG fica no bloco de gatilho do fluxo
 * (`flow.trigger_type = 'instagram'` + `trigger_config` com tipo de gatilho,
 * palavras-chave, tipo de correspondência e post opcional).
 *
 * - `instagram_account`: conta conectada por organização, token cifrado com
 *   o mesmo mecanismo de segredos do projeto (SETTINGS_ENCRYPTION_KEY,
 *   AES-256-GCM em @whatsapp-flow/auth/crypto). `ig_user_id` é único no
 *   sistema inteiro porque o webhook da Meta só traz esse id no `entry.id`:
 *   uma conta do Instagram pertence a uma única organização por vez.
 * - `instagram_contact`: contato do Instagram (igsid) vinculado ao contato
 *   unificado (`contact`, sob o device-sombra) e, quando houver telefone ou
 *   e-mail que case com um contato de outro canal, a `unified_contact_id`.
 *   Tags ficam em `contact_tag` (mesma tabela do WhatsApp).
 * - `instagram_event`: cada evento de webhook recebido, com chave de
 *   idempotência única (`dedupe_key`). Execuções ficam em
 *   `flow_execution_log` (trigger_source = 'instagram'), ligadas aqui.
 */
export const instagramAccount = pgTable(
	"instagram_account",
	{
		id: text("id").primaryKey(),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		/** Usuário que conectou a conta (dono do device-sombra e das tags). */
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		/** Device-sombra (provider 'instagram') usado pelos fluxos/contatos. */
		deviceId: text("device_id")
			.notNull()
			.references(() => device.id, { onDelete: "cascade" }),
		/** ID da conta profissional na Meta (entry.id do webhook). */
		igUserId: text("ig_user_id").notNull(),
		username: text("username").notNull(),
		name: text("name"),
		profilePictureUrl: text("profile_picture_url"),
		/** Token de longa duração cifrado (nunca em texto puro). */
		accessTokenEncrypted: text("access_token_encrypted").notNull(),
		tokenExpiresAt: timestamp("token_expires_at"),
		lastTokenRefreshAt: timestamp("last_token_refresh_at"),
		webhookSubscribedAt: timestamp("webhook_subscribed_at"),
		/** conectada | desconectada | erro */
		status: text("status").default("conectada").notNull(),
		lastError: text("last_error"),
		isActive: boolean("is_active").default(true).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("instagram_account_ig_user_unique_idx").on(table.igUserId),
		uniqueIndex("instagram_account_device_unique_idx").on(table.deviceId),
		index("instagram_account_tenant_idx").on(table.tenantId),
	],
);

export const instagramContact = pgTable(
	"instagram_contact",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => instagramAccount.id, { onDelete: "cascade" }),
		/** Contato unificado sob o device-sombra (tags vivem nele). */
		contactId: text("contact_id")
			.notNull()
			.references(() => contact.id, { onDelete: "cascade" }),
		/** Mesmo cliente em outro canal (casado por telefone/e-mail), se houver. */
		unifiedContactId: text("unified_contact_id").references(() => contact.id, {
			onDelete: "set null",
		}),
		/** IGSID: id do usuário no escopo da conta conectada. */
		igsid: text("igsid").notNull(),
		username: text("username"),
		name: text("name"),
		profilePictureUrl: text("profile_picture_url"),
		followerCount: integer("follower_count"),
		/** Segue a conta conectada (checagem do gate de seguidor). */
		isFollower: boolean("is_follower"),
		isBusinessFollowUser: boolean("is_business_follow_user"),
		followerCheckedAt: timestamp("follower_checked_at"),
		/** Pediu para parar (opt-out por DM: "parar", "stop"...). */
		optOut: boolean("opt_out").default(false).notNull(),
		lastFlowId: text("last_flow_id").references(() => flow.id, {
			onDelete: "set null",
		}),
		lastInteractionAt: timestamp("last_interaction_at"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("instagram_contact_account_igsid_unique_idx").on(
			table.accountId,
			table.igsid,
		),
		uniqueIndex("instagram_contact_contact_unique_idx").on(table.contactId),
		index("instagram_contact_unified_idx").on(table.unifiedContactId),
	],
);

export const instagramEvent = pgTable(
	"instagram_event",
	{
		id: text("id").primaryKey(),
		/** Nula quando o webhook chegou para uma conta não conectada. */
		accountId: text("account_id").references(() => instagramAccount.id, {
			onDelete: "cascade",
		}),
		/** comentario | dm | story | postback | reacao | outro */
		eventType: text("event_type").notNull(),
		/** Chave de idempotência: ex. "comentario:<id>", "dm:<mid>". */
		dedupeKey: text("dedupe_key").notNull(),
		igsid: text("igsid"),
		username: text("username"),
		commentId: text("comment_id"),
		mediaId: text("media_id"),
		text: text("text"),
		payload: jsonb("payload").default("{}").notNull(),
		/**
		 * recebido | processado | sem_match | sessao_retomada | opt_out |
		 * opt_in | ignorado | sem_conta | erro
		 */
		status: text("status").default("recebido").notNull(),
		resultDetail: text("result_detail"),
		flowId: text("flow_id").references(() => flow.id, {
			onDelete: "set null",
		}),
		executionLogId: text("execution_log_id").references(
			() => flowExecutionLog.id,
			{ onDelete: "set null" },
		),
		/** Quantas vezes a Meta entregou este mesmo evento. */
		attempts: integer("attempts").default(1).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("instagram_event_dedupe_unique_idx").on(table.dedupeKey),
		index("instagram_event_account_created_idx").on(
			table.accountId,
			table.createdAt,
		),
		index("instagram_event_status_idx").on(table.status),
	],
);

export const instagramAccountRelations = relations(
	instagramAccount,
	({ one, many }) => ({
		tenant: one(tenant, {
			fields: [instagramAccount.tenantId],
			references: [tenant.id],
		}),
		user: one(user, {
			fields: [instagramAccount.userId],
			references: [user.id],
		}),
		device: one(device, {
			fields: [instagramAccount.deviceId],
			references: [device.id],
		}),
		contacts: many(instagramContact),
		events: many(instagramEvent),
	}),
);

export const instagramContactRelations = relations(
	instagramContact,
	({ one }) => ({
		account: one(instagramAccount, {
			fields: [instagramContact.accountId],
			references: [instagramAccount.id],
		}),
		contact: one(contact, {
			fields: [instagramContact.contactId],
			references: [contact.id],
		}),
	}),
);

export const instagramEventRelations = relations(instagramEvent, ({ one }) => ({
	account: one(instagramAccount, {
		fields: [instagramEvent.accountId],
		references: [instagramAccount.id],
	}),
	flow: one(flow, {
		fields: [instagramEvent.flowId],
		references: [flow.id],
	}),
}));
