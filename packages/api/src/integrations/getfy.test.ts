import { describe, expect, test } from "bun:test";
import {
	type GetfyFlowMapping,
	type GetfyStore,
	parseGetfyWebhook,
	processGetfyEvent,
	verifyGetfyToken,
} from "./getfy";

/**
 * Fixtures fiéis ao formato real do Getfy:
 * - envelope de app/Jobs/DispatchWebhookJob.php:
 *   {event, event_label, payload, timestamp}
 * - payload de WebhookPayloadBuilder::forOrderEvent / forCartAbandoned /
 *   forSubscriptionEvent (campos e aliases como no PHP).
 */
function envelope(event: string, payload: Record<string, unknown>) {
	return {
		event,
		event_label: event,
		payload,
		timestamp: "2026-12-11T15:00:00-03:00",
	};
}

const payloadPixGerado = {
	order: {
		id: 12345,
		status: "pending",
		amount: 197.0,
		original_amount: 197.0,
		paid_amount: 0,
		currency: "BRL",
		is_renewal: false,
		product_offer_id: 7,
		created_at: "2026-12-11T15:00:00-03:00",
	},
	customer: {
		name: "Maria Silva",
		email: "maria@email.com",
		phone: "5586999990000",
		docNumber: "12345678900",
		docType: "cpf",
		birthDate: null,
	},
	checkout_link: "https://getfy.exemplo/c/meu-produto?offer=B8BcHrY",
	product: {
		id: "prod-uuid-1",
		name: "Meu Produto",
		type: "area_membros",
		billing_type: "one_time",
		checkout_slug: "meu-produto",
	},
	offer: {
		id: 7,
		public_id: "B8BcHrY",
		name: "Oferta principal",
		price: 197.0,
		currency: "BRL",
		position: 0,
		offer_type: "variant",
	},
	payment: {
		method: "pix",
		gateway: "cajupay",
		gateway_transaction_id: "tx_1",
	},
	tracking: { utm_source: "instagram" },
	checkoutUrl: "https://getfy.exemplo/c/meu-produto?offer=B8BcHrY",
	amount: 197.0,
	status: "pending",
	paymentMethod: "pix",
	paymentMethodName: "Pix",
	pix: {
		copy_paste: "00020126580014br.gov.bcb.pix...",
		qrCode: "00020126580014br.gov.bcb.pix...",
		transaction_id: "txid-1",
	},
};

const payloadPedidoPago = {
	...payloadPixGerado,
	order: { ...payloadPixGerado.order, status: "completed", paid_amount: 197.0 },
	status: "paid",
	paidAt: "2026-12-11T15:05:00-03:00",
	pix: undefined,
};

function fakeStore(mapping: GetfyFlowMapping | null) {
	const claimed = new Set<string>();
	const finished: { status: string; detail?: string | null }[] = [];
	const contacts: unknown[] = [];
	const store: GetfyStore = {
		async claimEvent({ parsed }) {
			if (claimed.has(parsed.dedupeKey)) {
				return { outcome: "duplicado", receivedEventId: "evt-1" };
			}
			claimed.add(parsed.dedupeKey);
			return { outcome: "novo", receivedEventId: "evt-1" };
		},
		async findMapping() {
			return mapping;
		},
		async upsertContact(input) {
			contacts.push(input);
			return "contato-1";
		},
		async finishEvent(input) {
			finished.push({ status: input.status, detail: input.detail });
		},
	};
	return { store, finished, contacts };
}

const mappingAtivo = {
	flowId: "fluxo-1",
	flowName: "Recuperação Pix",
	flowStatus: "active",
	deviceId: "device-1",
	flowRow: { id: "fluxo-1" },
} as unknown as GetfyFlowMapping;

describe("parseGetfyWebhook", () => {
	test("pix_gerado: extrai pedido, cliente, produto, valor e pix", () => {
		const result = parseGetfyWebhook(envelope("pix_gerado", payloadPixGerado));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const { parsed } = result;
		expect(parsed.event).toBe("pix_gerado");
		expect(parsed.orderId).toBe("12345");
		expect(parsed.dedupeKey).toBe("pix_gerado:12345");
		expect(parsed.nome).toBe("Maria Silva");
		expect(parsed.email).toBe("maria@email.com");
		expect(parsed.telefone).toBe("5586999990000");
		expect(parsed.produto).toBe("Meu Produto");
		expect(parsed.valor).toBe(197);
		expect(parsed.pixCopiaECola).toContain("br.gov.bcb.pix");
		expect(parsed.variables.orderId).toBe("12345");
		expect(parsed.variables.pedido_id).toBe("12345");
		expect(parsed.variables.nome).toBe("Maria Silva");
		expect(parsed.variables.valor_formatado).toContain("197");
		// Documento não vai para o resumo gravado.
		expect(JSON.stringify(parsed.summary)).not.toContain("12345678900");
	});

	test("pedido_pago: mesmo pedido, chave de idempotência diferente do pix", () => {
		const result = parseGetfyWebhook(
			envelope("pedido_pago", payloadPedidoPago),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.parsed.dedupeKey).toBe("pedido_pago:12345");
		expect(result.parsed.statusPedido).toBe("completed");
	});

	test("carrinho_abandonado: sem telefone, id da sessão", () => {
		const result = parseGetfyWebhook(
			envelope("carrinho_abandonado", {
				checkout_session: {
					id: 99,
					product_offer_id: 7,
					email: "joao@email.com",
					name: "João",
					birthDate: null,
				},
				customer: { name: "João", email: "joao@email.com", birthDate: null },
				product: { id: "prod-uuid-1", name: "Meu Produto" },
				offer: { id: 7, name: "Oferta principal", price: 197.0 },
			}),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.parsed.telefone).toBeNull();
		expect(result.parsed.orderId).toBe("99");
		expect(result.parsed.dedupeKey).toBe("carrinho_abandonado:99");
	});

	test("assinatura_renovada: id da assinatura e valor do plano", () => {
		const result = parseGetfyWebhook(
			envelope("assinatura_renovada", {
				subscription: { id: 55, status: "active", effective_status: "active" },
				customer: {
					name: "Ana",
					email: "ana@email.com",
					phone: "5511988887777",
					birthDate: null,
				},
				product: { id: "prod-2", name: "Assinatura X" },
				subscription_plan: { id: 3, name: "Plano mensal", price: 49.9 },
			}),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.parsed.orderId).toBe("55");
		expect(result.parsed.valor).toBe(49.9);
		expect(result.parsed.oferta).toBe("Plano mensal");
	});

	test("telefone em formatos variados normaliza para DDI+DDD+número", () => {
		const formatos: [string, string | null][] = [
			["5586999990000", "5586999990000"],
			["+55 (86) 99999-0000", "5586999990000"],
			["(86) 99999-0000", "5586999990000"],
			["86 99999-0000", "5586999990000"],
			["086999990000", "5586999990000"],
			["005586999990000", "5586999990000"],
			["(86) 3222-0000", "558632220000"],
			["99999-0000", null], // sem DDD: não confia
			["", null],
			["abc", null],
		];
		for (const [entrada, esperado] of formatos) {
			const result = parseGetfyWebhook(
				envelope("pix_gerado", {
					...payloadPixGerado,
					customer: { ...payloadPixGerado.customer, phone: entrada },
				}),
			);
			expect(result.ok).toBe(true);
			if (result.ok) expect(result.parsed.telefone).toBe(esperado);
		}
	});

	test("payload inválido é rejeitado com motivo", () => {
		expect(parseGetfyWebhook(null).ok).toBe(false);
		expect(parseGetfyWebhook("texto").ok).toBe(false);
		expect(parseGetfyWebhook({ payload: {} }).ok).toBe(false);
		expect(parseGetfyWebhook({}).ok).toBe(false);
	});
});

describe("verifyGetfyToken", () => {
	test("sem token configurado aceita; com token exige Bearer igual", () => {
		expect(
			verifyGetfyToken({
				authorization: null,
				headerToken: null,
				configuredToken: undefined,
			}),
		).toBe(true);
		expect(
			verifyGetfyToken({
				authorization: "Bearer segredo",
				headerToken: null,
				configuredToken: "segredo",
			}),
		).toBe(true);
		expect(
			verifyGetfyToken({
				authorization: "Bearer errado",
				headerToken: null,
				configuredToken: "segredo",
			}),
		).toBe(false);
		expect(
			verifyGetfyToken({
				authorization: null,
				headerToken: null,
				configuredToken: "segredo",
			}),
		).toBe(false);
		expect(
			verifyGetfyToken({
				authorization: null,
				headerToken: "segredo",
				configuredToken: "segredo",
			}),
		).toBe(true);
	});
});

describe("processGetfyEvent", () => {
	test("pix_gerado com mapeamento cria contato e dispara o fluxo com variáveis", async () => {
		const { store, finished, contacts } = fakeStore(mappingAtivo);
		const parsed = parseGetfyWebhook(envelope("pix_gerado", payloadPixGerado));
		if (!parsed.ok) throw new Error("fixture inválida");
		const capturado: { variaveis: Record<string, string> | null } = {
			variaveis: null,
		};
		const result = await processGetfyEvent({
			tenantId: "tenant-1",
			parsed: parsed.parsed,
			store,
			runFlow: async ({ parsed: event }) => {
				capturado.variaveis = event.variables;
				return { status: "waiting" };
			},
		});
		expect(result.resultado).toBe("fluxo_disparado");
		expect(contacts).toHaveLength(1);
		expect(capturado.variaveis?.pedido_id).toBe("12345");
		expect(finished[0]?.status).toBe("fluxo_disparado");
	});

	test("webhook repetido do mesmo pedido+evento não dispara de novo", async () => {
		const { store } = fakeStore(mappingAtivo);
		const parsed = parseGetfyWebhook(envelope("pix_gerado", payloadPixGerado));
		if (!parsed.ok) throw new Error("fixture inválida");
		let disparos = 0;
		const runFlow = async () => {
			disparos++;
			return { status: "completed" };
		};
		const primeiro = await processGetfyEvent({
			tenantId: "tenant-1",
			parsed: parsed.parsed,
			store,
			runFlow,
		});
		const segundo = await processGetfyEvent({
			tenantId: "tenant-1",
			parsed: parsed.parsed,
			store,
			runFlow,
		});
		expect(primeiro.resultado).toBe("fluxo_disparado");
		expect(segundo.resultado).toBe("duplicado");
		expect(disparos).toBe(1);

		// O mesmo pedido pago depois é outro evento: dispara.
		const pago = parseGetfyWebhook(envelope("pedido_pago", payloadPedidoPago));
		if (!pago.ok) throw new Error("fixture inválida");
		const terceiro = await processGetfyEvent({
			tenantId: "tenant-1",
			parsed: pago.parsed,
			store,
			runFlow,
		});
		expect(terceiro.resultado).toBe("fluxo_disparado");
		expect(disparos).toBe(2);
	});

	test("evento sem mapeamento registra e não dispara (resposta 200 no endpoint)", async () => {
		const { store, finished, contacts } = fakeStore(null);
		const parsed = parseGetfyWebhook(envelope("reembolso", payloadPedidoPago));
		if (!parsed.ok) throw new Error("fixture inválida");
		let disparos = 0;
		const result = await processGetfyEvent({
			tenantId: "tenant-1",
			parsed: parsed.parsed,
			store,
			runFlow: async () => {
				disparos++;
				return { status: "completed" };
			},
		});
		expect(result.resultado).toBe("sem_mapeamento");
		expect(disparos).toBe(0);
		expect(contacts).toHaveLength(0);
		expect(finished[0]?.status).toBe("sem_mapeamento");
	});

	test("fluxo mapeado mas pausado não dispara", async () => {
		const { store, finished } = fakeStore({
			...mappingAtivo,
			flowStatus: "paused",
		});
		const parsed = parseGetfyWebhook(envelope("pix_gerado", payloadPixGerado));
		if (!parsed.ok) throw new Error("fixture inválida");
		const result = await processGetfyEvent({
			tenantId: "tenant-1",
			parsed: parsed.parsed,
			store,
			runFlow: async () => ({ status: "completed" }),
		});
		expect(result.resultado).toBe("sem_mapeamento");
		expect(finished[0]?.detail).toContain("não está ativo");
	});

	test("evento sem telefone (carrinho abandonado) não dispara fluxo", async () => {
		const { store, finished } = fakeStore(mappingAtivo);
		const parsed = parseGetfyWebhook(
			envelope("carrinho_abandonado", {
				checkout_session: { id: 99, email: "joao@email.com", name: "João" },
				customer: { name: "João", email: "joao@email.com" },
			}),
		);
		if (!parsed.ok) throw new Error("fixture inválida");
		const result = await processGetfyEvent({
			tenantId: "tenant-1",
			parsed: parsed.parsed,
			store,
			runFlow: async () => ({ status: "completed" }),
		});
		expect(result.resultado).toBe("sem_telefone");
		expect(finished[0]?.status).toBe("sem_telefone");
	});
});
