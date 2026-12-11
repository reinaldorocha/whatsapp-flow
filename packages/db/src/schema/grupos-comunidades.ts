import { relations } from "drizzle-orm";
import {
	boolean,
	index,
	integer,
	pgEnum,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core";
import { device } from "./device";

/**
 * Frente A (grupos + participantes + comunidades).
 *
 * Tabelas NOVAS com prefixo claro (`grupo_comunidade_*` /
 * `whatsapp_comunidade*`), sem alterar `chat_group`/`group_participant`
 * existentes, para a integração renumerar a migração sem conflito com as
 * outras frentes:
 * - `grupo_comunidade_meta`: configurações/metadados de cada grupo do
 *   WhatsApp (quem envia, quem edita, vínculo com comunidade, grupo de
 *   avisos, link de convite conhecido), chaveado por device + JID.
 * - `whatsapp_comunidade`: comunidades da conta (a comunidade também é um
 *   JID @g.us, mas fica separada de `chat_group` para não misturar com a
 *   lista de grupos nem com tags/fluxos existentes).
 * - `whatsapp_comunidade_subgrupo`: subgrupos vinculados + grupo de avisos.
 * - `whatsapp_comunidade_participante`: participantes da comunidade com papel.
 */

export const grupoComunidadeMeta = pgTable(
	"grupo_comunidade_meta",
	{
		id: text("id").primaryKey(),
		deviceId: text("device_id")
			.notNull()
			.references(() => device.id, { onDelete: "cascade" }),
		grupoJid: text("grupo_jid").notNull(),
		ehComunidade: boolean("eh_comunidade").default(false).notNull(),
		ehGrupoAvisos: boolean("eh_grupo_avisos").default(false).notNull(),
		comunidadePaiJid: text("comunidade_pai_jid"),
		somenteAdminsEnviam: boolean("somente_admins_enviam")
			.default(false)
			.notNull(),
		somenteAdminsEditam: boolean("somente_admins_editam")
			.default(false)
			.notNull(),
		membrosAdicionam: boolean("membros_adicionam").default(false).notNull(),
		aprovacaoEntrada: boolean("aprovacao_entrada").default(false).notNull(),
		codigoConvite: text("codigo_convite"),
		fotoUrl: text("foto_url"),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("grupo_comunidade_meta_device_jid_unique_idx").on(
			table.deviceId,
			table.grupoJid,
		),
		index("grupo_comunidade_meta_device_idx").on(table.deviceId),
		index("grupo_comunidade_meta_pai_idx").on(table.comunidadePaiJid),
	],
);

export const whatsappComunidade = pgTable(
	"whatsapp_comunidade",
	{
		id: text("id").primaryKey(),
		deviceId: text("device_id")
			.notNull()
			.references(() => device.id, { onDelete: "cascade" }),
		jid: text("jid").notNull(),
		nome: text("nome").notNull(),
		descricao: text("descricao"),
		donoJid: text("dono_jid"),
		totalParticipantes: integer("total_participantes").default(0).notNull(),
		grupoAvisosJid: text("grupo_avisos_jid"),
		somenteAdminsEnviam: boolean("somente_admins_enviam")
			.default(false)
			.notNull(),
		somenteAdminsEditam: boolean("somente_admins_editam")
			.default(false)
			.notNull(),
		membrosAdicionam: boolean("membros_adicionam").default(false).notNull(),
		aprovacaoEntrada: boolean("aprovacao_entrada").default(false).notNull(),
		codigoConvite: text("codigo_convite"),
		ehMembro: boolean("eh_membro").default(true).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("whatsapp_comunidade_device_jid_unique_idx").on(
			table.deviceId,
			table.jid,
		),
		index("whatsapp_comunidade_device_idx").on(table.deviceId),
	],
);

export const whatsappComunidadeSubgrupo = pgTable(
	"whatsapp_comunidade_subgrupo",
	{
		id: text("id").primaryKey(),
		comunidadeId: text("comunidade_id")
			.notNull()
			.references(() => whatsappComunidade.id, { onDelete: "cascade" }),
		grupoJid: text("grupo_jid").notNull(),
		nome: text("nome").notNull(),
		totalParticipantes: integer("total_participantes"),
		donoJid: text("dono_jid"),
		ehGrupoAvisos: boolean("eh_grupo_avisos").default(false).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("whatsapp_comunidade_subgrupo_unique_idx").on(
			table.comunidadeId,
			table.grupoJid,
		),
		index("whatsapp_comunidade_subgrupo_comunidade_idx").on(table.comunidadeId),
	],
);

export const whatsappComunidadePapelEnum = pgEnum("whatsapp_comunidade_papel", [
	"dono",
	"superadmin",
	"admin",
	"membro",
]);

export const whatsappComunidadeParticipante = pgTable(
	"whatsapp_comunidade_participante",
	{
		id: text("id").primaryKey(),
		comunidadeId: text("comunidade_id")
			.notNull()
			.references(() => whatsappComunidade.id, { onDelete: "cascade" }),
		jid: text("jid").notNull(),
		nome: text("nome"),
		papel: whatsappComunidadePapelEnum("papel").default("membro").notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("whatsapp_comunidade_participante_unique_idx").on(
			table.comunidadeId,
			table.jid,
		),
		index("whatsapp_comunidade_participante_comunidade_idx").on(
			table.comunidadeId,
		),
	],
);

export const grupoComunidadeMetaRelations = relations(
	grupoComunidadeMeta,
	({ one }) => ({
		device: one(device, {
			fields: [grupoComunidadeMeta.deviceId],
			references: [device.id],
		}),
	}),
);

export const whatsappComunidadeRelations = relations(
	whatsappComunidade,
	({ one, many }) => ({
		device: one(device, {
			fields: [whatsappComunidade.deviceId],
			references: [device.id],
		}),
		subgrupos: many(whatsappComunidadeSubgrupo),
		participantes: many(whatsappComunidadeParticipante),
	}),
);

export const whatsappComunidadeSubgrupoRelations = relations(
	whatsappComunidadeSubgrupo,
	({ one }) => ({
		comunidade: one(whatsappComunidade, {
			fields: [whatsappComunidadeSubgrupo.comunidadeId],
			references: [whatsappComunidade.id],
		}),
	}),
);

export const whatsappComunidadeParticipanteRelations = relations(
	whatsappComunidadeParticipante,
	({ one }) => ({
		comunidade: one(whatsappComunidade, {
			fields: [whatsappComunidadeParticipante.comunidadeId],
			references: [whatsappComunidade.id],
		}),
	}),
);
