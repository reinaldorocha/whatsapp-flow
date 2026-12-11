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
import { device, flow } from "./device";
import { tenant } from "./tenant";

/**
 * Integração com o checkout Getfy (webhooks de saída do Getfy).
 *
 * - `getfy_event_flow`: regras evento do Getfy → fluxo, por organização
 *   (tenant). Várias regras por evento (item 13), com filtro opcional por
 *   produto/oferta (ID exato ou nome "contém") e prioridade; regra sem
 *   filtro é o mapeamento clássico de 1 fluxo por evento. Evento sem
 *   regra que case não dispara nada, mas o recebimento é registrado.
 * - `getfy_received_event`: registro de cada evento recebido, com chave de
 *   idempotência única por organização (`dedupe_key` = evento + id do
 *   pedido/assinatura/sessão). O mesmo pedido+evento recebido de novo não
 *   dispara o fluxo outra vez; só incrementa `attempts`.
 */
export const getfyEventFlow = pgTable(
	"getfy_event_flow",
	{
		id: text("id").primaryKey(),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		/** Slug do evento no Getfy, ex.: "pix_gerado", "pedido_pago". */
		event: text("event").notNull(),
		flowId: text("flow_id")
			.notNull()
			.references(() => flow.id, { onDelete: "cascade" }),
		/** Filtros da regra (item 13); null = casa com qualquer um. */
		productId: text("product_id"),
		offerId: text("offer_id"),
		productNameContains: text("product_name_contains"),
		offerNameContains: text("offer_name_contains"),
		/** Maior roda primeiro (ordem de disparo entre regras que casam). */
		priority: integer("priority").default(0).notNull(),
		isActive: boolean("is_active").default(true).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		index("getfy_event_flow_tenant_event_idx").on(table.tenantId, table.event),
		index("getfy_event_flow_flow_idx").on(table.flowId),
	],
);

export const getfyReceivedEvent = pgTable(
	"getfy_received_event",
	{
		id: text("id").primaryKey(),
		tenantId: text("tenant_id")
			.notNull()
			.references(() => tenant.id, { onDelete: "cascade" }),
		event: text("event").notNull(),
		/** Chave de idempotência: "<evento>:<id do pedido/assinatura/sessão>". */
		dedupeKey: text("dedupe_key").notNull(),
		orderId: text("order_id"),
		contactPhone: text("contact_phone"),
		contactEmail: text("contact_email"),
		/** Payload resumido (sem CPF/documento), para auditoria. */
		summary: jsonb("summary").default("{}").notNull(),
		/**
		 * Resultado do processamento:
		 * recebido | fluxo_disparado | sem_mapeamento | sem_telefone | erro
		 */
		status: text("status").default("recebido").notNull(),
		resultDetail: text("result_detail"),
		flowId: text("flow_id").references(() => flow.id, {
			onDelete: "set null",
		}),
		deviceId: text("device_id").references(() => device.id, {
			onDelete: "set null",
		}),
		/** Quantas vezes o Getfy entregou este mesmo evento. */
		attempts: integer("attempts").default(1).notNull(),
		createdAt: timestamp("created_at").defaultNow().notNull(),
		updatedAt: timestamp("updated_at")
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("getfy_received_event_tenant_dedupe_unique_idx").on(
			table.tenantId,
			table.dedupeKey,
		),
		index("getfy_received_event_tenant_created_idx").on(
			table.tenantId,
			table.createdAt,
		),
	],
);

export const getfyEventFlowRelations = relations(getfyEventFlow, ({ one }) => ({
	tenant: one(tenant, {
		fields: [getfyEventFlow.tenantId],
		references: [tenant.id],
	}),
	flow: one(flow, {
		fields: [getfyEventFlow.flowId],
		references: [flow.id],
	}),
}));

export const getfyReceivedEventRelations = relations(
	getfyReceivedEvent,
	({ one }) => ({
		tenant: one(tenant, {
			fields: [getfyReceivedEvent.tenantId],
			references: [tenant.id],
		}),
		flow: one(flow, {
			fields: [getfyReceivedEvent.flowId],
			references: [flow.id],
		}),
	}),
);
