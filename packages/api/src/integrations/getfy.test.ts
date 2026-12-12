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

function fakeStore(mapping: GetfyFlowMapping | GetfyFlowMapping[] | null) {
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
		async findMappings() {
			if (!mapping) return [];
			return Array.isArray(mapping) ? mapping : [mapping];
		},
		async upsertContact(input) {
			contacts.push(input);
			return "contato-1";
		},
		async upsertEmailContact(input) {
			contacts.push({ emailOnly: true, ...input });
			return "contato-email-1";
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
		expect(parsed.dedupeKey).toBe("pix_gerado:12345:txid-1");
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

	test("variáveis ZapRei: primeiro nome, valor pago, rótulo, QR e bumps", () => {
		const result = parseGetfyWebhook(
			envelope("pedido_pago", {
				...payloadPixGerado,
				paid_amount: 216.7,
				paymentMethod: "card",
				paymentMethodName: "Cartão de crédito",
				order_bumps: [
					{ product_id: "b1", name: "Bump A", amount: 29.9, currency: "BRL" },
					{ product_id: "b2", name: "Bump B", amount: 19.9, currency: "BRL" },
				],
			}),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const v = result.parsed.variables;
		expect(v.primeiro_nome).toBe("Maria");
		expect(v.valor_pago).toBe("216.7");
		expect(v.valor_pago_formatado).toContain("216");
		expect(v.rotulo_pagamento).toBe("Cartão de crédito");
		expect(v.pix_qrcode).toContain("br.gov.bcb.pix");
		expect(v.tem_bumps).toBe("sim");
		expect(v.bumps_nomes).toBe("Bump A, Bump B");
		expect(v.bumps_lista).toContain("Bump A");
		expect(v.bumps_secao).toContain("Order Bumps:");
		expect(v.bumps_total).toBe("49.8");
		expect(v.itens_lista).toContain("Meu Produto");
		expect(v.itens_lista).toContain("Bump B");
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

	test("dedupe: renovação de outro mês e Pix regenerado não são duplicados", () => {
		const renovacao = (timestamp: string) =>
			parseGetfyWebhook({
				...envelope("assinatura_renovada", {
					subscription: { id: 55, status: "active" },
					customer: { name: "Ana", email: "ana@email.com" },
				}),
				timestamp,
			});
		const dez = renovacao("2026-12-11T15:00:00-03:00");
		const jan = renovacao("2027-01-11T15:00:00-03:00");
		const dezReenvio = renovacao("2026-12-11T18:00:00-03:00");
		if (!dez.ok || !jan.ok || !dezReenvio.ok) throw new Error("parse falhou");
		expect(jan.parsed.dedupeKey).not.toBe(dez.parsed.dedupeKey);
		expect(dezReenvio.parsed.dedupeKey).toBe(dez.parsed.dedupeKey);

		const pix = (txid: string) =>
			parseGetfyWebhook(
				envelope("pix_gerado", {
					...payloadPixGerado,
					pix: { copy_paste: "x", transaction_id: txid },
				}),
			);
		const pix1 = pix("txid-1");
		const pix2 = pix("txid-2");
		if (!pix1.ok || !pix2.ok) throw new Error("parse falhou");
		expect(pix2.parsed.dedupeKey).not.toBe(pix1.parsed.dedupeKey);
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
	test("sem token configurado recusa tudo (fail-closed); com token exige Bearer igual", () => {
		expect(
			verifyGetfyToken({
				authorization: null,
				headerToken: null,
				configuredToken: undefined,
			}),
		).toBe(false);
		expect(
			verifyGetfyToken({
				authorization: "Bearer qualquer",
				headerToken: null,
				configuredToken: "  ",
			}),
		).toBe(false);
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

	test("carrinho sem telefone mas com e-mail dispara só por e-mail (item 11)", async () => {
		const { store, finished, contacts } = fakeStore(mappingAtivo);
		const parsed = parseGetfyWebhook(
			envelope("carrinho_abandonado", {
				checkout_session: { id: 99, email: "joao@email.com", name: "João" },
				customer: { name: "João", email: "joao@email.com" },
			}),
		);
		if (!parsed.ok) throw new Error("fixture inválida");
		let rodou = false;
		const result = await processGetfyEvent({
			tenantId: "tenant-1",
			parsed: parsed.parsed,
			store,
			runFlow: async () => {
				rodou = true;
				return { status: "completed" };
			},
		});
		expect(rodou).toBe(true);
		expect(result.resultado).toBe("fluxo_disparado");
		expect(finished[0]?.status).toBe("fluxo_disparado");
		expect(finished[0]?.detail).toContain("só por e-mail");
		expect(contacts[0]).toMatchObject({
			emailOnly: true,
			email: "joao@email.com",
		});
	});

	test("evento sem telefone e sem e-mail não dispara", async () => {
		const { store, finished } = fakeStore(mappingAtivo);
		const parsed = parseGetfyWebhook(
			envelope("carrinho_abandonado", {
				checkout_session: { id: 100, name: "Sem contato" },
				customer: { name: "Sem contato" },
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

describe("itens 11–13: telefone do carrinho, link de acesso, vários fluxos", () => {
	test("carrinho_abandonado com telefone da sessão (patch do Getfy)", () => {
		const result = parseGetfyWebhook(
			envelope("carrinho_abandonado", {
				checkout_session: {
					id: 99,
					email: "joao@email.com",
					name: "João",
					phone: "5511988887777",
				},
				customer: {
					name: "João",
					email: "joao@email.com",
					phone: "5511988887777",
				},
				product: { id: "prod-1", name: "Meu Produto" },
				offer: { id: 7, name: "Oferta principal", price: 197 },
			}),
		);
		if (!result.ok) throw new Error("fixture inválida");
		expect(result.parsed.telefone).toBe("5511988887777");
		expect(result.parsed.ofertaId).toBe("7");
		expect(result.parsed.variables.oferta_id).toBe("7");
	});

	test("envio_acesso expõe {{link_acesso}} sem senha (item 12)", () => {
		const result = parseGetfyWebhook(
			envelope("envio_acesso", {
				...payloadPedidoPago,
				access: {
					type: "area_membros",
					link: "https://exemplo.com/m/entrar",
					product_type: "curso",
					// Mesmo se um dia vier senha no payload, não vira variável.
					password: "segredo-nao-expor",
				},
			}),
		);
		if (!result.ok) throw new Error("fixture inválida");
		expect(result.parsed.linkAcesso).toBe("https://exemplo.com/m/entrar");
		expect(result.parsed.variables.link_acesso).toBe(
			"https://exemplo.com/m/entrar",
		);
		expect(JSON.stringify(result.parsed.variables)).not.toContain(
			"segredo-nao-expor",
		);
		expect(JSON.stringify(result.parsed.summary)).not.toContain(
			"segredo-nao-expor",
		);
	});

	test("vários fluxos por evento com filtro por produto/oferta (item 13)", async () => {
		const geral = { ...mappingAtivo, flowId: "geral", flowName: "Geral" };
		const doProduto = {
			...mappingAtivo,
			flowId: "produto",
			flowName: "Do produto",
			productNameContains: "meu produto",
			priority: 10,
		};
		const deOutro = {
			...mappingAtivo,
			flowId: "outro",
			flowName: "De outro produto",
			productId: "prod-diferente",
			priority: 20,
		};
		const { store } = fakeStore([deOutro, doProduto, geral]);
		const parsed = parseGetfyWebhook(envelope("pix_gerado", payloadPixGerado));
		if (!parsed.ok) throw new Error("fixture inválida");
		const rodados: string[] = [];
		const result = await processGetfyEvent({
			tenantId: "tenant-1",
			parsed: parsed.parsed,
			store,
			runFlow: async ({ mapping }) => {
				rodados.push(mapping.flowId);
				return { status: "completed" };
			},
		});
		// Regra de outro produto não casa; geral (sem filtro) e a do
		// produto disparam, na ordem recebida (prioridade vem da store).
		expect(rodados).toEqual(["produto", "geral"]);
		expect(result.resultado).toBe("fluxos_disparados");
		expect(result.flowIds).toEqual(["produto", "geral"]);
	});

	test("nenhuma regra casa com o produto → sem_mapeamento", async () => {
		const { store, finished } = fakeStore([
			{ ...mappingAtivo, offerId: "oferta-que-nao-e" },
		]);
		const parsed = parseGetfyWebhook(envelope("pix_gerado", payloadPixGerado));
		if (!parsed.ok) throw new Error("fixture inválida");
		const result = await processGetfyEvent({
			tenantId: "tenant-1",
			parsed: parsed.parsed,
			store,
			runFlow: async () => ({ status: "completed" }),
		});
		expect(result.resultado).toBe("sem_mapeamento");
		expect(finished[0]?.status).toBe("sem_mapeamento");
	});
});
