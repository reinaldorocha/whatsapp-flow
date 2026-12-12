import { relations } from "drizzle-orm";
import {
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { chatGroup } from "./contact";
import { device } from "./device";
import { tenant } from "./tenant";

/**
 * Mensagens para grupos do WhatsApp (frente C): agendamento avulso ou
 * recorrente (diário/semanal/mensal) para um ou vários grupos e/ou tags de
 * grupo, só via dispositivo Baileys/QR (a API oficial da Meta não envia
 * para grupos).
 *
 * - `group_message_schedule`: a regra (frequência, horário, fuso, alvo,
 *   mensagem) + próxima execução materializada em `next_run_at` (UTC).
 *   O fuso é explícito por agendamento; o padrão da tela é
 *   America/Fortaleza.
 * - `group_message_schedule_run`: cada execução (com totais).
 * - `group_message_schedule_run_target`: resultado por grupo em cada
 *   execução (enviado/erro/ignorado).
 *
 * Status/frequência/tipo são `text` (não enum), no mesmo espírito do
 * módulo de campanhas, para evoluir sem migração de enum.
 */

export type GroupScheduleFrequency = "avulso" | "diario" | "semanal" | "mensal";
export type GroupScheduleStatus =
	| "ativa"
	| "pausada"
	| "cancelada"
	| "concluida";
export type GroupMessageType =
	| "texto"
	| "imagem"
	| "link"
	| "video"
	| "audio"
	| "documento"
	| "figurinha";
export type GroupScheduleRunStatus =
	| "executando"
	| "concluida"
	| "parcial"
	| "erro";
export type GroupScheduleTargetStatus = "enviado" | "erro" | "ignorado";

/** Alvo do agendamento/campanha de grupos. */
export type GroupAudience = {
	/** todos = todos os grupos do dispositivo; grupos = seleção manual;
	 * tags = grupos com alguma das tags; misto = grupos e/ou tags. */
	tipo: "todos" | "grupos" | "tags" | "misto";
	groupIds?: string[];
	tagIds?: string[];
};

export const groupMessageSchedule = pgTable(
	"group_message_schedule",
	{
		id: text("id").primaryKey(),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		createdByUserId: text("created_by_user_id")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
		/** Dispositivo Baileys/QR que envia (Meta oficial não envia p/ grupo). */
		deviceId: text("device_id")
			.notNull()
			.references(() => device.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		/** ativa | pausada | cancelada | concluida */
		status: text("status")
			.$type<GroupScheduleStatus>()
			.default("ativa")
			.notNull(),
		/** texto | imagem | link */
		messageType: text("message_type")
			.$type<GroupMessageType>()
			.default("texto")
			.notNull(),
		/** Texto da mensagem (legenda, quando imagem). */
		body: text("body").notNull(),
		/** URL pública https da imagem ou do link (quando imagem/link). */
		mediaUrl: text("media_url"),
		audience: jsonb("audience").$type<GroupAudience>().notNull(),
		/** avulso | diario | semanal | mensal */
		frequency: text("frequency")
			.$type<GroupScheduleFrequency>()
			.default("avulso")
			.notNull(),
		/** Horário local "HH:MM" no fuso abaixo (recorrente). */
		timeOfDay: text("time_of_day"),
		/** Dias da semana 0=domingo..6=sábado (semanal). */
		weekDays: jsonb("week_days").$type<number[]>(),
		/** Dia do mês 1..31 (mensal; meses curtos usam o último dia). */
		monthDay: integer("month_day"),
		/** Fuso IANA explícito do horário (padrão America/Fortaleza). */
		timezone: text("timezone").default("America/Fortaleza").notNull(),
		/** Data/hora do envio avulso (UTC). */
		scheduledAt: timestamp("scheduled_at"),
		/** Fim opcional da recorrência (inclusive, UTC). */
		endsAt: timestamp("ends_at"),
		/** Próxima execução calculada (UTC); nulo quando concluída/cancelada. */
		nextRunAt: timestamp("next_run_at"),
		lastRunAt: timestamp("last_run_at"),
		/** Intervalo aleatório entre grupos da mesma execução (anti-ban). */
		intervalMinSeconds: integer("interval_min_seconds").default(10).notNull(),
		intervalMaxSeconds: integer("interval_max_seconds").default(30).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("group_message_schedule_tenant_status_idx").on(
			table.tenantId,
			table.status,
		),
		index("group_message_schedule_due_idx").on(table.status, table.nextRunAt),
		index("group_message_schedule_device_idx").on(table.deviceId),
	],
);

export const groupMessageScheduleRun = pgTable(
	"group_message_schedule_run",
	{
		id: text("id").primaryKey(),
		scheduleId: text("schedule_id")
			.notNull()
			.references(() => groupMessageSchedule.id, { onDelete: "cascade" }),
		/** Horário para o qual a execução estava marcada (UTC). */
		scheduledFor: timestamp("scheduled_for").notNull(),
		/** executando | concluida | parcial | erro */
		status: text("status")
			.$type<GroupScheduleRunStatus>()
			.default("executando")
			.notNull(),
		totalGroups: integer("total_groups").default(0).notNull(),
		sentCount: integer("sent_count").default(0).notNull(),
		errorCount: integer("error_count").default(0).notNull(),
		skippedCount: integer("skipped_count").default(0).notNull(),
		/** Erro geral da execução (ex.: nenhum grupo no alvo). */
		error: text("error"),
		startedAt: timestamp("started_at").defaultNow().notNull(),
		finishedAt: timestamp("finished_at"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [
		index("group_message_schedule_run_schedule_idx").on(
			table.scheduleId,
			table.createdAt,
		),
	],
);

export const groupMessageScheduleRunTarget = pgTable(
	"group_message_schedule_run_target",
	{
		id: text("id").primaryKey(),
		runId: text("run_id")
			.notNull()
			.references(() => groupMessageScheduleRun.id, { onDelete: "cascade" }),
		groupId: text("group_id").references(() => chatGroup.id, {
			onDelete: "set null",
		}),
		/** JID do grupo no momento do envio (ex.: 120207...@g.us). */
		jid: text("jid").notNull(),
		groupName: text("group_name"),
		/** enviado | erro | ignorado */
		status: text("status")
			.$type<GroupScheduleTargetStatus>()
			.default("enviado")
			.notNull(),
		error: text("error"),
		providerMessageId: text("provider_message_id"),
		sentAt: timestamp("sent_at"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
	},
	(table) => [
		index("group_message_schedule_run_target_run_idx").on(
			table.runId,
			table.status,
		),
	],
);

export const groupMessageScheduleRelations = relations(
	groupMessageSchedule,
	({ one, many }) => ({
		tenant: one(tenant, {
			fields: [groupMessageSchedule.tenantId],
			references: [tenant.id],
		}),
		device: one(device, {
			fields: [groupMessageSchedule.deviceId],
			references: [device.id],
		}),
		runs: many(groupMessageScheduleRun),
	}),
);

export const groupMessageScheduleRunRelations = relations(
	groupMessageScheduleRun,
	({ one, many }) => ({
		schedule: one(groupMessageSchedule, {
			fields: [groupMessageScheduleRun.scheduleId],
			references: [groupMessageSchedule.id],
		}),
		targets: many(groupMessageScheduleRunTarget),
	}),
);
