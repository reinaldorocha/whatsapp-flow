/**
 * Blocos de WhatsApp vindos do ZapRei (frente ZAPREI/GETFY, itens 14–16):
 * botões "copiar código" / "abrir link" (send-cta-buttons), figurinha
 * (send-sticker), cartão de contato (send-contact-card), link com prévia
 * (send-link-preview), destinatário grupo/número fixo nos blocos de envio
 * e o simulador de fluxo (testar com dados fictícios, sem enviar nada).
 *
 * A lógica fica separada do executor (funções puras, sem banco/rede) para
 * ser testada com mocks. O executor injeta o envio real
 * (sendDeviceMessage) e o render de variáveis.
 *
 * Capacidade real dos provedores (evidência no código):
 * - Baileys: `AnyMessageContent` da lib não tem mensagem interativa de
 *   botões (só respostas buttonReply/listReply); as capabilities do
 *   pacote marcam interactiveMessages: "text_fallback" nos dois
 *   provedores. Figurinha, cartão de contato e texto com linkPreview
 *   existem no Baileys.
 * - Meta Cloud API: botão de link nativo existe (interactive cta_url, um
 *   botão); botão "copiar código" NÃO existe em mensagem de sessão (só
 *   como botão COPY_CODE de template aprovado e em pagamentos). Figurinha
 *   (type sticker), contato (type contacts) e prévia (preview_url) existem.
 * Por isso o bloco de botões degrada com honestidade: no Meta, o botão de
 * link sai nativo e o código de copiar vai como mensagem de texto separada
 * (fácil de copiar com toque longo); no Baileys, tudo vira texto, com o
 * código também em mensagem separada. O resultado do bloco registra o
 * modo usado (nativo/degradado) para auditoria.
 */

export type RecipientType = "contato" | "grupo" | "numero" | "grupo_do_gatilho";

export type RecipientConfig = {
	recipientType?: string;
	/** JID do grupo escolhido (ex.: 120207...@g.us). */
	groupJid?: string;
	groupName?: string;
	/** Número fixo (aviso interno), só dígitos ou formatado. */
	targetNumber?: string;
};

export type RecipientResolution =
	| { ok: true; jid: string; descricao: string }
	| { ok: false; error: string };

/**
 * Resolve o destinatário de um bloco de envio.
 * - "contato" (padrão): conversa atual do fluxo (replyJid). Sem WhatsApp
 *   (ex.: carrinho abandonado só com e-mail) retorna erro tratável pelo
 *   executor, que ignora o bloco e segue o fluxo.
 * - "grupo": JID de grupo escolhido na tela (seleção de grupo conectado).
 * - "numero": número fixo (aviso para o dono/equipe).
 */
export function resolveRecipientJid(
	config: RecipientConfig,
	replyJid: string,
	variables?: Record<string, string>,
): RecipientResolution {
	const type = (config.recipientType ?? "contato") as RecipientType;
	if (type === "grupo_do_gatilho") {
		// Grupo que disparou o fluxo (gatilho de grupo/participante):
		// o JID vem nas variáveis da execução, não na configuração.
		const jid = (variables?._grupo_jid ?? "").trim();
		if (!/^\d+(-\d+)?@g\.us$/.test(jid)) {
			return {
				ok: false,
				error:
					"Bloco com destinatário grupo do gatilho, mas esta execução não veio de um grupo (use o gatilho de mensagem/participante de grupo)",
			};
		}
		return {
			ok: true,
			jid,
			descricao: `grupo:${variables?._grupo_nome?.trim() || jid}`,
		};
	}
	if (type === "grupo") {
		const jid = (config.groupJid ?? "").trim();
		if (!/^\d+(-\d+)?@g\.us$/.test(jid)) {
			return {
				ok: false,
				error:
					"Bloco com destinatário grupo sem grupo válido selecionado (escolha um grupo conectado no painel do bloco)",
			};
		}
		return {
			ok: true,
			jid,
			descricao: `grupo:${config.groupName?.trim() || jid}`,
		};
	}
	if (type === "numero") {
		const digits = (config.targetNumber ?? "").replace(/\D/g, "");
		if (digits.length < 10 || digits.length > 15) {
			return {
				ok: false,
				error: "Bloco com destinatário número fixo sem número válido",
			};
		}
		return {
			ok: true,
			jid: `${digits}@s.whatsapp.net`,
			descricao: `numero:${digits}`,
		};
	}
	if (!replyJid) {
		return {
			ok: false,
			error:
				"Sem telefone do cliente nesta execução; bloco de WhatsApp ignorado (o fluxo segue para e-mail/outros blocos)",
		};
	}
	return { ok: true, jid: replyJid, descricao: "contato" };
}

// ── Botões copiar código / abrir link ──────────────────────────────

export type CtaButtonKind = "copiar" | "link";

export type CtaButton = {
	id: string;
	kind: CtaButtonKind;
	label: string;
	/** Código a copiar (kind copiar) ou URL (kind link), já renderizados. */
	value: string;
};

export type CtaMessage = {
	bodyText: string;
	footerText?: string;
	buttons: CtaButton[];
};

/** Lê e valida os botões configurados (valores já renderizados). */
export function parseCtaButtons(raw: unknown): CtaButton[] {
	if (!Array.isArray(raw)) return [];
	const buttons: CtaButton[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const record = item as Record<string, unknown>;
		const kind: CtaButtonKind = record.kind === "link" ? "link" : "copiar";
		const label = String(record.label ?? "").trim();
		const value = String(record.value ?? "").trim();
		if (!label || !value) continue;
		if (kind === "link" && !/^https?:\/\//i.test(value)) continue;
		buttons.push({
			id: String(record.id ?? `cta_${buttons.length + 1}`),
			kind,
			label: label.slice(0, 40),
			value,
		});
		if (buttons.length >= 3) break;
	}
	return buttons;
}

/**
 * Texto de degradação (Baileys e parte não suportada no Meta): corpo,
 * linhas de link e rodapé. O código de copiar NÃO entra aqui — ele vai
 * como mensagem separada, sozinho, para copiar com toque longo sem
 * precisar selecionar no meio do texto.
 */
export function buildCtaFallbackText(message: CtaMessage): string {
	const lines = [message.bodyText.trim()];
	for (const button of message.buttons) {
		if (button.kind === "link") {
			lines.push(`${button.label}: ${button.value}`);
		} else {
			lines.push(
				`${button.label}: toque e segure o código da próxima mensagem para copiar.`,
			);
		}
	}
	if (message.footerText?.trim()) lines.push(message.footerText.trim());
	return lines.filter(Boolean).join("\n\n");
}

/** Códigos que precisam sair como mensagem de texto separada. */
export function ctaCopyCodes(message: CtaMessage): string[] {
	return message.buttons
		.filter((button) => button.kind === "copiar")
		.map((button) => button.value);
}

/** Primeiro botão de link (o Meta cta_url aceita um botão por mensagem). */
export function ctaFirstLinkButton(message: CtaMessage): CtaButton | undefined {
	return message.buttons.find((button) => button.kind === "link");
}

// ── Figurinha / cartão de contato / link com prévia ────────────────

export function validateStickerUrl(url: string): string | null {
	const value = url.trim();
	if (!/^https?:\/\//i.test(value)) {
		return "O bloco Enviar figurinha precisa da URL da figurinha (arquivo .webp)";
	}
	return null;
}

export type ContactCard = {
	fullName: string;
	phone: string;
	organization?: string;
	email?: string;
};

/** Monta o vCard 3.0 do cartão de contato (Baileys e Meta aceitam). */
export function buildVCard(card: ContactCard): string {
	const digits = card.phone.replace(/\D/g, "");
	const lines = [
		"BEGIN:VCARD",
		"VERSION:3.0",
		`FN:${escapeVCard(card.fullName.trim())}`,
		`TEL;TYPE=CELL;waid=${digits}:+${digits}`,
	];
	if (card.organization?.trim()) {
		lines.push(`ORG:${escapeVCard(card.organization.trim())}`);
	}
	if (card.email?.trim()) {
		lines.push(`EMAIL:${escapeVCard(card.email.trim())}`);
	}
	lines.push("END:VCARD");
	return lines.join("\n");
}

function escapeVCard(value: string): string {
	return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,");
}

export function validateContactCard(card: ContactCard): string | null {
	if (!card.fullName.trim()) {
		return "O bloco Cartão de contato precisa do nome do contato";
	}
	const digits = card.phone.replace(/\D/g, "");
	if (digits.length < 10 || digits.length > 15) {
		return "O bloco Cartão de contato precisa de um telefone válido (com DDI e DDD)";
	}
	return null;
}

export type LinkPreview = {
	url: string;
	text: string;
	title?: string;
	description?: string;
};

export function validateLinkPreview(link: LinkPreview): string | null {
	if (!/^https?:\/\//i.test(link.url.trim())) {
		return "O bloco Link com prévia precisa de uma URL válida (https://...)";
	}
	return null;
}

/** Texto enviado junto da prévia: texto opcional + URL (a prévia ancora nela). */
export function buildLinkPreviewText(link: LinkPreview): string {
	const text = link.text.trim();
	return text ? `${text}\n${link.url.trim()}` : link.url.trim();
}

// ── Simulador de fluxo ─────────────────────────────────────────────

export type SimNode = {
	id: string;
	type: string;
	data: Record<string, unknown>;
};

export type SimEdge = {
	source: string;
	target: string;
	sourceHandle?: string | null;
};

export type SimStep = {
	nodeId: string;
	type: string;
	label: string;
	/** O que aconteceria neste bloco, em pt-BR, já com variáveis aplicadas. */
	detail: string;
};

export type SimInput = {
	nodes: SimNode[];
	edges: SimEdge[];
	/** Variáveis fictícias (ex.: nome, produto, pix_copia_e_cola). */
	variables: Record<string, string>;
	/** Tags fictícias do contato (para condição por tag). */
	tags?: string[];
	/** Resposta fictícia do cliente (aguardar resposta / botões). */
	reply?: string;
	/** Telefone fictício; vazio simula execução só por e-mail. */
	phone?: string;
};

export type SimResult = {
	steps: SimStep[];
	/** true se o caminho chegou a um fim (ou acabou sem saída). */
	completed: boolean;
	warnings: string[];
};

const SIM_MAX_STEPS = 100;

function renderSimTemplate(
	text: string,
	variables: Record<string, string>,
): string {
	return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, name: string) => {
		const value = variables[name];
		return value === undefined || value === "" ? `{{${name}}}` : value;
	});
}

function nodeLabel(node: SimNode): string {
	const label = node.data.label;
	return typeof label === "string" && label.trim() ? label : node.type;
}

function simConditionBranch(
	node: SimNode,
	variables: Record<string, string>,
	reply: string,
): "true" | "false" {
	const field = String(node.data.field ?? "");
	const operator = String(node.data.operator ?? "contains");
	const expected = renderSimTemplate(String(node.data.value ?? ""), variables);
	let actual = "";
	if (field === "message.text") actual = reply;
	else if (field.startsWith("variables."))
		actual = variables[field.slice("variables.".length)] ?? "";
	else actual = variables[field] ?? "";
	const a = actual.toLowerCase();
	const e = expected.toLowerCase();
	const ok =
		operator === "not-empty"
			? actual.trim() !== ""
			: operator === "empty"
				? actual.trim() === ""
				: operator === "equals"
					? a === e
					: operator === "starts-with"
						? a.startsWith(e)
						: operator === "regex"
							? safeRegexTest(expected, actual)
							: a.includes(e);
	return ok ? "true" : "false";
}

function safeRegexTest(pattern: string, value: string): boolean {
	try {
		return new RegExp(pattern, "i").test(value);
	} catch {
		return false;
	}
}

/**
 * Simula o caminho do fluxo com dados fictícios, SEM enviar nada e sem
 * tocar no banco: percorre os blocos a partir do gatilho, aplica as
 * variáveis nos textos e descreve o que cada bloco faria (inclusive
 * degradação de botão e blocos ignorados sem telefone). Condição por tag
 * usa as tags fictícias; botões/lista/enquete seguem pela opção que
 * combina com a resposta fictícia (ou a primeira, com aviso).
 */
export function simulateFlow(input: SimInput): SimResult {
	const { nodes, edges, variables } = input;
	const tags = new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()));
	const reply = input.reply ?? "";
	const phone = (input.phone ?? "").replace(/\D/g, "");
	const warnings: string[] = [];
	const steps: SimStep[] = [];
	const byId = new Map(nodes.map((node) => [node.id, node]));
	const outgoing = new Map<string, SimEdge[]>();
	for (const edge of edges) {
		const list = outgoing.get(edge.source) ?? [];
		list.push(edge);
		outgoing.set(edge.source, list);
	}

	const trigger =
		nodes.find((node) => node.type === "trigger") ??
		nodes.find((node) => node.type.startsWith("trigger-"));
	if (!trigger) {
		return {
			steps,
			completed: false,
			warnings: ["O fluxo não tem bloco de gatilho para simular."],
		};
	}

	const render = (value: unknown) =>
		renderSimTemplate(String(value ?? ""), variables);
	const recipientDetail = (node: SimNode): string => {
		const resolution = resolveRecipientJid(
			node.data as RecipientConfig,
			phone ? `${phone}@s.whatsapp.net` : "",
			// Na simulação o grupo do gatilho é fictício, só p/ descrever.
			{
				_grupo_jid: "120207000000000000@g.us",
				_grupo_nome: "grupo do gatilho (simulação)",
			},
		);
		return resolution.ok
			? resolution.descricao === "contato"
				? "para o cliente"
				: `para ${resolution.descricao}`
			: `IGNORADO: ${resolution.error}`;
	};

	let current: SimNode | undefined = trigger;
	const visited = new Set<string>();
	while (current && steps.length < SIM_MAX_STEPS) {
		const node: SimNode = current;
		if (visited.has(node.id)) {
			warnings.push(
				`Possível ciclo: o bloco "${nodeLabel(node)}" seria executado de novo; simulação interrompida.`,
			);
			break;
		}
		visited.add(node.id);
		const data = node.data;
		let detail = "";
		let handle: string | undefined;

		switch (node.type) {
			case "trigger":
				detail = "Início do fluxo (gatilho).";
				break;
			case "send-text":
				detail = `WhatsApp ${recipientDetail(node)}: "${render(data.text)}"`;
				break;
			case "send-cta-buttons": {
				const buttons = parseCtaButtons(
					(Array.isArray(data.ctaButtons) ? data.ctaButtons : []).map(
						(button) => {
							const record = button as Record<string, unknown>;
							return {
								...record,
								label: render(record.label),
								value: render(record.value),
							};
						},
					),
				);
				const message: CtaMessage = {
					bodyText: render(data.bodyText),
					footerText: render(data.footerText),
					buttons,
				};
				detail =
					buttons.length === 0
						? "Botões copiar/link sem botão válido configurado (erro na execução real)."
						: `WhatsApp ${recipientDetail(node)}: "${message.bodyText}" com botão(ões) ${buttons
								.map((b) => `[${b.label} · ${b.kind}]`)
								.join(
									" ",
								)}. No Meta oficial o botão de link é nativo e o código de copiar vai em mensagem separada; no Baileys (QR) tudo vira texto, com o código em mensagem separada.`;
				break;
			}
			case "send-sticker":
				detail = `Figurinha ${recipientDetail(node)}: ${render(data.mediaUrl) || "(sem URL)"}`;
				break;
			case "send-contact-card":
				detail = `Cartão de contato ${recipientDetail(node)}: ${render(data.contactName)} · ${render(data.contactPhone)}`;
				break;
			case "send-link-preview":
				detail = `Link com prévia ${recipientDetail(node)}: ${buildLinkPreviewText({ url: render(data.linkUrl), text: render(data.text) })}`;
				break;
			case "send-image":
			case "send-video":
			case "send-audio":
			case "send-document":
				detail = `Mídia (${node.type.replace("send-", "")}) para o cliente: ${render(data.mediaUrl) || "(sem URL)"}${data.caption ? ` — legenda: "${render(data.caption)}"` : ""}`;
				break;
			case "send-email":
				detail = `E-mail para ${render(data.emailTo) || variables.email || "{{email}}"} — assunto: "${render(data.emailSubject)}"`;
				break;
			case "add-tag":
				detail = `Adiciona a tag "${render(data.tagName)}" ao contato.`;
				break;
			case "remove-tag":
				detail = `Remove a tag "${render(data.tagName)}" do contato.`;
				break;
			case "tag-condition": {
				const tagName = render(data.tagName);
				handle = tags.has(tagName.trim().toLowerCase()) ? "true" : "false";
				detail = `O contato ${handle === "true" ? "TEM" : "NÃO tem"} a tag "${tagName}" (tags fictícias da simulação) → saída "${handle === "true" ? "sim" : "não"}".`;
				break;
			}
			case "condition": {
				handle = simConditionBranch(node, variables, reply);
				detail = `Condição ${String(data.field ?? "")} ${String(data.operator ?? "contains")} "${render(data.value)}" → saída "${handle === "true" ? "sim" : "não"}".`;
				break;
			}
			case "delay": {
				const seconds = Number(
					data.delaySeconds ??
						(data.delayUnit === "minutes"
							? Number(data.delayValue ?? 0) * 60
							: data.delayUnit === "hours"
								? Number(data.delayValue ?? 0) * 3600
								: Number(data.delayValue ?? 0)),
				);
				detail = `Aguarda ${Number.isFinite(seconds) ? seconds : 0}s (na simulação não espera de verdade).`;
				break;
			}
			case "wait-for-reply":
				detail = reply
					? `Aguarda a resposta do cliente; usando a resposta fictícia "${reply}".`
					: "Aguarda a resposta do cliente (sem resposta fictícia informada; segue pelo caminho padrão).";
				if (typeof data.variableName === "string" && data.variableName) {
					variables[data.variableName] = reply;
				}
				break;
			case "set-variable": {
				const name = String(data.variableName ?? "");
				const value = render(data.variableValue);
				if (name) variables[name] = value;
				detail = `Define {{${name}}} = "${value}".`;
				break;
			}
			case "send-button":
			case "send-list":
			case "send-quick-reply":
			case "send-poll": {
				const options = simInteractiveOptions(node);
				const chosen =
					options.find(
						(option) =>
							option.text.toLowerCase() === reply.trim().toLowerCase() ||
							option.id === reply.trim(),
					) ?? options[0];
				if (chosen) {
					handle = `option:${chosen.id}`;
					detail = `Mensagem interativa "${render(data.bodyText ?? data.question)}" — segue pela opção "${chosen.text}"${reply ? "" : " (primeira opção; informe uma resposta fictícia para testar outra)"}.`;
				} else {
					detail = "Mensagem interativa sem opções configuradas.";
				}
				break;
			}
			case "forward":
				detail = `Encaminha para o número ${render(data.targetNumber)}.`;
				break;
			case "webhook-call":
				detail = `Chama o webhook ${String(data.webhookMethod ?? "POST")} ${render(data.webhookUrl)} (não chamado na simulação).`;
				break;
			case "random":
				detail = "Aleatório: na simulação segue pela primeira saída.";
				break;
			case "end":
				detail = "Fim do fluxo.";
				break;
			default:
				detail = `Bloco ${node.type} (sem descrição específica na simulação).`;
				break;
		}

		steps.push({
			nodeId: node.id,
			type: node.type,
			label: nodeLabel(node),
			detail,
		});
		if (node.type === "end") {
			return { steps, completed: true, warnings };
		}

		const outs = outgoing.get(node.id) ?? [];
		let nextEdge: SimEdge | undefined;
		if (handle) {
			nextEdge =
				outs.find((edge) => edge.sourceHandle === handle) ??
				outs.find((edge) => !edge.sourceHandle);
			if (!nextEdge) {
				warnings.push(
					`A saída "${handle}" do bloco "${nodeLabel(node)}" não está conectada; simulação encerrada aqui.`,
				);
				return { steps, completed: false, warnings };
			}
		} else {
			nextEdge = outs[0];
			if (outs.length > 1) {
				warnings.push(
					`O bloco "${nodeLabel(node)}" tem ${outs.length} saídas; na execução real todas podem seguir — a simulação mostra a primeira.`,
				);
			}
		}
		current = nextEdge ? byId.get(nextEdge.target) : undefined;
	}

	if (steps.length >= SIM_MAX_STEPS) {
		warnings.push(
			`Simulação interrompida no limite de ${SIM_MAX_STEPS} blocos.`,
		);
	}
	return { steps, completed: true, warnings };
}

function simInteractiveOptions(node: SimNode): { id: string; text: string }[] {
	const data = node.data;
	if (node.type === "send-list") {
		const sections = Array.isArray(data.sections) ? data.sections : [];
		return sections.flatMap((section) => {
			const rows = (section as { rows?: unknown }).rows;
			return (Array.isArray(rows) ? rows : []).map((row) => {
				const record = row as Record<string, unknown>;
				return {
					id: String(record.id ?? ""),
					text: String(record.title ?? ""),
				};
			});
		});
	}
	const raw = node.type === "send-poll" ? data.options : data.buttons;
	return (Array.isArray(raw) ? raw : []).map((option) => {
		const record = option as Record<string, unknown>;
		return { id: String(record.id ?? ""), text: String(record.text ?? "") };
	});
}
