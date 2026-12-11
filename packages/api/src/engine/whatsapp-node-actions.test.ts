import { describe, expect, test } from "bun:test";
import {
	buildCtaFallbackText,
	buildLinkPreviewText,
	buildVCard,
	ctaCopyCodes,
	parseCtaButtons,
	resolveRecipientJid,
	simulateFlow,
	validateContactCard,
	validateLinkPreview,
	validateStickerUrl,
} from "./whatsapp-node-actions";

describe("destinatário (item 15: grupo/número/contato)", () => {
	test("contato usa o replyJid; sem telefone retorna erro tratável", () => {
		expect(resolveRecipientJid({}, "5511999@s.whatsapp.net")).toEqual({
			ok: true,
			jid: "5511999@s.whatsapp.net",
			descricao: "contato",
		});
		const sem = resolveRecipientJid({}, "");
		expect(sem.ok).toBe(false);
	});

	test("grupo exige JID @g.us válido", () => {
		const ok = resolveRecipientJid(
			{
				recipientType: "grupo",
				groupJid: "120207123456789012@g.us",
				groupName: "Equipe",
			},
			"",
		);
		expect(ok).toEqual({
			ok: true,
			jid: "120207123456789012@g.us",
			descricao: "grupo:Equipe",
		});
		expect(
			resolveRecipientJid(
				{ recipientType: "grupo", groupJid: "5511999@s.whatsapp.net" },
				"5511999@s.whatsapp.net",
			).ok,
		).toBe(false);
	});

	test("número fixo normaliza dígitos", () => {
		expect(
			resolveRecipientJid(
				{ recipientType: "numero", targetNumber: "+55 (86) 99999-0000" },
				"",
			),
		).toEqual({
			ok: true,
			jid: "5586999990000@s.whatsapp.net",
			descricao: "numero:5586999990000",
		});
	});
});

describe("botões copiar/link (item 14)", () => {
	test("parse descarta inválidos e limita a 3", () => {
		const buttons = parseCtaButtons([
			{
				id: "1",
				kind: "copiar",
				label: "Copiar código PIX",
				value: "000201...",
			},
			{ id: "2", kind: "link", label: "Acessar", value: "https://exemplo.com" },
			{ id: "3", kind: "link", label: "Sem https", value: "exemplo.com" },
			{ id: "4", kind: "copiar", label: "", value: "x" },
			{ id: "5", kind: "copiar", label: "Outro", value: "y" },
			{ id: "6", kind: "copiar", label: "Extra", value: "z" },
		]);
		expect(buttons.map((b) => b.id)).toEqual(["1", "2", "5"]);
	});

	test("fallback: código fora do texto (mensagem separada), link inline", () => {
		const message = {
			bodyText: "Seu Pix está pronto",
			footerText: "Pague para liberar",
			buttons: parseCtaButtons([
				{ kind: "copiar", label: "Copiar código PIX", value: "CODIGO-PIX" },
				{ kind: "link", label: "Ver pedido", value: "https://exemplo.com/p" },
			]),
		};
		const text = buildCtaFallbackText(message);
		expect(text).toContain("Seu Pix está pronto");
		expect(text).toContain("Ver pedido: https://exemplo.com/p");
		expect(text).not.toContain("CODIGO-PIX");
		expect(ctaCopyCodes(message)).toEqual(["CODIGO-PIX"]);
	});
});

describe("figurinha, cartão de contato e link com prévia (item 16)", () => {
	test("validações", () => {
		expect(validateStickerUrl("https://exemplo.com/f.webp")).toBeNull();
		expect(validateStickerUrl("")).toContain("figurinha");
		expect(
			validateContactCard({ fullName: "Suporte", phone: "5586999990000" }),
		).toBeNull();
		expect(validateContactCard({ fullName: "", phone: "123" })).toContain(
			"nome",
		);
		expect(
			validateLinkPreview({ url: "https://exemplo.com", text: "" }),
		).toBeNull();
		expect(validateLinkPreview({ url: "exemplo", text: "" })).toContain("URL");
	});

	test("vCard com waid e escape", () => {
		const vcard = buildVCard({
			fullName: "Suporte; Loja",
			phone: "+55 86 99999-0000",
			organization: "Minha Loja",
		});
		expect(vcard).toContain("FN:Suporte\\; Loja");
		expect(vcard).toContain("TEL;TYPE=CELL;waid=5586999990000:+5586999990000");
		expect(vcard).toContain("ORG:Minha Loja");
	});

	test("texto do link com prévia ancora a URL", () => {
		expect(
			buildLinkPreviewText({ url: "https://exemplo.com", text: "Veja:" }),
		).toBe("Veja:\nhttps://exemplo.com");
		expect(buildLinkPreviewText({ url: "https://exemplo.com", text: "" })).toBe(
			"https://exemplo.com",
		);
	});
});

describe("simulador de fluxo (item 16)", () => {
	const nodes = [
		{ id: "trigger", type: "trigger", data: { label: "Gatilho" } },
		{
			id: "tag",
			type: "add-tag",
			data: { label: "Tag", tagName: "pagamento-pendente-{{pedido_id}}" },
		},
		{
			id: "delay",
			type: "delay",
			data: { label: "Aguardar", delaySeconds: 1800 },
		},
		{
			id: "cond",
			type: "tag-condition",
			data: {
				label: "Ainda pendente?",
				tagName: "pagamento-pendente-{{pedido_id}}",
			},
		},
		{
			id: "cta",
			type: "send-cta-buttons",
			data: {
				label: "Botão Pix",
				bodyText: "Oi {{nome}}, pague o Pix de {{valor_formatado}}",
				ctaButtons: [
					{
						id: "b1",
						kind: "copiar",
						label: "Copiar código PIX",
						value: "{{pix_copia_e_cola}}",
					},
				],
			},
		},
		{
			id: "email",
			type: "send-email",
			data: {
				label: "E-mail",
				emailTo: "",
				emailSubject: "Seu Pix, {{nome}}",
				emailBody: "{{pix_copia_e_cola}}",
			},
		},
		{ id: "fim", type: "end", data: { label: "Fim" } },
	];
	const edges = [
		{ source: "trigger", target: "tag" },
		{ source: "tag", target: "delay" },
		{ source: "delay", target: "cond" },
		{ source: "cond", target: "cta", sourceHandle: "true" },
		{ source: "cond", target: "fim", sourceHandle: "false" },
		{ source: "cta", target: "email" },
		{ source: "email", target: "fim" },
	];
	const variables = {
		nome: "Maria",
		pedido_id: "123",
		valor_formatado: "R$ 197,00",
		pix_copia_e_cola: "000201PIX",
		email: "maria@email.com",
	};

	test("caminho com tag pendente: botão degradado descrito + e-mail", () => {
		const result = simulateFlow({
			nodes,
			edges,
			variables: { ...variables },
			tags: ["pagamento-pendente-123"],
			phone: "5586999990000",
		});
		expect(result.completed).toBe(true);
		const details = result.steps.map((s) => s.detail).join("\n");
		expect(details).toContain("Oi Maria, pague o Pix de R$ 197,00");
		expect(details).toContain("Baileys");
		expect(details).toContain("E-mail para maria@email.com");
	});

	test("sem a tag (já pagou): vai direto ao fim, sem lembrete", () => {
		const result = simulateFlow({
			nodes,
			edges,
			variables: { ...variables },
			tags: [],
			phone: "5586999990000",
		});
		expect(result.steps.map((s) => s.nodeId)).toEqual([
			"trigger",
			"tag",
			"delay",
			"cond",
			"fim",
		]);
	});

	test("sem telefone: bloco de WhatsApp ignorado, e-mail segue", () => {
		const result = simulateFlow({
			nodes,
			edges,
			variables: { ...variables },
			tags: ["pagamento-pendente-123"],
			phone: "",
		});
		const cta = result.steps.find((s) => s.nodeId === "cta");
		expect(cta?.detail).toContain("IGNORADO");
		expect(result.steps.some((s) => s.nodeId === "email")).toBe(true);
	});

	test("grupo como destinatário aparece na simulação", () => {
		const result = simulateFlow({
			nodes: [
				{ id: "trigger", type: "trigger", data: {} },
				{
					id: "aviso",
					type: "send-text",
					data: {
						text: "Nova venda de {{valor_formatado}}",
						recipientType: "grupo",
						groupJid: "120207123456789012@g.us",
						groupName: "Vendas",
					},
				},
			],
			edges: [{ source: "trigger", target: "aviso" }],
			variables: { valor_formatado: "R$ 197,00" },
		});
		expect(result.steps[1]?.detail).toContain("grupo:Vendas");
		expect(result.steps[1]?.detail).toContain("Nova venda de R$ 197,00");
	});
});
