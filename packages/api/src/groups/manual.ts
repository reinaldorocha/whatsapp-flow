import type { OutgoingMessage } from "@whatsapp-flow/whatsapp";
import { randomIntervalMs } from "../campaigns/protections";

/**
 * Núcleo puro da frente B (conversa do grupo + disparo manual):
 * validação/montagem da mensagem manual para grupo (texto, imagem,
 * vídeo, áudio, documento, figurinha, link com prévia, menções),
 * extração do participante remetente de mensagem de grupo recebida,
 * elegibilidade dos grupos do disparo e o laço de disparo com
 * intervalo aleatório entre grupos. Sem banco nem rede: testável com
 * Baileys mockado (o envio real entra por dependência injetável).
 */

export type GroupManualMessageType =
	| "text"
	| "image"
	| "video"
	| "audio"
	| "document"
	| "sticker"
	| "link-preview";

export type GroupMentionMode = "nenhuma" | "todos" | "selecionados";

export type GroupManualMessageInput = {
	type: GroupManualMessageType;
	/** Texto (tipo text/link) ou legenda (imagem/vídeo/documento). */
	text?: string | null;
	mediaUrl?: string | null;
	fileName?: string | null;
	mimetype?: string | null;
	linkUrl?: string | null;
	linkTitle?: string | null;
	linkDescription?: string | null;
	mentionMode?: GroupMentionMode;
	mentionJids?: string[] | null;
};

export const GROUP_MESSAGE_TYPE_LABELS: Record<GroupManualMessageType, string> =
	{
		text: "Texto",
		image: "Imagem",
		video: "Vídeo",
		audio: "Áudio",
		document: "Documento",
		sticker: "Figurinha",
		"link-preview": "Link com prévia",
	};

function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:";
	} catch {
		return false;
	}
}

/** Erro de validação em pt-BR, ou null quando a mensagem pode sair. */
export function validateGroupManualMessage(
	input: GroupManualMessageInput,
): string | null {
	const text = input.text?.trim() ?? "";
	if (text.length > 4000) {
		return "A mensagem passa de 4000 caracteres.";
	}
	switch (input.type) {
		case "text":
			if (!text) return "Escreva uma mensagem antes de enviar.";
			break;
		case "image":
		case "video":
		case "audio":
		case "document":
		case "sticker": {
			const url = input.mediaUrl?.trim() ?? "";
			if (!url) {
				return `Envie o arquivo ou informe a URL de ${GROUP_MESSAGE_TYPE_LABELS[input.type].toLowerCase()}.`;
			}
			if (!isHttpUrl(url)) return "A URL da mídia precisa ser http(s) válida.";
			break;
		}
		case "link-preview": {
			const url = input.linkUrl?.trim() ?? "";
			if (!url || !isHttpUrl(url)) {
				return "Informe uma URL http(s) válida para o link com prévia.";
			}
			break;
		}
	}
	if (
		input.mentionMode === "selecionados" &&
		!(input.mentionJids ?? []).some((jid) => jid.trim())
	) {
		return "Selecione ao menos um participante para mencionar, ou mude o modo de menção.";
	}
	return null;
}

export function validateBroadcastInterval(
	intervalMinSeconds: number,
	intervalMaxSeconds: number,
): string | null {
	if (
		!Number.isInteger(intervalMinSeconds) ||
		!Number.isInteger(intervalMaxSeconds)
	) {
		return "O intervalo entre grupos precisa ser em segundos inteiros.";
	}
	if (intervalMinSeconds < 2) {
		return "Intervalo mínimo de 2 segundos entre grupos (disparar tudo no mesmo segundo aumenta o risco de banimento).";
	}
	if (intervalMaxSeconds < intervalMinSeconds) {
		return "O intervalo máximo precisa ser maior ou igual ao mínimo.";
	}
	if (intervalMaxSeconds > 300) {
		return "Intervalo máximo de 300 segundos entre grupos.";
	}
	return null;
}

/**
 * Menções efetivas num grupo: "todos" vira mentionAll do Baileys;
 * "selecionados" é intersectado com os participantes conhecidos do
 * grupo (quando a lista é conhecida) para não mencionar quem não está
 * nele — num disparo para vários grupos, cada grupo menciona só quem
 * participa dele.
 */
export function resolveMentions(
	input: GroupManualMessageInput,
	participantJids?: string[] | null,
): { mentions: string[]; mentionAll: boolean } {
	if (input.mentionMode === "todos") {
		return { mentions: [], mentionAll: true };
	}
	if (input.mentionMode !== "selecionados") {
		return { mentions: [], mentionAll: false };
	}
	const wanted = [
		...new Set((input.mentionJids ?? []).map((j) => j.trim()).filter(Boolean)),
	];
	if (!participantJids || participantJids.length === 0) {
		return { mentions: wanted, mentionAll: false };
	}
	const inGroup = new Set(participantJids);
	return {
		mentions: wanted.filter((jid) => inGroup.has(jid)),
		mentionAll: false,
	};
}

/**
 * O WhatsApp só destaca/notifica a menção quando o texto traz o token
 * @<número> (ou @all para todos); o contextInfo sozinho não basta na
 * tela. Acrescenta os tokens que ainda não estão no texto/legenda.
 */
export function appendMentionTokens(
	text: string,
	mentions: string[],
	mentionAll: boolean,
): string {
	const tokens: string[] = [];
	if (mentionAll && !/@all\b/i.test(text)) tokens.push("@all");
	for (const jid of mentions) {
		const number = jid.split("@")[0]?.replace(/\D/g, "") ?? "";
		if (number && !text.includes(`@${number}`)) tokens.push(`@${number}`);
	}
	if (tokens.length === 0) return text;
	const joined = tokens.join(" ");
	return text.trim() ? `${text.trimEnd()}\n${joined}` : joined;
}

function fileNameFromUrl(url: string): string {
	try {
		const name = new URL(url).pathname.split("/").filter(Boolean).pop();
		return name ? decodeURIComponent(name) : "documento";
	} catch {
		return "documento";
	}
}

/** Monta a OutgoingMessage do Baileys (com menções) para um grupo. */
export function buildGroupOutgoingMessage(
	input: GroupManualMessageInput,
	participantJids?: string[] | null,
): OutgoingMessage {
	const { mentions, mentionAll } = resolveMentions(input, participantJids);
	const mentionFields = {
		...(mentions.length ? { mentions } : {}),
		...(mentionAll ? { mentionAll: true } : {}),
	};
	const text = input.text?.trim() ?? "";
	switch (input.type) {
		case "text":
			return {
				type: "text",
				text: appendMentionTokens(text, mentions, mentionAll),
				...mentionFields,
			};
		case "image":
		case "video": {
			const caption = appendMentionTokens(text, mentions, mentionAll);
			return {
				type: input.type,
				url: input.mediaUrl?.trim() ?? "",
				...(caption ? { caption } : {}),
				...mentionFields,
			};
		}
		case "audio":
			return {
				type: "audio",
				url: input.mediaUrl?.trim() ?? "",
				...mentionFields,
			};
		case "document": {
			const caption = appendMentionTokens(text, mentions, mentionAll);
			const url = input.mediaUrl?.trim() ?? "";
			return {
				type: "document",
				url,
				fileName: input.fileName?.trim() || fileNameFromUrl(url),
				...(input.mimetype?.trim() ? { mimetype: input.mimetype.trim() } : {}),
				...(caption ? { caption } : {}),
				...mentionFields,
			};
		}
		case "sticker":
			return {
				type: "sticker",
				url: input.mediaUrl?.trim() ?? "",
				...mentionFields,
			};
		case "link-preview": {
			const url = input.linkUrl?.trim() ?? "";
			let body = text || url;
			if (!body.includes(url)) body = `${body}\n${url}`;
			return {
				type: "link-preview",
				text: appendMentionTokens(body, mentions, mentionAll),
				url,
				...(input.linkTitle?.trim() ? { title: input.linkTitle.trim() } : {}),
				...(input.linkDescription?.trim()
					? { description: input.linkDescription.trim() }
					: {}),
				...mentionFields,
			};
		}
	}
}

/** Texto gravado no histórico (última mensagem da conversa). */
export function groupMessageHistoryText(
	input: GroupManualMessageInput,
): string {
	const text = input.text?.trim() ?? "";
	switch (input.type) {
		case "text":
			return text;
		case "link-preview":
			return text || input.linkUrl?.trim() || "[Link]";
		case "image":
			return text || "[Imagem]";
		case "video":
			return text || "[Vídeo]";
		case "audio":
			return "[Áudio]";
		case "document":
			return (
				text || `[Documento${input.fileName ? `: ${input.fileName}` : ""}]`
			);
		case "sticker":
			return "[Figurinha]";
	}
}

export type GroupSenderInfo = {
	jid: string | null;
	name: string | null;
	phone: string | null;
};

type IncomingGroupEventLike = {
	sender?: {
		jid?: string;
		number?: string;
		name?: string;
	} | null;
	message?: {
		messageKey?: { participant?: string | null } | null;
		raw?: unknown;
	} | null;
};

/**
 * Participante que escreveu no grupo, a partir do evento de mensagem
 * recebida (sender já resolvido pelo Baileys, com fallback para
 * messageKey.participant e pushName do payload bruto). Telefone só
 * quando o JID é de número (@s.whatsapp.net) ou o sender traz number;
 * JID @lid não inventa telefone.
 */
export function extractGroupSender(
	event: IncomingGroupEventLike,
): GroupSenderInfo {
	const raw =
		event.message?.raw && typeof event.message.raw === "object"
			? (event.message.raw as Record<string, unknown>)
			: null;
	const jid =
		event.sender?.jid ?? event.message?.messageKey?.participant ?? null;
	const name =
		event.sender?.name ??
		(typeof raw?.pushName === "string" ? raw.pushName : null);
	let phone = event.sender?.number?.replace(/\D/g, "") || null;
	if (!phone && jid?.endsWith("@s.whatsapp.net")) {
		phone = jid.split("@")[0]?.replace(/\D/g, "") || null;
	}
	return { jid: jid || null, name: name?.trim() || null, phone };
}

export type BroadcastTargetGroup = {
	id: string;
	deviceId: string;
	jid: string;
	subject: string;
	provider: string;
	deviceStatus: string;
	isMember: boolean;
};

export type BroadcastTargetResolution = {
	/** Grupos que entram no disparo (deduplicados por device+JID). */
	targets: BroadcastTargetGroup[];
	/** Grupos que não podem receber, com o motivo em pt-BR. */
	rejected: { group: BroadcastTargetGroup; reason: string }[];
	/** Avisos que não impedem (ex.: device desconectado agora). */
	warnings: { group: BroadcastTargetGroup; warning: string }[];
};

/**
 * Elegibilidade do disparo: grupo só existe no WhatsApp QR (Baileys).
 * Device Meta oficial/Instagram e grupo do qual o número saiu viram
 * erro no relatório; device desconectado entra como pendente com
 * aviso (o envio tenta e o erro, se houver, cai no relatório).
 */
export function resolveBroadcastTargets(
	groups: BroadcastTargetGroup[],
): BroadcastTargetResolution {
	const seen = new Set<string>();
	const targets: BroadcastTargetGroup[] = [];
	const rejected: BroadcastTargetResolution["rejected"] = [];
	const warnings: BroadcastTargetResolution["warnings"] = [];
	for (const group of groups) {
		const key = `${group.deviceId}:${group.jid}`;
		if (seen.has(key)) continue;
		seen.add(key);
		if (group.provider === "meta_cloud") {
			rejected.push({
				group,
				reason:
					"Grupo não existe na Meta oficial (WhatsApp Business Platform não tem grupos). Use um dispositivo WhatsApp QR (Baileys).",
			});
			continue;
		}
		if (group.provider !== "baileys") {
			rejected.push({
				group,
				reason: "Grupos só funcionam em dispositivo WhatsApp QR (Baileys).",
			});
			continue;
		}
		if (!group.isMember) {
			rejected.push({
				group,
				reason: "O número não é mais membro deste grupo.",
			});
			continue;
		}
		targets.push(group);
		if (group.deviceStatus !== "connected") {
			warnings.push({
				group,
				warning:
					"Dispositivo desconectado no momento: o envio pode falhar se ele não reconectar.",
			});
		}
	}
	return { targets, rejected, warnings };
}

export type BroadcastDispatchResult<T> = {
	target: T;
	ok: boolean;
	error: string | null;
};

/**
 * Laço do disparo: um grupo por vez, intervalo aleatório em
 * [min, max] segundos ENTRE grupos (nunca antes do primeiro), erro
 * num grupo não para os demais. Sleep/random injetáveis p/ teste.
 */
export async function runGroupBroadcastDispatch<T>(input: {
	targets: T[];
	intervalMinSeconds: number;
	intervalMaxSeconds: number;
	sendOne: (target: T) => Promise<void>;
	onResult?: (result: BroadcastDispatchResult<T>) => Promise<void> | void;
	sleep?: (ms: number) => Promise<void>;
	random?: () => number;
}): Promise<BroadcastDispatchResult<T>[]> {
	const sleep =
		input.sleep ??
		((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	const results: BroadcastDispatchResult<T>[] = [];
	for (const [index, target] of input.targets.entries()) {
		if (index > 0) {
			await sleep(
				randomIntervalMs(
					input.intervalMinSeconds,
					input.intervalMaxSeconds,
					input.random,
				),
			);
		}
		let result: BroadcastDispatchResult<T>;
		try {
			await input.sendOne(target);
			result = { target, ok: true, error: null };
		} catch (error) {
			result = {
				target,
				ok: false,
				error:
					error instanceof Error && error.message
						? error.message
						: "Falha ao enviar para este grupo.",
			};
		}
		results.push(result);
		await input.onResult?.(result);
	}
	return results;
}

/** Motivo pt-BR quando não dá para responder manualmente no grupo. */
export function groupReplyBlockReason(input: {
	provider: string;
	deviceStatus: string;
	isMember: boolean;
}): string | null {
	if (input.provider === "meta_cloud") {
		return "Grupo não existe na Meta oficial (WhatsApp Business Platform não tem grupos). Use um dispositivo WhatsApp QR (Baileys).";
	}
	if (input.provider !== "baileys") {
		return "Grupos só funcionam em dispositivo WhatsApp QR (Baileys).";
	}
	if (!input.isMember) {
		return "O número não é mais membro deste grupo, então não dá para responder.";
	}
	if (input.deviceStatus !== "connected") {
		return "O dispositivo está desconectado. Reconecte o WhatsApp por QR e tente de novo.";
	}
	return null;
}
