import { createHmac, timingSafeEqual } from "node:crypto";
import { isValidEmail, normalizePhone } from "../contacts/phone";

/**
 * Proteções obrigatórias das campanhas (item 18) — lógica pura e testável:
 * intervalo aleatório, teto diário crescente, opt-out por palavra-chave,
 * token de descadastro assinado, cabeçalho List-Unsubscribe e avisos de risco.
 */

export type CampaignChannel = "whatsapp" | "email";

/** Padrões conservadores por canal (a tela permite ajustar dentro dos limites). */
export const CAMPAIGN_DEFAULTS = {
	whatsapp: {
		intervalMinSeconds: 30,
		intervalMaxSeconds: 90,
		dailyLimit: 50,
		dailyLimitGrowth: 10,
	},
	email: {
		intervalMinSeconds: 5,
		intervalMaxSeconds: 20,
		dailyLimit: 200,
		dailyLimitGrowth: 50,
	},
} as const;

/** Limites duros: nem a tela nem a API aceitam ritmo mais agressivo que isto. */
export const CAMPAIGN_LIMITS = {
	whatsapp: { intervalMinSeconds: 10, dailyLimitMax: 1000 },
	email: { intervalMinSeconds: 1, dailyLimitMax: 10000 },
	intervalMaxSeconds: 3600,
	dailyLimitGrowthMax: 1000,
} as const;

export function validateCampaignPacing(input: {
	channel: CampaignChannel;
	intervalMinSeconds: number;
	intervalMaxSeconds: number;
	dailyLimit: number;
	dailyLimitGrowth: number;
}): string | null {
	const limits = CAMPAIGN_LIMITS[input.channel];
	if (
		!Number.isInteger(input.intervalMinSeconds) ||
		input.intervalMinSeconds < limits.intervalMinSeconds
	) {
		return `Intervalo mínimo entre mensagens deve ser de pelo menos ${limits.intervalMinSeconds} segundos neste canal (proteção contra banimento/bloqueio)`;
	}
	if (
		!Number.isInteger(input.intervalMaxSeconds) ||
		input.intervalMaxSeconds < input.intervalMinSeconds ||
		input.intervalMaxSeconds > CAMPAIGN_LIMITS.intervalMaxSeconds
	) {
		return "Intervalo máximo deve ser maior ou igual ao mínimo (até 3600 segundos)";
	}
	if (
		!Number.isInteger(input.dailyLimit) ||
		input.dailyLimit < 1 ||
		input.dailyLimit > limits.dailyLimitMax
	) {
		return `Teto diário deve ficar entre 1 e ${limits.dailyLimitMax} neste canal`;
	}
	if (
		!Number.isInteger(input.dailyLimitGrowth) ||
		input.dailyLimitGrowth < 0 ||
		input.dailyLimitGrowth > CAMPAIGN_LIMITS.dailyLimitGrowthMax
	) {
		return "Crescimento diário do teto deve ficar entre 0 e 1000";
	}
	return null;
}

/** Intervalo aleatório (ms) entre duas mensagens, dentro de [min, max]. */
export function randomIntervalMs(
	intervalMinSeconds: number,
	intervalMaxSeconds: number,
	random: () => number = Math.random,
): number {
	const min = Math.max(0, intervalMinSeconds);
	const max = Math.max(min, intervalMaxSeconds);
	const roll = Math.min(0.999999, Math.max(0, random()));
	return Math.round((min + roll * (max - min)) * 1000);
}

/**
 * Teto efetivo no dia `dayIndex` da campanha (0 = primeiro dia):
 * cresce `growth` por dia, para aquecer o número/domínio aos poucos.
 */
export function dailyLimitForDay(
	baseLimit: number,
	growthPerDay: number,
	dayIndex: number,
): number {
	return baseLimit + Math.max(0, growthPerDay) * Math.max(0, dayIndex);
}

/**
 * Dia de calendário em America/Fortaleza (fuso do usuário; UTC-3 o ano
 * todo, sem horário de verão). Antes era o fuso do servidor — no Docker
 * (UTC) o teto diário renovava às 21h de Fortaleza e a contagem do dia
 * misturava dois dias locais.
 */
function partesFortaleza(instante: Date): {
	ano: number;
	mes: number;
	dia: number;
} {
	const partes = new Intl.DateTimeFormat("en-CA", {
		timeZone: "America/Fortaleza",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(instante);
	const valor = (tipo: string) =>
		Number(partes.find((parte) => parte.type === tipo)?.value ?? "0");
	return { ano: valor("year"), mes: valor("month"), dia: valor("day") };
}

/** Dias corridos (calendário de Fortaleza) entre o início e `now`. */
export function campaignDayIndex(startedAt: Date, now: Date): number {
	const inicio = partesFortaleza(startedAt);
	const hoje = partesFortaleza(now);
	const diff =
		Date.UTC(hoje.ano, hoje.mes - 1, hoje.dia) -
		Date.UTC(inicio.ano, inicio.mes - 1, inicio.dia);
	return Math.max(0, Math.round(diff / 86_400_000));
}

/** Início do dia de Fortaleza que contém `now` (00:00 local = 03:00 UTC). */
export function startOfDay(now: Date): Date {
	const { ano, mes, dia } = partesFortaleza(now);
	return new Date(Date.UTC(ano, mes - 1, dia, 3));
}

/** Início do próximo dia em Fortaleza — quando o teto diário renova. */
export function nextDayStart(now: Date): Date {
	return new Date(startOfDay(now).getTime() + 86_400_000 + 5_000);
}

const OPT_OUT_WORDS = new Set([
	"parar",
	"pare",
	"sair",
	"cancelar",
	"descadastrar",
	"remover",
	"stop",
	"unsubscribe",
	"nao quero",
	"não quero",
	"nao quero receber",
	"não quero receber",
	"parar de receber",
]);

const OPT_IN_WORDS = new Set([
	"comecar",
	"começar",
	"voltar",
	"quero receber",
	"start",
]);

function normalizeKeywordText(text: string): string {
	return text
		.trim()
		.toLowerCase()
		.replace(/[.!?,;:]+$/g, "")
		.replace(/\s+/g, " ");
}

/**
 * Palavra-chave de opt-out/opt-in no WhatsApp. Só casa a mensagem inteira
 * (ex.: "PARAR"), para não derrubar conversa normal que cite a palavra.
 */
export function campaignOptOutOrIn(text: string): "opt_out" | "opt_in" | null {
	const normalized = normalizeKeywordText(text);
	if (OPT_OUT_WORDS.has(normalized)) return "opt_out";
	if (OPT_IN_WORDS.has(normalized)) return "opt_in";
	return null;
}

export function normalizeDestination(
	channel: CampaignChannel,
	value: string | null | undefined,
): string | null {
	if (!value) return null;
	if (channel === "email") {
		const email = value.trim().toLowerCase();
		return isValidEmail(email) ? email : null;
	}
	return normalizePhone(value);
}

/** Substitui {{nome}}, {{telefone}}, {{email}} etc. no texto da campanha. */
export function renderCampaignTemplate(
	template: string,
	variables: Record<string, string | null | undefined>,
): string {
	return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, key: string) => {
		const value = variables[key];
		return value == null ? "" : String(value);
	});
}

// ── Descadastro de e-mail (link assinado + List-Unsubscribe) ─────────

export type UnsubscribePayload = {
	tenantId: string;
	email: string;
	campaignId?: string;
};

function base64UrlEncode(value: string): string {
	return Buffer.from(value, "utf8").toString("base64url");
}

function sign(payloadPart: string, secret: string): string {
	return createHmac("sha256", secret).update(payloadPart).digest("base64url");
}

/**
 * Token de descadastro assinado (HMAC). Sem expiração: link de
 * descadastro precisa continuar funcionando meses depois.
 */
export function createUnsubscribeToken(
	payload: UnsubscribePayload,
	secret: string,
): string {
	const payloadPart = base64UrlEncode(
		JSON.stringify({
			t: payload.tenantId,
			e: payload.email.trim().toLowerCase(),
			c: payload.campaignId ?? null,
		}),
	);
	return `${payloadPart}.${sign(payloadPart, secret)}`;
}

export function verifyUnsubscribeToken(
	token: string,
	secret: string,
): UnsubscribePayload | null {
	const [payloadPart, signature] = token.split(".");
	if (!payloadPart || !signature) return null;
	const expected = sign(payloadPart, secret);
	const a = Buffer.from(signature);
	const b = Buffer.from(expected);
	if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
	try {
		const parsed = JSON.parse(
			Buffer.from(payloadPart, "base64url").toString("utf8"),
		) as { t?: unknown; e?: unknown; c?: unknown };
		if (typeof parsed.t !== "string" || typeof parsed.e !== "string") {
			return null;
		}
		if (!isValidEmail(parsed.e)) return null;
		return {
			tenantId: parsed.t,
			email: parsed.e,
			campaignId: typeof parsed.c === "string" ? parsed.c : undefined,
		};
	} catch {
		return null;
	}
}

export function unsubscribeUrl(baseUrl: string, token: string): string {
	return `${baseUrl.replace(/\/$/, "")}/api/campanhas/descadastrar?token=${encodeURIComponent(token)}`;
}

/**
 * Cabeçalhos de descadastro exigidos pelos provedores (Gmail/Yahoo):
 * List-Unsubscribe com a URL e one-click (RFC 8058).
 */
export function listUnsubscribeHeaders(url: string): Record<string, string> {
	return {
		"List-Unsubscribe": `<${url}>`,
		"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
	};
}

/** Rodapé de descadastro acrescentado a todo e-mail de campanha. */
export function appendUnsubscribeFooter(
	body: string,
	url: string,
): { text: string; html: string } {
	const text = `${body}\n\n---\nVocê recebeu este e-mail porque já teve contato com a gente. Para não receber mais campanhas, descadastre-se: ${url}`;
	const escapedBody = body
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll("\n", "<br />");
	const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8" /></head><body style="font-family:Arial,sans-serif;color:#111827;line-height:1.5"><div>${escapedBody}</div><hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0 12px" /><p style="font-size:12px;color:#6b7280">Você recebeu este e-mail porque já teve contato com a gente. <a href="${url}">Descadastrar-se das campanhas</a>.</p></body></html>`;
	return { text, html };
}

/** Avisos de risco exibidos na tela (e devolvidos pela API na prévia). */
export function campaignRiskWarnings(input: {
	channel: CampaignChannel;
	onlyPriorRelationship: boolean;
	allowTransactionalSmtp?: boolean;
	hasCampaignEmailProvider?: boolean;
	providerIsBaileys?: boolean;
	/** Campanha para grupos do WhatsApp (só Baileys/QR). */
	audienceGrupos?: boolean;
}): string[] {
	const warnings: string[] = [];
	if (input.channel === "whatsapp") {
		warnings.push(
			"Envio em massa pelo WhatsApp pode banir o número, principalmente no canal não oficial (QR/Baileys). Comece com teto diário baixo, use intervalo aleatório e só envie para quem já tem relação com você.",
		);
		if (input.providerIsBaileys) {
			warnings.push(
				"Este dispositivo usa a conexão não oficial (QR). O risco de banimento é maior que na API oficial da Meta; considere um número separado só para campanhas.",
			);
		}
		if (input.audienceGrupos) {
			warnings.push(
				"Campanha em grupos: o número pode ser banido, principalmente na conexão não oficial (QR/Baileys). Envie só para grupos em que você é administrador ou membro legítimo e onde a mensagem é bem-vinda.",
			);
			warnings.push(
				"Grupos só funcionam na conexão por QR (Baileys); a API oficial da Meta não envia para grupos. O ritmo usa intervalo aleatório entre grupos e teto de grupos por dia.",
			);
		} else {
			warnings.push(
				"Quem responder PARAR sai automaticamente das próximas campanhas (opt-out). Inclua essa instrução no texto.",
			);
		}
	} else {
		warnings.push(
			"Campanhas de e-mail devem sair de um subdomínio separado (ex.: envios.seudominio.com) com SPF/DKIM/DMARC, para não queimar a reputação dos e-mails transacionais (recuperação de Pix, convites).",
		);
		if (!input.hasCampaignEmailProvider && input.allowTransactionalSmtp) {
			warnings.push(
				"ATENÇÃO: sem provedor de campanhas configurado, esta campanha usará o SMTP transacional de recuperação. Reclamações de spam podem bloquear também os e-mails de recuperação.",
			);
		}
		if (!input.hasCampaignEmailProvider && !input.allowTransactionalSmtp) {
			warnings.push(
				"Nenhum provedor de e-mail de campanhas configurado: configure um subdomínio separado antes de enviar (ou autorize explicitamente o SMTP transacional, ciente do risco).",
			);
		}
	}
	if (!input.onlyPriorRelationship && !input.audienceGrupos) {
		warnings.push(
			"ATENÇÃO: você desligou o filtro de relação prévia. Enviar para quem nunca conversou/comprou aumenta muito denúncias, bloqueios e risco de banimento/spam.",
		);
	}
	return warnings;
}

/** Instrução de opt-out acrescentada ao WhatsApp se o texto já não tiver. */
export function appendWhatsAppOptOutHint(body: string): string {
	if (/\bparar\b/i.test(body)) return body;
	return `${body}\n\nResponda PARAR para não receber mais mensagens.`;
}
