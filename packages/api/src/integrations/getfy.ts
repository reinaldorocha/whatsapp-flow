import { createHash, timingSafeEqual } from "node:crypto";
import type { createDb } from "@whatsapp-flow/db";
import { contact as contactTable } from "@whatsapp-flow/db/schema/contact";
import { flow } from "@whatsapp-flow/db/schema/device";
import {
	getfyEventFlow,
	getfyReceivedEvent,
} from "@whatsapp-flow/db/schema/getfy";
import { and, eq, or, sql } from "drizzle-orm";
import { isValidEmail, normalizePhone } from "../contacts/phone";

/**
 * Adaptador de webhook do Getfy (checkout do Reinaldo).
 *
 * Formato real do Getfy (lido em app/Jobs/DispatchWebhookJob.php e
 * app/Support/WebhookPayloadBuilder.php do repositório getfy):
 *
 *   POST <url cadastrada no painel do Getfy>
 *   Authorization: Bearer <token>          (só se o webhook tiver token)
 *   Content-Type: application/json
 *   {
 *     "event": "pix_gerado",               // slug do evento
 *     "event_label": "Pix gerado",
 *     "payload": { ... },                  // ver WebhookPayloadBuilder
 *     "timestamp": "2026-12-11T15:00:00-03:00"
 *   }
 *
 * O Getfy NÃO assina o corpo (sem HMAC). A autenticação é o Bearer token
 * opcional configurado no webhook do painel dele; aqui ele é conferido
 * contra a variável de ambiente GETFY_WEBHOOK_TOKEN (ou o header
 * x-getfy-token, para testes manuais). Sem GETFY_WEBHOOK_TOKEN definido,
 * o endpoint aceita sem token — configure o token nos dois lados.
 *
 * Payload (pedido): order{id,status,amount,...}, customer{name,email,
 * phone,docNumber,docType,birthDate}, product{id,name,...},
 * offer{id,name,price,...}, payment{method,...}, amount, status,
 * paymentMethod, checkoutUrl, tracking{utm_*}, e extras pix{copy_paste,
 * qrCode,transaction_id} / boleto{barcode,pdf_url,...}.
 * Carrinho abandonado: checkout_session{id,...} + customer (sem telefone:
 * o Getfy só manda e-mail e nome nesse evento).
 * Assinatura: subscription{id,status,...} + customer + subscription_plan.
 *
 * Endpoint (apps/server): POST /api/integracoes/getfy/:tenantId/webhook
 * Cadastre essa URL no painel do Getfy (Integrações → Webhooks), marque os
 * eventos desejados e, se usar token, cole o mesmo valor de
 * GETFY_WEBHOOK_TOKEN no campo de token do webhook.
 */

export const GETFY_EVENTS = [
	{ slug: "pix_gerado", label: "Pix gerado" },
	{ slug: "pedido_pago", label: "Pedido pago" },
	{ slug: "pedido_pendente", label: "Pedido pendente" },
	{ slug: "boleto_gerado", label: "Boleto gerado" },
	{ slug: "carrinho_abandonado", label: "Carrinho abandonado" },
	{ slug: "pagamento_recusado", label: "Pagamento recusado" },
	{ slug: "reembolso", label: "Reembolso" },
	{ slug: "pedido_cancelado", label: "Pedido cancelado" },
	{ slug: "envio_acesso", label: "Envio de acesso (pós-aprovação)" },
	{ slug: "assinatura_criada", label: "Assinatura criada" },
	{ slug: "assinatura_renovada", label: "Assinatura renovada" },
	{ slug: "assinatura_cancelada", label: "Assinatura cancelada" },
	{ slug: "assinatura_em_atraso", label: "Assinatura em atraso" },
] as const;

export type GetfyEventSlug = (typeof GETFY_EVENTS)[number]["slug"];

export const GETFY_EVENT_SLUGS = GETFY_EVENTS.map((e) => e.slug) as [
	GetfyEventSlug,
	...GetfyEventSlug[],
];

export function getfyEventLabel(slug: string): string {
	return GETFY_EVENTS.find((e) => e.slug === slug)?.label ?? slug;
}

export type GetfyParsedEvent = {
	event: string;
	eventLabel: string;
	/** ID do pedido (ou da assinatura/sessão, conforme o evento). */
	orderId: string | null;
	/** Chave de idempotência: "<evento>:<id>". */
	dedupeKey: string;
	nome: string | null;
	email: string | null;
	/** Telefone normalizado (só dígitos, com DDI) ou null. */
	telefone: string | null;
	produto: string | null;
	produtoId: string | null;
	oferta: string | null;
	valor: number | null;
	moeda: string | null;
	metodoPagamento: string | null;
	statusPedido: string | null;
	checkoutUrl: string | null;
	pixCopiaECola: string | null;
	boletoCodigo: string | null;
	boletoUrl: string | null;
	isTest: boolean;
	/** Resumo gravado em getfy_received_event.summary (sem documento). */
	summary: Record<string, unknown>;
	/** Variáveis disponíveis nos blocos do fluxo ({{orderId}} etc.). */
	variables: Record<string, string>;
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as JsonRecord)
		: null;
}

function asString(value: unknown): string | null {
	if (typeof value === "string") return value.trim() || null;
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	return null;
}

function asNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const parsed = Number(value.replace(",", "."));
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

export type ParseGetfyResult =
	| { ok: true; parsed: GetfyParsedEvent }
	| { ok: false; error: string };

/**
 * Lê o corpo recebido do Getfy. Aceita o envelope oficial
 * {event, event_label, payload, timestamp} e, para teste manual, o
 * payload "solto" com o campo event dentro dele.
 */
export function parseGetfyWebhook(body: unknown): ParseGetfyResult {
	const root = asRecord(body);
	if (!root)
		return { ok: false, error: "Corpo do webhook inválido: esperado JSON" };

	const payload = asRecord(root.payload) ?? root;
	const event = asString(root.event) ?? asString(payload.event);
	if (!event) {
		return { ok: false, error: "Webhook sem o campo 'event'" };
	}

	const order = asRecord(payload.order);
	const subscription = asRecord(payload.subscription);
	const checkoutSession = asRecord(payload.checkout_session);
	const customer = asRecord(payload.customer) ?? {};
	const product = asRecord(payload.product);
	const offer = asRecord(payload.offer);
	const plan = asRecord(payload.subscription_plan);
	const payment = asRecord(payload.payment);
	const pix = asRecord(payload.pix);
	const boleto = asRecord(payload.boleto);

	const orderId =
		asString(order?.id) ??
		asString(subscription?.id) ??
		asString(checkoutSession?.id);

	const nome = asString(customer.name);
	const emailRaw = asString(customer.email);
	const email = isValidEmail(emailRaw) ? emailRaw.trim().toLowerCase() : null;
	const telefone = normalizePhone(customer.phone);

	const valor =
		asNumber(payload.amount) ??
		asNumber(order?.amount) ??
		asNumber(offer?.price) ??
		asNumber(plan?.price) ??
		asNumber(boleto?.amount);
	const produto = asString(product?.name);
	const oferta = asString(offer?.name) ?? asString(plan?.name);
	const checkoutUrl =
		asString(payload.checkoutUrl) ?? asString(payload.checkout_link);
	const pixCopiaECola = asString(pix?.copy_paste) ?? asString(pix?.qrCode);
	const boletoCodigo = asString(boleto?.barcode);
	const boletoUrl = asString(boleto?.pdf_url) ?? asString(boleto?.boletoUrl);
	const metodoPagamento =
		asString(payload.paymentMethod) ?? asString(payment?.method);
	const statusPedido = asString(order?.status) ?? asString(payload.status);

	// Sem id de pedido/assinatura/sessão, a idempotência cai para um hash
	// do payload: reenvio idêntico do Getfy continua sendo duplicado.
	const dedupeKey = orderId
		? `${event}:${orderId}`
		: `${event}:hash:${createHash("sha256")
				.update(JSON.stringify(payload))
				.digest("hex")
				.slice(0, 32)}`;

	const valorFormatado =
		valor === null
			? ""
			: valor.toLocaleString("pt-BR", {
					style: "currency",
					currency: asString(order?.currency) ?? "BRL",
				});

	const variables: Record<string, string> = {
		evento: event,
		event,
		orderId: orderId ?? "",
		pedido_id: orderId ?? "",
		nome: nome ?? "",
		name: nome ?? "",
		email: email ?? "",
		telefone: telefone ?? "",
		phone: telefone ?? "",
		produto: produto ?? "",
		product: produto ?? "",
		oferta: oferta ?? "",
		valor: valor === null ? "" : String(valor),
		valor_formatado: valorFormatado,
		metodo_pagamento: metodoPagamento ?? "",
		status_pedido: statusPedido ?? "",
		checkout_url: checkoutUrl ?? "",
		pix_copia_e_cola: pixCopiaECola ?? "",
		boleto_codigo: boletoCodigo ?? "",
		boleto_url: boletoUrl ?? "",
	};

	return {
		ok: true,
		parsed: {
			event,
			eventLabel: asString(root.event_label) ?? getfyEventLabel(event),
			orderId,
			dedupeKey,
			nome,
			email,
			telefone,
			produto,
			produtoId: asString(product?.id),
			oferta,
			valor,
			moeda: asString(order?.currency) ?? asString(offer?.currency),
			metodoPagamento,
			statusPedido,
			checkoutUrl,
			pixCopiaECola,
			boletoCodigo,
			boletoUrl,
			isTest: payload.test === true,
			summary: {
				evento: event,
				pedido_id: orderId,
				nome,
				email,
				telefone,
				produto,
				oferta,
				valor,
				metodo_pagamento: metodoPagamento,
				status_pedido: statusPedido,
				teste: payload.test === true || undefined,
			},
			variables,
		},
	};
}

/**
 * Confere o token do webhook. O Getfy manda `Authorization: Bearer <token>`
 * quando o webhook tem token cadastrado; `x-getfy-token` é aceito para
 * teste manual. Sem token configurado (GETFY_WEBHOOK_TOKEN vazio), aceita.
 */
export function verifyGetfyToken(input: {
	authorization: string | null | undefined;
	headerToken: string | null | undefined;
	configuredToken: string | null | undefined;
}): boolean {
	const configured = input.configuredToken?.trim();
	if (!configured) return true;
	const bearer = input.authorization?.startsWith("Bearer ")
		? input.authorization.slice("Bearer ".length).trim()
		: "";
	const received = bearer || input.headerToken?.trim() || "";
	if (!received) return false;
	const a = Buffer.from(received);
	const b = Buffer.from(configured);
	return a.length === b.length && timingSafeEqual(a, b);
}

// ── Processamento (dependências injetáveis para teste) ─────────────

export type GetfyFlowMapping = {
	flowId: string;
	flowName: string;
	flowStatus: string;
	deviceId: string | null;
	/** Linha completa do fluxo, para o executor. */
	flowRow: typeof flow.$inferSelect;
};

export interface GetfyStore {
	/**
	 * Registra o evento (idempotência). Retorna "novo" se esta entrega deve
	 * ser processada, "duplicado" se o mesmo pedido+evento já foi tratado.
	 * Evento anterior com status "erro" pode ser reprocessado no reenvio.
	 */
	claimEvent(input: {
		tenantId: string;
		parsed: GetfyParsedEvent;
	}): Promise<{ outcome: "novo" | "duplicado"; receivedEventId: string }>;
	findMapping(
		tenantId: string,
		event: string,
	): Promise<GetfyFlowMapping | null>;
	/** Cria/atualiza o contato no device do fluxo; retorna o id. */
	upsertContact(input: {
		deviceId: string;
		telefone: string;
		nome: string | null;
		email: string | null;
	}): Promise<string>;
	finishEvent(input: {
		receivedEventId: string;
		status: string;
		detail?: string | null;
		flowId?: string | null;
		deviceId?: string | null;
	}): Promise<void>;
}

export type RunGetfyFlowFn = (input: {
	mapping: GetfyFlowMapping;
	parsed: GetfyParsedEvent;
}) => Promise<{ status: string; error?: string }>;

export type ProcessGetfyResult = {
	/** duplicado | sem_mapeamento | sem_telefone | fluxo_disparado | erro */
	resultado: string;
	detalhe?: string;
	flowId?: string;
};

export async function processGetfyEvent(input: {
	tenantId: string;
	parsed: GetfyParsedEvent;
	store: GetfyStore;
	runFlow: RunGetfyFlowFn;
}): Promise<ProcessGetfyResult> {
	const { tenantId, parsed, store } = input;
	const claim = await store.claimEvent({ tenantId, parsed });
	if (claim.outcome === "duplicado") {
		return {
			resultado: "duplicado",
			detalhe:
				"Mesmo pedido e evento já processados; fluxo não disparado de novo",
		};
	}

	try {
		const mapping = await store.findMapping(tenantId, parsed.event);
		if (!mapping) {
			await store.finishEvent({
				receivedEventId: claim.receivedEventId,
				status: "sem_mapeamento",
				detail: `Nenhum fluxo mapeado para o evento ${parsed.event}`,
			});
			return { resultado: "sem_mapeamento" };
		}
		if (mapping.flowStatus !== "active" || !mapping.deviceId) {
			const detail =
				mapping.flowStatus !== "active"
					? `Fluxo "${mapping.flowName}" não está ativo`
					: `Fluxo "${mapping.flowName}" sem dispositivo`;
			await store.finishEvent({
				receivedEventId: claim.receivedEventId,
				status: "sem_mapeamento",
				detail,
				flowId: mapping.flowId,
			});
			return {
				resultado: "sem_mapeamento",
				detalhe: detail,
				flowId: mapping.flowId,
			};
		}
		if (!parsed.telefone) {
			// Ex.: carrinho_abandonado, em que o Getfy não manda telefone.
			const detail =
				"Evento sem telefone do cliente; não dá para disparar fluxo de WhatsApp";
			await store.finishEvent({
				receivedEventId: claim.receivedEventId,
				status: "sem_telefone",
				detail,
				flowId: mapping.flowId,
				deviceId: mapping.deviceId,
			});
			return {
				resultado: "sem_telefone",
				detalhe: detail,
				flowId: mapping.flowId,
			};
		}

		await store.upsertContact({
			deviceId: mapping.deviceId,
			telefone: parsed.telefone,
			nome: parsed.nome,
			email: parsed.email,
		});
		const run = await input.runFlow({ mapping, parsed });
		const ok = run.status !== "failed";
		await store.finishEvent({
			receivedEventId: claim.receivedEventId,
			status: ok ? "fluxo_disparado" : "erro",
			detail: run.error ?? `Execução do fluxo: ${run.status}`,
			flowId: mapping.flowId,
			deviceId: mapping.deviceId,
		});
		return {
			resultado: ok ? "fluxo_disparado" : "erro",
			detalhe: run.error,
			flowId: mapping.flowId,
		};
	} catch (error) {
		const detail =
			error instanceof Error
				? error.message
				: "Erro ao processar evento do Getfy";
		await store
			.finishEvent({
				receivedEventId: claim.receivedEventId,
				status: "erro",
				detail,
			})
			.catch(() => undefined);
		throw error;
	}
}

// ── Implementação Drizzle ──────────────────────────────────────────

type Db = ReturnType<typeof createDb>;

export function createGetfyStore(db: Db): GetfyStore {
	return {
		async claimEvent({ tenantId, parsed }) {
			const [inserted] = await db
				.insert(getfyReceivedEvent)
				.values({
					id: crypto.randomUUID(),
					tenantId,
					event: parsed.event,
					dedupeKey: parsed.dedupeKey,
					orderId: parsed.orderId,
					contactPhone: parsed.telefone,
					contactEmail: parsed.email,
					summary: parsed.summary,
					status: "recebido",
				})
				.onConflictDoNothing({
					target: [getfyReceivedEvent.tenantId, getfyReceivedEvent.dedupeKey],
				})
				.returning({ id: getfyReceivedEvent.id });
			if (inserted) return { outcome: "novo", receivedEventId: inserted.id };

			const [existing] = await db
				.select({
					id: getfyReceivedEvent.id,
					status: getfyReceivedEvent.status,
				})
				.from(getfyReceivedEvent)
				.where(
					and(
						eq(getfyReceivedEvent.tenantId, tenantId),
						eq(getfyReceivedEvent.dedupeKey, parsed.dedupeKey),
					),
				)
				.limit(1);
			if (!existing) {
				throw new Error("Não foi possível registrar o evento do Getfy");
			}

			// Reenvio após erro nosso: permite reprocessar (o Getfy tenta de
			// novo quando respondemos erro). Qualquer outro status é duplicado.
			if (existing.status === "erro") {
				const [claimed] = await db
					.update(getfyReceivedEvent)
					.set({
						status: "recebido",
						resultDetail: null,
						attempts: sql`${getfyReceivedEvent.attempts} + 1`,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(getfyReceivedEvent.id, existing.id),
							eq(getfyReceivedEvent.status, "erro"),
						),
					)
					.returning({ id: getfyReceivedEvent.id });
				if (claimed) return { outcome: "novo", receivedEventId: claimed.id };
			}

			await db
				.update(getfyReceivedEvent)
				.set({
					attempts: sql`${getfyReceivedEvent.attempts} + 1`,
					updatedAt: new Date(),
				})
				.where(eq(getfyReceivedEvent.id, existing.id));
			return { outcome: "duplicado", receivedEventId: existing.id };
		},

		async findMapping(tenantId, event) {
			const [row] = await db
				.select({ flowRow: flow })
				.from(getfyEventFlow)
				.innerJoin(flow, eq(getfyEventFlow.flowId, flow.id))
				.where(
					and(
						eq(getfyEventFlow.tenantId, tenantId),
						eq(getfyEventFlow.event, event),
						eq(getfyEventFlow.isActive, true),
						eq(flow.tenantId, tenantId),
					),
				)
				.limit(1);
			if (!row) return null;
			return {
				flowId: row.flowRow.id,
				flowName: row.flowRow.name,
				flowStatus: row.flowRow.status,
				deviceId: row.flowRow.deviceId,
				flowRow: row.flowRow,
			};
		},

		async upsertContact({ deviceId, telefone, nome, email }) {
			// Mesma identidade do restante do sistema para contato privado
			// com telefone conhecido (derivePrivateIdentityKey/toPhoneJid do
			// pacote whatsapp), sem importar o pacote aqui.
			const jid = `${telefone}@s.whatsapp.net`;
			const identityKey = `phone:${telefone}`;
			const [existing] = await db
				.select({ id: contactTable.id })
				.from(contactTable)
				.where(
					and(
						eq(contactTable.deviceId, deviceId),
						or(
							eq(contactTable.identityKey, identityKey),
							eq(contactTable.phoneNumber, telefone),
							eq(contactTable.jid, jid),
						),
					),
				)
				.limit(1);
			if (existing) {
				await db
					.update(contactTable)
					.set({
						phoneNumber: telefone,
						...(nome ? { name: nome } : {}),
						...(email ? { email } : {}),
						updatedAt: new Date(),
					})
					.where(eq(contactTable.id, existing.id));
				return existing.id;
			}
			const [saved] = await db
				.insert(contactTable)
				.values({
					id: crypto.randomUUID(),
					deviceId,
					jid,
					identityKey,
					phoneNumber: telefone,
					name: nome,
					email,
					source: "getfy",
				})
				.onConflictDoNothing()
				.returning({ id: contactTable.id });
			if (saved) return saved.id;
			// Corrida com outra entrega: busca quem venceu.
			const [raced] = await db
				.select({ id: contactTable.id })
				.from(contactTable)
				.where(
					and(
						eq(contactTable.deviceId, deviceId),
						eq(contactTable.identityKey, identityKey),
					),
				)
				.limit(1);
			if (!raced) throw new Error("Não foi possível criar o contato do Getfy");
			return raced.id;
		},

		async finishEvent({ receivedEventId, status, detail, flowId, deviceId }) {
			await db
				.update(getfyReceivedEvent)
				.set({
					status,
					resultDetail: detail ?? null,
					...(flowId !== undefined ? { flowId } : {}),
					...(deviceId !== undefined ? { deviceId } : {}),
					updatedAt: new Date(),
				})
				.where(eq(getfyReceivedEvent.id, receivedEventId));
		},
	};
}
