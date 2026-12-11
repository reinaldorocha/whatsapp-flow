/**
 * Núcleo puro dos grupos do WhatsApp (frente D): gatilho de mensagem em
 * grupo, eventos de participante, boas-vindas e moderação básica.
 * Sem banco/rede — o dispatcher/serviço injetam envio e persistência,
 * o que permite testar com mocks (nenhum número real).
 */

export type GroupTriggerKind =
	| "group_message"
	| "group_member_joined"
	| "group_member_left";

export type GroupSenderFilter = "qualquer" | "admins" | "numeros";

export type GroupTriggerConfig = {
	triggerKind: GroupTriggerKind;
	keywords: string[];
	matchType: "contains" | "exact" | "any";
	/** JID do grupo específico; null = qualquer grupo do dispositivo. */
	groupJid: string | null;
	groupName: string | null;
	senderFilter: GroupSenderFilter;
	senderNumbers: string[];
};

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function normalizeKeywords(value: unknown): string[] {
	const raw = Array.isArray(value)
		? value
		: typeof value === "string"
			? value.split(/[\n,]/)
			: [];
	const seen = new Set<string>();
	return raw
		.map((item) => String(item).trim())
		.filter((item) => {
			const key = item.toLowerCase();
			if (!key || seen.has(key)) return false;
			seen.add(key);
			return true;
		});
}

export function normalizePhoneDigits(value: unknown): string {
	return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

function normalizeNumbers(value: unknown): string[] {
	const raw = Array.isArray(value)
		? value
		: typeof value === "string"
			? value.split(/[\n,;]/)
			: [];
	return [
		...new Set(
			raw.map((item) => normalizePhoneDigits(String(item))).filter(Boolean),
		),
	];
}

const GROUP_JID_PATTERN = /^\d+(-\d+)?@g\.us$/;

/** Lê o trigger_config de um fluxo de grupo; null se não for de grupo. */
export function parseGroupTriggerConfig(
	value: unknown,
): GroupTriggerConfig | null {
	const config = asRecord(value);
	const kind = config.triggerKind;
	if (
		kind !== "group_message" &&
		kind !== "group_member_joined" &&
		kind !== "group_member_left"
	) {
		return null;
	}
	const groupJid =
		typeof config.groupJid === "string" &&
		GROUP_JID_PATTERN.test(config.groupJid.trim())
			? config.groupJid.trim()
			: null;
	return {
		triggerKind: kind,
		keywords: normalizeKeywords(config.keywords ?? config.keyword),
		matchType:
			config.matchType === "exact" || config.matchType === "any"
				? config.matchType
				: "contains",
		groupJid,
		groupName:
			typeof config.groupName === "string" && config.groupName.trim()
				? config.groupName.trim()
				: null,
		senderFilter:
			config.senderFilter === "admins" || config.senderFilter === "numeros"
				? config.senderFilter
				: "qualquer",
		senderNumbers: normalizeNumbers(config.senderNumbers),
	};
}

export type GroupMessageContext = {
	groupJid: string;
	text: string;
	senderNumber?: string | null;
	senderIsAdmin?: boolean;
};

/** Palavra-chave contém/exata/qualquer (sem diferenciar maiúsculas). */
export function matchesGroupKeyword(
	text: string,
	keywords: string[],
	matchType: GroupTriggerConfig["matchType"],
): boolean {
	if (matchType === "any") return true;
	const normalized = text.trim().toLowerCase();
	if (!normalized || keywords.length === 0) return false;
	return keywords.some((keyword) => {
		const key = keyword.trim().toLowerCase();
		return matchType === "exact"
			? normalized === key
			: normalized.includes(key);
	});
}

export function matchesGroupMessageTrigger(
	config: GroupTriggerConfig,
	context: GroupMessageContext,
): boolean {
	if (config.triggerKind !== "group_message") return false;
	if (config.groupJid && config.groupJid !== context.groupJid) return false;
	if (!matchesGroupKeyword(context.text, config.keywords, config.matchType)) {
		return false;
	}
	if (config.senderFilter === "admins") return context.senderIsAdmin === true;
	if (config.senderFilter === "numeros") {
		const sender = normalizePhoneDigits(context.senderNumber ?? "");
		return sender.length > 0 && config.senderNumbers.includes(sender);
	}
	return true;
}

/** Entrada (add) / saída (remove) de participante casa com o gatilho? */
export function matchesGroupParticipantTrigger(
	config: GroupTriggerConfig,
	action: string,
	groupJid: string,
): boolean {
	if (config.groupJid && config.groupJid !== groupJid) return false;
	if (config.triggerKind === "group_member_joined") return action === "add";
	if (config.triggerKind === "group_member_left") return action === "remove";
	return false;
}

/**
 * Anti-loop: mensagem do próprio número (a automação responde no grupo e
 * a resposta não pode redisparar o gatilho nem cair na moderação).
 * O Baileys já descarta `fromMe` no connection-manager; aqui é a segunda
 * trava, comparando número/JID/LID do remetente com os do dispositivo.
 */
export function isOwnGroupMessage(input: {
	fromMe?: boolean;
	senderJid?: string | null;
	senderNumber?: string | null;
	senderLid?: string | null;
	ownJid?: string | null;
	ownNumber?: string | null;
	ownLid?: string | null;
}): boolean {
	if (input.fromMe) return true;
	const base = (jid?: string | null) =>
		jid
			? `${jid.split("@")[0]?.split(":")[0]}@${jid.split("@")[1] ?? ""}`
			: null;
	const senderJid = base(input.senderJid);
	if (senderJid && senderJid === base(input.ownJid)) return true;
	const senderLid = base(input.senderLid);
	if (senderLid && senderLid === base(input.ownLid)) return true;
	const senderNumber = normalizePhoneDigits(input.senderNumber ?? "");
	const ownNumber = normalizePhoneDigits(input.ownNumber ?? "");
	return senderNumber.length > 0 && senderNumber === ownNumber;
}

/** Variáveis do grupo/participante disponíveis no fluxo ({{...}}). */
export function groupFlowVariables(input: {
	groupJid: string;
	groupName?: string | null;
	participantName?: string | null;
	participantNumber?: string | null;
	participantJid?: string | null;
	messageText?: string | null;
	evento: "mensagem" | "entrada" | "saida";
}): Record<string, string> {
	const nome = input.participantName?.trim() ?? "";
	const telefone = normalizePhoneDigits(input.participantNumber ?? "");
	return {
		grupo_nome: input.groupName?.trim() || input.groupJid,
		grupo_jid: input.groupJid,
		participante_nome: nome,
		participante_telefone: telefone,
		participante_jid: input.participantJid ?? "",
		mensagem: input.messageText ?? "",
		evento_grupo: input.evento,
		// Aliases consistentes com o restante do CRM ({{nome}}/{{telefone}}).
		nome,
		telefone,
		// Grupo do gatilho p/ o destinatário "grupo_do_gatilho" dos blocos.
		_grupo_jid: input.groupJid,
		_grupo_nome: input.groupName?.trim() || input.groupJid,
	};
}

/** Render simples {{variavel}} p/ boas-vindas/aviso de moderação. */
export function renderGroupTemplate(
	text: string,
	variables: Record<string, string>,
): string {
	return text.replace(/\{\{([\w.]+)\}\}/g, (whole, key: string) =>
		key in variables ? (variables[key] ?? "") : whole,
	);
}

// ── Moderação básica ────────────────────────────────────────────────

export type ModerationHit = {
	reason: "link" | "palavra_proibida";
	/** Domínio do link ou palavra que casou (nunca a mensagem inteira). */
	matched: string;
};

const LINK_PATTERN =
	/(?:https?:\/\/|www\.)[^\s]+|(?:[a-z0-9-]+\.)+(?:com|com\.br|net|org|io|me|ly|gg|xyz|top|site|online|link|app|br)(?:\/[^\s]*)?/i;

/** Detecta link na mensagem; retorna o domínio (sem caminho/query). */
export function detectLink(text: string): string | null {
	const match = text.match(LINK_PATTERN);
	if (!match) return null;
	const raw = match[0].replace(/^https?:\/\//i, "").replace(/^www\./i, "");
	return raw.split(/[/?#]/)[0]?.toLowerCase() || null;
}

function stripAccents(value: string): string {
	return value.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Palavra proibida casando como palavra (sem acento/caixa), não substring. */
export function detectForbiddenWord(
	text: string,
	forbiddenWords: string[],
): string | null {
	const normalizedText = ` ${stripAccents(text.toLowerCase())} `;
	for (const word of forbiddenWords) {
		const key = stripAccents(word.trim().toLowerCase());
		if (!key) continue;
		const pattern = new RegExp(
			`(?<![a-z0-9])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`,
		);
		if (pattern.test(normalizedText)) return word.trim();
	}
	return null;
}

export function detectModerationHit(
	text: string,
	rules: { blockLinks: boolean; forbiddenWords: string[] },
): ModerationHit | null {
	if (!text.trim()) return null;
	if (rules.blockLinks) {
		const domain = detectLink(text);
		if (domain) return { reason: "link", matched: domain };
	}
	const word = detectForbiddenWord(text, rules.forbiddenWords);
	if (word) return { reason: "palavra_proibida", matched: word };
	return null;
}

export const DEFAULT_WARN_MESSAGE =
	"{{participante_nome}}, sua mensagem foi removida por violar as regras do grupo {{grupo_nome}}. Evite links e palavras proibidas.";
