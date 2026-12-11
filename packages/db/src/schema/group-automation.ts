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
import { chatGroup } from "./contact";
import { device } from "./device";

/**
 * Automação por grupo do WhatsApp (frente D): boas-vindas a novo
 * participante e moderação básica (link/palavras proibidas), configuradas
 * na tela de Grupos. Uma linha por grupo sincronizado; sem linha = tudo
 * desligado. Remoção de reincidente nasce desligada.
 */
export const groupAutomationSetting = pgTable(
	"group_automation_setting",
	{
		id: text("id").primaryKey(),
		groupId: text("group_id")
			.notNull()
			.references(() => chatGroup.id, { onDelete: "cascade" }),
		deviceId: text("device_id")
			.notNull()
			.references(() => device.id, { onDelete: "cascade" }),
		// Boas-vindas (mensagens aceitam {{participante_nome}},
		// {{participante_telefone}} e {{grupo_nome}}; vazio = não envia).
		welcomeEnabled: boolean("welcome_enabled").default(false).notNull(),
		welcomeGroupMessage: text("welcome_group_message"),
		welcomeDmMessage: text("welcome_dm_message"),
		// Moderação básica.
		moderationEnabled: boolean("moderation_enabled").default(false).notNull(),
		blockLinks: boolean("block_links").default(true).notNull(),
		forbiddenWords: jsonb("forbidden_words")
			.$type<string[]>()
			.default([])
			.notNull(),
		warnInGroup: boolean("warn_in_group").default(true).notNull(),
		warnMessage: text("warn_message"),
		// Remover quem repetir: desligado por padrão, limiar configurável.
		removeRepeatOffender: boolean("remove_repeat_offender")
			.default(false)
			.notNull(),
		repeatThreshold: integer("repeat_threshold").default(3).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("group_automation_setting_group_unique_idx").on(table.groupId),
		index("group_automation_setting_device_idx").on(table.deviceId),
	],
);

/**
 * Registro de cada ação de moderação (apagou, não era admin, avisou,
 * removeu, erro), com o motivo — exibido na tela de Grupos.
 */
export const groupModerationLog = pgTable(
	"group_moderation_log",
	{
		id: text("id").primaryKey(),
		groupId: text("group_id")
			.notNull()
			.references(() => chatGroup.id, { onDelete: "cascade" }),
		deviceId: text("device_id")
			.notNull()
			.references(() => device.id, { onDelete: "cascade" }),
		participantJid: text("participant_jid"),
		participantNumber: text("participant_number"),
		participantName: text("participant_name"),
		providerMessageId: text("provider_message_id"),
		/** link | palavra_proibida */
		reason: text("reason").notNull(),
		/** Trecho que casou (domínio do link ou palavra), nunca a mensagem toda. */
		matched: text("matched"),
		/** apagada | sem_admin | avisada | removido | erro */
		action: text("action").notNull(),
		detail: text("detail"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [
		index("group_moderation_log_group_created_idx").on(
			table.groupId,
			table.createdAt,
		),
		index("group_moderation_log_participant_idx").on(
			table.groupId,
			table.participantJid,
		),
	],
);
