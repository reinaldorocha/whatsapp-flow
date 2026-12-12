import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Webhook da Meta para o Instagram: verificação (hub.challenge), assinatura
 * X-Hub-Signature-256, normalização dos eventos e correspondência de
 * palavra-chave. Lógica adaptada de `src/app/api/webhook/route.ts` do
 * UaiFlow, separada do transporte para testar com fixtures fiéis ao payload
 * da Meta.
 */

export type InstagramTriggerKind =
	| "instagram_comment"
	| "instagram_dm"
	| "instagram_story";

export type InstagramMatchType = "contains" | "exact" | "any";

/** Configuração do gatilho IG gravada em flow.trigger_config. */
export type InstagramTriggerConfig = {
	triggerKind: InstagramTriggerKind;
	/**
	 * Todos os gatilhos do fluxo (paridade UaiFlow: uma automação podia ter
	 * comentários + DM + story ao mesmo tempo). Ausente = só `triggerKind`
	 * (fluxos criados pelo editor atual). O editor mostra o primeiro; os
	 * demais continuam valendo no motor (ex.: fluxo importado do UaiFlow).
	 */
	triggerKinds?: InstagramTriggerKind[];
	keywords: string[];
	matchType: InstagramMatchType;
	/** Post específico (media id); null = qualquer post. (legado, 1 post) */
	postId: string | null;
	/** Posts/stories específicos (media ids); vazio = qualquer um. */
	postIds: string[];
	/**
	 * Gatilho por tag: só dispara se o contato tiver pelo menos uma destas
	 * tags (nomes). Vazio = sem filtro. No UaiFlow era "preparar"; aqui é
	 * filtro do gatilho, como o senderTagIds do WhatsApp.
	 */
	tagNames: string[];
};

export type InstagramEventType =
	| "comentario"
	| "dm"
	| "story"
	| "postback"
	| "reacao"
	| "outro";

export type ParsedInstagramEvent = {
	/** entry.id: id da conta conectada que recebeu o evento. */
	igUserId: string | null;
	eventType: InstagramEventType;
	/** Chave de idempotência (única por evento real da Meta). */
	dedupeKey: string;
	igsid: string | null;
	username: string | null;
	commentId: string | null;
	mediaId: string | null;
	/** ID da DM recebida (mid), para o bloco Enviar reação. */
	messageId: string | null;
	/** Texto do comentário/DM, ou payload do postback/quick-reply. */
	text: string;
	/** Payload de botão/quick-reply, quando houver. */
	payload: string | null;
	/** Eco da própria conta, leitura/entrega etc.: registrar e ignorar. */
	ignored: boolean;
	raw: Record<string, unknown>;
};

export function verifyInstagramChallenge(input: {
	mode: string | null | undefined;
	verifyToken: string | null | undefined;
	challenge: string | null | undefined;
	configuredToken: string | null | undefined;
}): string | null {
	if (!input.configuredToken) return null;
	if (
		input.mode === "subscribe" &&
		input.verifyToken === input.configuredToken &&
		input.challenge
	) {
		return input.challenge;
	}
	return null;
}

/**
 * Valida X-Hub-Signature-256. Sem app secret configurado RECUSA tudo
 * (fail-closed): sem assinatura, qualquer pessoa poderia forjar eventos
 * de comentário/DM e disparar automações. O secret é obrigatório para o
 * webhook funcionar (ver docs/INSTAGRAM.md); sem ele nenhuma conta
 * conecta por OAuth de qualquer forma.
 */
export function verifyInstagramSignature(input: {
	rawBody: string;
	signature: string | null | undefined;
	appSecret: string | null | undefined;
}): boolean {
	if (!input.appSecret) return false;
	if (!input.signature?.startsWith("sha256=")) return false;
	const expected = createHmac("sha256", input.appSecret)
		.update(input.rawBody)
		.digest("hex");
	const actual = input.signature.slice("sha256=".length);
	try {
		const actualBuffer = Buffer.from(actual, "hex");
		const expectedBuffer = Buffer.from(expected, "hex");
		return (
			actualBuffer.length === expectedBuffer.length &&
			timingSafeEqual(actualBuffer, expectedBuffer)
		);
	} catch {
		return false;
	}
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as JsonRecord)
		: null;
}

function readString(source: JsonRecord | null, key: string): string | null {
	const value = source?.[key];
	if (typeof value === "string" && value.trim()) return value;
	if (typeof value === "number") return String(value);
	return null;
}

export function parseInstagramWebhook(body: unknown): ParsedInstagramEvent[] {
	const root = asRecord(body);
	const entries = Array.isArray(root?.entry) ? root.entry : [];
	const events: ParsedInstagramEvent[] = [];

	for (const entryValue of entries) {
		const entry = asRecord(entryValue);
		if (!entry) continue;
		const igUserId = readString(entry, "id");
		const entryTime = entry.time;

		const changes = Array.isArray(entry.changes) ? entry.changes : [];
		for (const changeValue of changes) {
			const change = asRecord(changeValue);
			if (!change || change.field !== "comments") continue;
			const value = asRecord(change.value) ?? {};
			const commentId =
				readString(value, "id") ?? readString(value, "comment_id");
			const from = asRecord(value.from);
			const media = asRecord(value.media);
			const igsid = readString(from, "id");
			const text =
				readString(value, "text") ?? readString(value, "message") ?? "";
			if (!commentId || !igsid) continue;
			events.push({
				igUserId,
				eventType: "comentario",
				dedupeKey: `comentario:${commentId}`,
				igsid,
				username: readString(from, "username"),
				commentId,
				mediaId: readString(value, "media_id") ?? readString(media, "id"),
				messageId: null,
				text,
				payload: null,
				ignored: igsid === igUserId || !text,
				raw: { entry, change },
			});
		}

		const messaging = Array.isArray(entry.messaging) ? entry.messaging : [];
		for (const eventValue of messaging) {
			const event = asRecord(eventValue);
			if (!event) continue;
			const sender = asRecord(event.sender);
			const igsid = readString(sender, "id");
			if (!igsid) continue;
			const message = asRecord(event.message);
			const postback = asRecord(event.postback);
			const reaction = asRecord(event.reaction);
			const timestamp =
				typeof event.timestamp === "number" ? event.timestamp : entryTime;
			const username = readString(sender, "username");
			const base = {
				igUserId,
				igsid,
				username,
				commentId: null,
				mediaId: null,
				messageId: null,
				raw: { entry, event },
			};

			if (reaction) {
				const mid = readString(reaction, "mid") ?? "sem-mid";
				events.push({
					...base,
					eventType: "reacao",
					dedupeKey: `reacao:${igUserId}:${igsid}:${mid}:${timestamp ?? ""}`,
					text:
						readString(reaction, "emoji") ??
						readString(reaction, "reaction") ??
						"",
					payload: null,
					messageId: readString(reaction, "mid"),
					ignored: false,
				});
				continue;
			}

			const quickReply = asRecord(message?.quick_reply);
			const payload =
				readString(quickReply, "payload") ?? readString(postback, "payload");
			const text =
				readString(message, "text") ??
				readString(postback, "title") ??
				payload ??
				"";
			const replyTo = asRecord(message?.reply_to);
			const story = asRecord(replyTo?.story);
			const isStory = Boolean(story);
			const mid = readString(message, "mid");
			const ignored = Boolean(
				igsid === igUserId ||
					message?.is_echo ||
					event.message_edit ||
					event.read ||
					event.delivery,
			);
			events.push({
				...base,
				eventType: postback ? "postback" : isStory ? "story" : "dm",
				dedupeKey: mid
					? `dm:${mid}`
					: `${postback ? "postback" : "dm"}:${igUserId}:${igsid}:${timestamp ?? ""}:${payload ?? text}`,
				mediaId: readString(story, "id"),
				messageId: mid,
				text,
				payload,
				ignored,
			});
		}
	}
	return events;
}

/** Minúsculas, sem acento, espaços aparados (como no UaiFlow). */
export function normalizeInstagramText(value: string): string {
	return value.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}

export function matchesInstagramTrigger(
	config: InstagramTriggerConfig,
	event: Pick<ParsedInstagramEvent, "eventType" | "text" | "mediaId">,
): boolean {
	const kinds = config.triggerKinds?.length
		? config.triggerKinds
		: [config.triggerKind];
	const expectedTypes: string[] = kinds.map((kind) =>
		kind === "instagram_comment"
			? "comentario"
			: kind === "instagram_story"
				? "story"
				: "dm",
	);
	// Postback/quick-reply contam como DM para o gatilho de DM.
	const eventMatches =
		expectedTypes.includes(event.eventType) ||
		(expectedTypes.includes("dm") && event.eventType === "postback");
	if (!eventMatches) return false;
	const postIds = config.postIds?.length
		? config.postIds
		: config.postId
			? [config.postId]
			: [];
	if (postIds.length && (!event.mediaId || !postIds.includes(event.mediaId))) {
		return false;
	}
	if (config.matchType === "any") return true;
	const keywords = config.keywords.map(normalizeInstagramText).filter(Boolean);
	if (!keywords.length) return false;
	const text = normalizeInstagramText(event.text);
	if (config.matchType === "exact") {
		return keywords.some((keyword) => text === keyword);
	}
	return keywords.some((keyword) => text.includes(keyword));
}

const OPT_OUT_WORDS = new Set([
	"parar",
	"cancelar",
	"cancelar inscricao",
	"stop",
	"unsubscribe",
	"sair",
]);
const OPT_IN_WORDS = new Set([
	"comecar",
	"inscrever",
	"inscrever-se",
	"start",
	"subscribe",
	"voltar",
]);

export function instagramOptOutOrIn(text: string): "opt_out" | "opt_in" | null {
	const normalized = normalizeInstagramText(text);
	if (OPT_OUT_WORDS.has(normalized)) return "opt_out";
	if (OPT_IN_WORDS.has(normalized)) return "opt_in";
	return null;
}

/** Lê o trigger_config de um fluxo IG, com padrões seguros. */
export function parseInstagramTriggerConfig(
	value: unknown,
): InstagramTriggerConfig | null {
	const config = asRecord(value);
	if (!config) return null;
	const kind = config.triggerKind;
	if (
		kind !== "instagram_comment" &&
		kind !== "instagram_dm" &&
		kind !== "instagram_story"
	) {
		return null;
	}
	const keywords = Array.isArray(config.keywords)
		? config.keywords.map((item) => String(item).trim()).filter(Boolean)
		: [];
	const matchType =
		config.matchType === "exact" || config.matchType === "any"
			? config.matchType
			: "contains";
	const postId =
		typeof config.postId === "string" && config.postId.trim()
			? config.postId.trim()
			: null;
	const postIds = [
		...new Set(
			(Array.isArray(config.postIds) ? config.postIds : [])
				.map((item) => String(item).trim())
				.filter(Boolean),
		),
	];
	if (postId && !postIds.includes(postId)) postIds.push(postId);
	const tagNames = [
		...new Set(
			(Array.isArray(config.tagNames) ? config.tagNames : [])
				.map((item) => String(item).trim())
				.filter(Boolean),
		),
	];
	const triggerKinds = [
		...new Set(
			(Array.isArray(config.triggerKinds) ? config.triggerKinds : [])
				.map((item) => String(item))
				.filter(
					(item): item is InstagramTriggerKind =>
						item === "instagram_comment" ||
						item === "instagram_dm" ||
						item === "instagram_story",
				),
		),
	];
	if (!triggerKinds.includes(kind)) triggerKinds.unshift(kind);
	return {
		triggerKind: kind,
		triggerKinds,
		keywords,
		matchType,
		postId,
		postIds,
		tagNames,
	};
}
