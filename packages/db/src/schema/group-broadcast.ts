import { relations } from "drizzle-orm";
import {
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { chatGroup } from "./contact";
import { device } from "./device";
import { tenant } from "./tenant";

/**
 * Disparo manual para grupos do WhatsApp (frente B — conversa do grupo +
 * disparo manual). Migração 0012 (renumerar na integração se outra frente
 * usar o mesmo número).
 *
 * - `group_manual_broadcast`: um disparo avulso confirmado pelo painel,
 *   para um ou vários grupos (podem ser de devices diferentes da mesma
 *   organização; só Baileys/QR — grupo na Meta oficial não existe).
 *   Guarda o conteúdo, o modo de menção e o intervalo aleatório entre
 *   grupos. Status em `text` (não enum), no espírito de `campaign`.
 * - `group_manual_broadcast_recipient`: um grupo destinatário, com o
 *   relatório por grupo (pendente/enviando/enviado/erro + motivo).
 *   `inbox_message_id` é texto sem FK de propósito: a FK inversa já
 *   existe (`inbox_message.group_broadcast_id`) e FK nos dois sentidos
 *   criaria ciclo entre as tabelas.
 */

export type GroupBroadcastStatus =
	| "pendente"
	| "enviando"
	| "concluido"
	| "concluido_com_erros";

export type GroupBroadcastRecipientStatus =
	| "pendente"
	| "enviando"
	| "enviado"
	| "erro";

export type GroupMentionMode = "nenhuma" | "todos" | "selecionados";

export type GroupManualMessageType =
	| "text"
	| "image"
	| "video"
	| "audio"
	| "document"
	| "sticker"
	| "link-preview";

export const groupManualBroadcast = pgTable(
	"group_manual_broadcast",
	{
		id: text("id").primaryKey(),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		createdByUserId: text("created_by_user_id").references(() => user.id, {
			onDelete: "set null",
		}),
		status: text("status")
			.$type<GroupBroadcastStatus>()
			.default("pendente")
			.notNull(),
		messageType: text("message_type")
			.$type<GroupManualMessageType>()
			.default("text")
			.notNull(),
		/** Texto da mensagem ou legenda da mídia. */
		text: text("text"),
		mediaUrl: text("media_url"),
		fileName: text("file_name"),
		mimetype: text("mimetype"),
		linkUrl: text("link_url"),
		linkTitle: text("link_title"),
		linkDescription: text("link_description"),
		mentionMode: text("mention_mode")
			.$type<GroupMentionMode>()
			.default("nenhuma")
			.notNull(),
		/** JIDs mencionados quando mention_mode = "selecionados". */
		mentionJids: jsonb("mention_jids").$type<string[]>(),
		intervalMinSeconds: integer("interval_min_seconds").default(5).notNull(),
		intervalMaxSeconds: integer("interval_max_seconds").default(15).notNull(),
		totalGroups: integer("total_groups").default(0).notNull(),
		sentGroups: integer("sent_groups").default(0).notNull(),
		failedGroups: integer("failed_groups").default(0).notNull(),
		finishedAt: timestamp("finished_at"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("group_manual_broadcast_tenant_idx").on(table.tenantId),
		index("group_manual_broadcast_tenant_created_idx").on(
			table.tenantId,
			table.createdAt,
		),
		index("group_manual_broadcast_status_idx").on(table.status),
	],
);

export const groupManualBroadcastRecipient = pgTable(
	"group_manual_broadcast_recipient",
	{
		id: text("id").primaryKey(),
		broadcastId: text("broadcast_id")
			.notNull()
			.references(() => groupManualBroadcast.id, { onDelete: "cascade" }),
		groupId: text("group_id").references(() => chatGroup.id, {
			onDelete: "set null",
		}),
		deviceId: text("device_id").references(() => device.id, {
			onDelete: "set null",
		}),
		/** Cópias para o relatório continuar legível se o grupo sumir. */
		groupJid: text("group_jid").notNull(),
		groupSubject: text("group_subject"),
		status: text("status")
			.$type<GroupBroadcastRecipientStatus>()
			.default("pendente")
			.notNull(),
		error: text("error"),
		providerMessageId: text("provider_message_id"),
		/** Mensagem gravada no histórico do grupo (sem FK, ver cabeçalho). */
		inboxMessageId: text("inbox_message_id"),
		sentAt: timestamp("sent_at"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		// Mesmo grupo (mesmo JID) em dois números são destinatários distintos.
		uniqueIndex("group_manual_broadcast_recipient_unique_idx").on(
			table.broadcastId,
			table.deviceId,
			table.groupJid,
		),
		index("group_manual_broadcast_recipient_broadcast_idx").on(
			table.broadcastId,
		),
		index("group_manual_broadcast_recipient_status_idx").on(table.status),
	],
);

export const groupManualBroadcastRelations = relations(
	groupManualBroadcast,
	({ many }) => ({
		recipients: many(groupManualBroadcastRecipient),
	}),
);

export const groupManualBroadcastRecipientRelations = relations(
	groupManualBroadcastRecipient,
	({ one }) => ({
		broadcast: one(groupManualBroadcast, {
			fields: [groupManualBroadcastRecipient.broadcastId],
			references: [groupManualBroadcast.id],
		}),
		group: one(chatGroup, {
			fields: [groupManualBroadcastRecipient.groupId],
			references: [chatGroup.id],
		}),
	}),
);
