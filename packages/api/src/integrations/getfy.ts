import { createHash, timingSafeEqual } from "node:crypto";
import type { createDb } from "@whatsapp-flow/db";
import { contact as contactTable } from "@whatsapp-flow/db/schema/contact";
import { flow } from "@whatsapp-flow/db/schema/device";
import {
	getfyEventFlow,
	getfyReceivedEvent,
} from "@whatsapp-flow/db/schema/getfy";
import { and, desc, eq, or, sql } from "drizzle-orm";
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
 * o endpoint RECUSA tudo (fail-closed): sem token, qualquer pessoa que
 * soubesse o tenantId poderia forjar pix_gerado/pedido_pago e disparar
 * fluxos para telefones arbitrários. Configure o token nos dois lados.
 *
 * Payload (pedido): order{id,status,amount,...}, customer{name,email,
 * phone,docNumber,docType,birthDate}, product{id,name,...},
 * offer{id,name,price,...}, payment{method,...}, amount, status,
 * paymentMethod, checkoutUrl, tracking{utm_*}, e extras pix{copy_paste,
 * qrCode,transaction_id} / boleto{barcode,pdf_url,...}.
 * Carrinho abandonado: checkout_session{id,...} + customer. O telefone da
 * sessão vai no customer desde o patch documentado em PATCH-GETFY.md
 * (antes o Getfy mandava null); sessão sem telefone dispara o fluxo só
 * por e-mail (blocos de WhatsApp são ignorados, e-mail/tags funcionam).
 * Envio de acesso: extras access{type,link,product_type} — só o link,
 * sem senha (sanitizeAccessPayload do Getfy); vira {{link_acesso}}.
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
	ofertaId: string | null;
	/** Link de acesso (access.link do envio_acesso), sem senha. */
	linkAcesso: string | null;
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
	const access = asRecord(payload.access);

	const orderId =
		asString(order?.id) ??
		asString(subscription?.id) ??
		asString(checkoutSession?.id);

	const nome = asString(customer.name);
	const emailRaw = asString(customer.email);
	const email = isValidEmail(emailRaw) ? emailRaw.trim().toLowerCase() : null;
	const telefone =
		normalizePhone(customer.phone) ?? normalizePhone(checkoutSession?.phone);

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
	// Só o link de acesso: o Getfy não manda senha no webhook
	// (sanitizeAccessPayload mantém type/link/product_type) e o CRM não
	// expõe senha em variável de fluxo.
	const linkAcesso = asString(access?.link) ?? asString(payload.access_link);
	const metodoPagamento =
		asString(payload.paymentMethod) ?? asString(payment?.method);
	const statusPedido = asString(order?.status) ?? asString(payload.status);

	// Idempotência: evento + id, com discriminador quando o MESMO id pode
	// gerar o evento de novo legitimamente — renovação/atraso de assinatura
	// (mesmo subscription.id todo mês) e Pix/boleto regenerado do mesmo
	// pedido (nova transação/código). Sem isso, a 2ª renovação e o Pix novo
	// eram descartados como duplicados. O discriminador prefere campos do
	// ciclo/transação; na falta, o dia do timestamp do envelope (reenvio do
	// Getfy no mesmo dia continua duplicado).
	const discriminador =
		asString(pix?.transaction_id) ??
		asString(boleto?.barcode) ??
		asString(subscription?.current_period_start) ??
		asString(subscription?.current_period_end) ??
		asString(subscription?.next_charge_at) ??
		asString(subscription?.renewed_at) ??
		(event.startsWith("assinatura_") && event !== "assinatura_criada"
			? (asString(root.timestamp) ?? asString(payload.timestamp))?.slice(0, 10)
			: null);
	// Sem id de pedido/assinatura/sessão, a idempotência cai para um hash
	// do payload: reenvio idêntico do Getfy continua sendo duplicado.
	const dedupeKey = orderId
		? `${event}:${orderId}${discriminador ? `:${discriminador}` : ""}`
		: `${event}:hash:${createHash("sha256")
				.update(JSON.stringify(payload))
				.digest("hex")
				.slice(0, 32)}`;

	const moeda = asString(order?.currency) ?? "BRL";
	const formatarValor = (v: number | null) =>
		v === null
			? ""
			: v.toLocaleString("pt-BR", { style: "currency", currency: moeda });
	const valorFormatado = formatarValor(valor);
	// Variáveis do ZapRei: valor pago (com juros), rótulo do pagamento,
	// QR do Pix, order bumps e lista de itens (principal + bumps).
	const valorPago =
		asNumber(payload.paid_amount) ?? asNumber(order?.paid_amount);
	const rotuloPagamento =
		asString(payload.paymentMethodName) ??
		asString(payment?.method_label) ??
		metodoPagamento;
	const pixQrCode = asString(pix?.qrCode) ?? asString(pix?.qrcode);
	const bumpsRaw = Array.isArray(payload.order_bumps)
		? payload.order_bumps
		: [];
	const bumps = bumpsRaw
		.map((item) => asRecord(item))
		.filter((item): item is JsonRecord => item !== null)
		.map((item) => ({
			nome: asString(item.name) ?? asString(item.product_name) ?? "",
			valor: asNumber(item.amount) ?? asNumber(item.price),
		}))
		.filter((item) => item.nome);
	const bumpsTotal = bumps.reduce((sum, b) => sum + (b.valor ?? 0), 0);
	const bumpsLista = bumps
		.map(
			(b) =>
				`• ${b.nome}${b.valor !== null ? ` — ${formatarValor(b.valor)}` : ""}`,
		)
		.join("\n");
	const itensLista = [
		produto
			? `• ${produto}${valor !== null ? ` — ${valorFormatado}` : ""}`
			: "",
		bumpsLista,
	]
		.filter(Boolean)
		.join("\n");
	const primeiroNome = nome ? (nome.trim().split(/\s+/)[0] ?? "") : "";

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
		link_acesso: linkAcesso ?? "",
		access_link: linkAcesso ?? "",
		produto_id: asString(product?.id) ?? "",
		oferta_id: asString(offer?.id) ?? asString(plan?.id) ?? "",
		pix_copia_e_cola: pixCopiaECola ?? "",
		pix_qrcode: pixQrCode ?? "",
		boleto_codigo: boletoCodigo ?? "",
		boleto_url: boletoUrl ?? "",
		primeiro_nome: primeiroNome,
		first_name: primeiroNome,
		valor_pago: valorPago === null ? "" : String(valorPago),
		valor_pago_formatado: formatarValor(valorPago),
		rotulo_pagamento: rotuloPagamento ?? "",
		tem_bumps: bumps.length ? "sim" : "nao",
		bumps_nomes: bumps.map((b) => b.nome).join(", "),
		bumps_lista: bumpsLista,
		bumps_secao: bumps.length ? `Order Bumps:\n${bumpsLista}` : "",
		bumps_total: bumps.length ? String(bumpsTotal) : "",
		bumps_total_formatado: bumps.length ? formatarValor(bumpsTotal) : "",
		itens_lista: itensLista,
		items_list: itensLista,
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
			ofertaId: asString(offer?.id) ?? asString(plan?.id),
			linkAcesso,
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
 * teste manual. Sem token configurado (GETFY_WEBHOOK_TOKEN vazio), recusa
 * tudo (fail-closed — ver cabeçalho do arquivo).
 */
export function verifyGetfyToken(input: {
	authorization: string | null | undefined;
	headerToken: string | null | undefined;
	configuredToken: string | null | undefined;
}): boolean {
	const configured = input.configuredToken?.trim();
	if (!configured) return false;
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
	/** Filtros da regra (item 13); todos vazios = regra geral do evento. */
	productId?: string | null;
	offerId?: string | null;
	productNameContains?: string | null;
	offerNameContains?: string | null;
	priority?: number;
};

/**
 * A regra casa com o evento? Filtro preenchido precisa bater (ID exato;
 * nome por "contém", sem diferenciar maiúsculas). Regra sem filtro casa
 * com tudo — é o mapeamento clássico de 1 fluxo por evento.
 */
export function mappingMatchesEvent(
	mapping: Pick<
		GetfyFlowMapping,
		"productId" | "offerId" | "productNameContains" | "offerNameContains"
	>,
	parsed: GetfyParsedEvent,
): boolean {
	if (mapping.productId && mapping.productId !== parsed.produtoId) return false;
	if (mapping.offerId && mapping.offerId !== parsed.ofertaId) return false;
	if (
		mapping.productNameContains &&
		!(parsed.produto ?? "")
			.toLowerCase()
			.includes(mapping.productNameContains.toLowerCase())
	)
		return false;
	if (
		mapping.offerNameContains &&
		!(parsed.oferta ?? "")
			.toLowerCase()
			.includes(mapping.offerNameContains.toLowerCase())
	)
		return false;
	return true;
}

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
	/**
	 * Todas as regras ativas do evento (item 13: vários fluxos por evento,
	 * com filtro por produto/oferta), da maior prioridade para a menor.
	 * Compatível com o mapeamento antigo de 1 fluxo (regra sem filtro).
	 */
	findMappings(tenantId: string, event: string): Promise<GetfyFlowMapping[]>;
	/** Cria/atualiza o contato no device do fluxo; retorna o id. */
	upsertContact(input: {
		deviceId: string;
		telefone: string;
		nome: string | null;
		email: string | null;
	}): Promise<string>;
	/**
	 * Contato só-e-mail (carrinho sem telefone): identidade email:<e-mail>,
	 * para tags/e-mail funcionarem sem WhatsApp.
	 */
	upsertEmailContact(input: {
		deviceId: string;
		email: string;
		nome: string | null;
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
	/**
	 * duplicado | sem_mapeamento | sem_telefone | fluxo_disparado |
	 * fluxos_disparados | erro
	 */
	resultado: string;
	detalhe?: string;
	flowId?: string;
	/** Fluxos disparados (item 13), na ordem das regras. */
	flowIds?: string[];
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
		const mappings = (await store.findMappings(tenantId, parsed.event)).filter(
			(mapping) => mappingMatchesEvent(mapping, parsed),
		);
		if (mappings.length === 0) {
			await store.finishEvent({
				receivedEventId: claim.receivedEventId,
				status: "sem_mapeamento",
				detail: `Nenhum fluxo mapeado para o evento ${parsed.event} (ou nenhuma regra bateu com o produto/oferta)`,
			});
			return { resultado: "sem_mapeamento" };
		}

		const runnable = mappings.filter(
			(mapping) => mapping.flowStatus === "active" && mapping.deviceId,
		);
		if (runnable.length === 0) {
			const first = mappings[0] as GetfyFlowMapping;
			const detail =
				first.flowStatus !== "active"
					? `Fluxo "${first.flowName}" não está ativo`
					: `Fluxo "${first.flowName}" sem dispositivo`;
			await store.finishEvent({
				receivedEventId: claim.receivedEventId,
				status: "sem_mapeamento",
				detail,
				flowId: first.flowId,
			});
			return {
				resultado: "sem_mapeamento",
				detalhe: detail,
				flowId: first.flowId,
			};
		}

		// Sem telefone mas com e-mail (carrinho abandonado de sessão sem
		// telefone): dispara mesmo assim — o executor ignora blocos de
		// WhatsApp e roda e-mail/tags (item 11). Sem os dois, não há canal.
		if (!parsed.telefone && !parsed.email) {
			const detail =
				"Evento sem telefone e sem e-mail do cliente; nenhum canal para disparar o fluxo";
			await store.finishEvent({
				receivedEventId: claim.receivedEventId,
				status: "sem_telefone",
				detail,
				flowId: runnable[0]?.flowId,
				deviceId: runnable[0]?.deviceId,
			});
			return {
				resultado: "sem_telefone",
				detalhe: detail,
				flowId: runnable[0]?.flowId,
			};
		}

		const semTelefone = !parsed.telefone;
		const disparados: string[] = [];
		const erros: string[] = [];
		for (const mapping of runnable) {
			const deviceId = mapping.deviceId as string;
			if (parsed.telefone) {
				await store.upsertContact({
					deviceId,
					telefone: parsed.telefone,
					nome: parsed.nome,
					email: parsed.email,
				});
			} else if (parsed.email) {
				await store.upsertEmailContact({
					deviceId,
					email: parsed.email,
					nome: parsed.nome,
				});
			}
			const run = await input.runFlow({ mapping, parsed });
			if (run.status === "failed") {
				erros.push(`${mapping.flowName}: ${run.error ?? run.status}`);
			} else {
				disparados.push(mapping.flowId);
			}
		}

		const ok = disparados.length > 0;
		const detailParts = [
			semTelefone
				? "Sem telefone: fluxo disparado só por e-mail (blocos de WhatsApp ignorados)"
				: null,
			disparados.length > 1
				? `${disparados.length} fluxos disparados para o evento`
				: null,
			erros.length > 0 ? `Erros: ${erros.join("; ")}` : null,
		].filter(Boolean);
		await store.finishEvent({
			receivedEventId: claim.receivedEventId,
			status: ok ? "fluxo_disparado" : "erro",
			detail: detailParts.join(" · ") || "Fluxo disparado",
			flowId: disparados[0] ?? runnable[0]?.flowId,
			deviceId: runnable[0]?.deviceId,
		});
		return {
			resultado: ok
				? disparados.length > 1
					? "fluxos_disparados"
					: "fluxo_disparado"
				: "erro",
			detalhe: detailParts.join(" · ") || undefined,
			flowId: disparados[0] ?? runnable[0]?.flowId,
			flowIds: disparados,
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

		async findMappings(tenantId, event) {
			const rows = await db
				.select({ mapping: getfyEventFlow, flowRow: flow })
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
				.orderBy(desc(getfyEventFlow.priority), getfyEventFlow.createdAt);
			return rows.map((row) => ({
				flowId: row.flowRow.id,
				flowName: row.flowRow.name,
				flowStatus: row.flowRow.status,
				deviceId: row.flowRow.deviceId,
				flowRow: row.flowRow,
				productId: row.mapping.productId,
				offerId: row.mapping.offerId,
				productNameContains: row.mapping.productNameContains,
				offerNameContains: row.mapping.offerNameContains,
				priority: row.mapping.priority,
			}));
		},

		async upsertEmailContact({ deviceId, email, nome }) {
			const identityKey = `email:${email}`;
			const [existing] = await db
				.select({ id: contactTable.id })
				.from(contactTable)
				.where(
					and(
						eq(contactTable.deviceId, deviceId),
						or(
							eq(contactTable.identityKey, identityKey),
							eq(contactTable.email, email),
						),
					),
				)
				.limit(1);
			if (existing) {
				await db
					.update(contactTable)
					.set({
						email,
						...(nome ? { name: nome } : {}),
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
					jid: identityKey,
					identityKey,
					email,
					name: nome,
					isWaContact: false,
					source: "getfy",
				})
				.onConflictDoNothing()
				.returning({ id: contactTable.id });
			if (saved) return saved.id;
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
