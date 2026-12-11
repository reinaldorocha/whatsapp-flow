import { describe, expect, test } from "bun:test";
import {
	applyAddTag,
	applyRemoveTag,
	evaluateTagCondition,
	executeSendEmailNode,
	type FlowContactRef,
	type TagStore,
} from "../engine/flow-node-actions";
import {
	type GetfyFlowMapping,
	type GetfyParsedEvent,
	type GetfyStore,
	parseGetfyWebhook,
	processGetfyEvent,
} from "./getfy";

/**
 * Teste de integração SIMULADO da jornada completa de recuperação de Pix,
 * sem nenhum serviço real (sem Postgres, sem WhatsApp, sem SMTP, sem Getfy):
 *
 *   webhook Getfy pix_gerado (fixture fiel ao formato real)
 *     → contato criado + tags pagamento-pendente(-<pedido>)
 *     → aguardar (delay curto, segundos viram milissegundos aqui)
 *     → condição por tag lendo o store na hora
 *     → lembrete no WhatsApp (mock) + e-mail (mock)
 *
 *   webhook pedido_pago antes do fim da espera
 *     → remove as tags de pendente, adiciona compra-aprovada
 *     → a condição lê "não" e NENHUM lembrete sai
 *
 *   webhook repetido (reenvio do Getfy) → idempotência, sem duplicar nada
 *
 * O que é real aqui: parse do webhook, processGetfyEvent (idempotência,
 * mapeamento, criação de contato) e as ações dos blocos add-tag/remove-tag/
 * tag-condition/send-email. O que é falso: os stores (memória, mesma
 * semântica dos fakes das fases anteriores), o envio de WhatsApp, o SMTP e o
 * agendamento do delay (setTimeout em vez da fila no Postgres). O executor
 * completo (executeFlow) exige Postgres e fica para o teste manual na VPS —
 * ver README-INSTALACAO.md.
 */

const ESPERA_MS = 60;
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

function envelope(event: string, payload: Record<string, unknown>) {
	return {
		event,
		event_label: event,
		payload,
		timestamp: "2026-12-11T15:00:00-03:00",
	};
}

// Fixture fiel ao WebhookPayloadBuilder do Getfy (mesma de getfy.test.ts).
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

type ContatoFake = {
	id: string;
	telefone: string;
	nome: string | null;
	email: string | null;
	tags: Set<string>;
};

/** Mundo falso compartilhado: um único "banco" em memória para os dois stores. */
function criarMundoSimulado() {
	const contatos = new Map<string, ContatoFake>(); // por telefone
	const eventosReivindicados = new Set<string>();
	const eventosFinalizados: { status: string }[] = [];
	const whatsappsEnviados: { para: string; texto: string }[] = [];
	const emailsEnviados: { to: string; subject: string; text: string }[] = [];
	let seq = 0;

	const garantirContato = (telefone: string): ContatoFake => {
		let contato = contatos.get(telefone);
		if (!contato) {
			contato = {
				id: `contato-${++seq}`,
				telefone,
				nome: null,
				email: null,
				tags: new Set(),
			};
			contatos.set(telefone, contato);
		}
		return contato;
	};
	const porId = (id: string) =>
		[...contatos.values()].find((c) => c.id === id) ?? null;
	const telefoneDoRef = (ref: FlowContactRef) =>
		ref.contactNumber ?? ref.replyJid.split("@")[0] ?? "";

	const tagStore: TagStore = {
		async resolveOwnerUserId() {
			return "user-1";
		},
		async findContactId(ref) {
			return contatos.get(telefoneDoRef(ref))?.id ?? null;
		},
		async ensureContact(ref) {
			return garantirContato(telefoneDoRef(ref)).id;
		},
		async findOrCreateTag(_userId, name) {
			return { id: `tag:${name.toLowerCase()}`, name };
		},
		async addContactTag(contactId, tagId) {
			porId(contactId)?.tags.add(tagId.replace(/^tag:/, ""));
		},
		async removeContactTagByName(contactId, _userId, name) {
			return porId(contactId)?.tags.delete(name.toLowerCase()) ?? false;
		},
		async contactHasTag(contactId, _userId, name) {
			return porId(contactId)?.tags.has(name.toLowerCase()) ?? false;
		},
	};

	const mappings: Record<string, GetfyFlowMapping> = {
		pix_gerado: {
			flowId: "fluxo-recuperacao-pix",
			flowName: "Recuperação Pix",
			flowStatus: "active",
			deviceId: "device-1",
			flowRow: { id: "fluxo-recuperacao-pix" },
		} as unknown as GetfyFlowMapping,
		pedido_pago: {
			flowId: "fluxo-pedido-pago",
			flowName: "Pedido pago",
			flowStatus: "active",
			deviceId: "device-1",
			flowRow: { id: "fluxo-pedido-pago" },
		} as unknown as GetfyFlowMapping,
	};

	const getfyStore: GetfyStore = {
		async claimEvent({ parsed }) {
			if (eventosReivindicados.has(parsed.dedupeKey)) {
				return { outcome: "duplicado", receivedEventId: "evt-1" };
			}
			eventosReivindicados.add(parsed.dedupeKey);
			return { outcome: "novo", receivedEventId: `evt-${++seq}` };
		},
		async findMappings(_tenantId, event) {
			const mapping = mappings[event];
			return mapping ? [mapping] : [];
		},
		async upsertEmailContact() {
			return "contato-email";
		},
		async upsertContact({ telefone, nome, email }) {
			const contato = garantirContato(telefone);
			contato.nome = nome ?? contato.nome;
			contato.email = email ?? contato.email;
			return contato.id;
		},
		async finishEvent({ status }) {
			eventosFinalizados.push({ status });
		},
	};

	const render = (texto: string, variaveis: Record<string, string>) =>
		texto.replace(
			/\{\{(\w+)\}\}/g,
			(_m, chave: string) => variaveis[chave] ?? "",
		);

	/**
	 * Mini-interpretador dos dois fluxos documentados no README-INSTALACAO.md,
	 * usando as ações reais dos blocos. O delay agenda a continuação (como a
	 * fila no Postgres faz) e retorna "waiting" na hora.
	 */
	async function runFlow(input: {
		mapping: GetfyFlowMapping;
		parsed: GetfyParsedEvent;
	}): Promise<{ status: string }> {
		const { mapping, parsed } = input;
		const telefone = parsed.telefone as string;
		const ref: FlowContactRef = {
			deviceId: mapping.deviceId as string,
			contactKey: `phone:${telefone}`,
			contactNumber: telefone,
			replyJid: `${telefone}@s.whatsapp.net`,
		};
		const pedido = parsed.orderId as string;

		if (parsed.event === "pedido_pago") {
			await applyRemoveTag(tagStore, ref, "pagamento-pendente");
			await applyRemoveTag(tagStore, ref, `pagamento-pendente-${pedido}`);
			await applyAddTag(tagStore, ref, "compra-aprovada");
			await applyAddTag(tagStore, ref, `compra-aprovada-${pedido}`);
			return { status: "completed" };
		}

		// pix_gerado → tags → aguardar → condição por tag+pedido → lembrete
		await applyAddTag(tagStore, ref, "pagamento-pendente");
		await applyAddTag(tagStore, ref, `pagamento-pendente-${pedido}`);

		setTimeout(() => {
			void (async () => {
				const aindaPendente = await evaluateTagCondition(
					tagStore,
					ref,
					`pagamento-pendente-${pedido}`,
				);
				if (!aindaPendente) return; // já pagou: nenhum lembrete
				whatsappsEnviados.push({
					para: telefone,
					texto: render(
						"Oi {{nome}}! Seu Pix de {{valor_formatado}} do {{produto}} ainda está pendente. Código Pix: {{pix_copia_e_cola}}",
						parsed.variables,
					),
				});
				await executeSendEmailNode({
					data: {
						emailTo: "",
						emailSubject: "Seu Pix de {{produto}} está pendente",
						emailBody:
							"Oi {{nome}}, finalize o pagamento de {{valor_formatado}}: {{pix_copia_e_cola}}",
					},
					variables: parsed.variables,
					render: (texto) => render(texto, parsed.variables),
					send: async (mensagem) => {
						emailsEnviados.push(mensagem);
						return { sent: true };
					},
				});
			})();
		}, ESPERA_MS);
		return { status: "waiting" };
	}

	async function receberWebhook(
		event: string,
		payload: Record<string, unknown>,
	) {
		const resultado = parseGetfyWebhook(envelope(event, payload));
		if (!resultado.ok) throw new Error(`fixture inválida: ${resultado.error}`);
		return processGetfyEvent({
			tenantId: "org-1",
			parsed: resultado.parsed,
			store: getfyStore,
			runFlow,
		});
	}

	return {
		contatos,
		eventosFinalizados,
		whatsappsEnviados,
		emailsEnviados,
		receberWebhook,
	};
}

describe("fluxo completo simulado: recuperação de Pix (Getfy → tag → delay → condição → lembrete)", () => {
	test("pix_gerado cria contato, aplica tags e após a espera manda WhatsApp + e-mail", async () => {
		const mundo = criarMundoSimulado();

		const resultado = await mundo.receberWebhook(
			"pix_gerado",
			payloadPixGerado,
		);
		expect(resultado.resultado).toBe("fluxo_disparado");

		const contato = mundo.contatos.get("5586999990000");
		expect(contato?.nome).toBe("Maria Silva");
		expect(contato?.email).toBe("maria@email.com");
		expect(contato?.tags.has("pagamento-pendente")).toBe(true);
		expect(contato?.tags.has("pagamento-pendente-12345")).toBe(true);

		// Durante a espera, nada saiu ainda.
		expect(mundo.whatsappsEnviados).toHaveLength(0);
		expect(mundo.emailsEnviados).toHaveLength(0);

		await dormir(ESPERA_MS + 80);

		expect(mundo.whatsappsEnviados).toHaveLength(1);
		expect(mundo.whatsappsEnviados[0]?.para).toBe("5586999990000");
		expect(mundo.whatsappsEnviados[0]?.texto).toContain("Maria Silva");
		expect(mundo.whatsappsEnviados[0]?.texto).toContain("197");
		expect(mundo.whatsappsEnviados[0]?.texto).toContain("br.gov.bcb.pix");

		expect(mundo.emailsEnviados).toHaveLength(1);
		expect(mundo.emailsEnviados[0]?.to).toBe("maria@email.com");
		expect(mundo.emailsEnviados[0]?.subject).toContain("Meu Produto");
	});

	test("pedido_pago antes do fim da espera remove a tag e nenhum lembrete sai", async () => {
		const mundo = criarMundoSimulado();

		await mundo.receberWebhook("pix_gerado", payloadPixGerado);
		// Pagou dentro da janela de espera (30 min no fluxo real).
		const pago = await mundo.receberWebhook("pedido_pago", payloadPedidoPago);
		expect(pago.resultado).toBe("fluxo_disparado");

		const contato = mundo.contatos.get("5586999990000");
		expect(contato?.tags.has("pagamento-pendente")).toBe(false);
		expect(contato?.tags.has("pagamento-pendente-12345")).toBe(false);
		expect(contato?.tags.has("compra-aprovada")).toBe(true);
		expect(contato?.tags.has("compra-aprovada-12345")).toBe(true);

		await dormir(ESPERA_MS + 80);

		expect(mundo.whatsappsEnviados).toHaveLength(0);
		expect(mundo.emailsEnviados).toHaveLength(0);
	});

	test("webhook repetido não duplica contato, tag nem lembrete", async () => {
		const mundo = criarMundoSimulado();

		const primeiro = await mundo.receberWebhook("pix_gerado", payloadPixGerado);
		const repetido = await mundo.receberWebhook("pix_gerado", payloadPixGerado);
		expect(primeiro.resultado).toBe("fluxo_disparado");
		expect(repetido.resultado).toBe("duplicado");
		expect(mundo.contatos.size).toBe(1);

		await dormir(ESPERA_MS + 80);

		expect(mundo.whatsappsEnviados).toHaveLength(1);
		expect(mundo.emailsEnviados).toHaveLength(1);
		expect(
			mundo.eventosFinalizados.filter((e) => e.status === "fluxo_disparado"),
		).toHaveLength(1);
	});
});
