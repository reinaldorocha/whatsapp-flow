import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
	instagramOptOutOrIn,
	matchesInstagramTrigger,
	parseInstagramTriggerConfig,
	parseInstagramWebhook,
	verifyInstagramChallenge,
	verifyInstagramSignature,
} from "./webhook";

/**
 * Fixtures fiéis ao payload da Meta (Instagram Login), no formato que o
 * webhook do UaiFlow processava: entry[].changes (comments) e
 * entry[].messaging (DM/postback/reação).
 */
const payloadComentario = {
	object: "instagram",
	entry: [
		{
			id: "17841400008460056",
			time: 1735689600,
			changes: [
				{
					field: "comments",
					value: {
						id: "17900000000000001",
						text: "Eu quero o link!",
						from: { id: "1234567890", username: "maria.silva" },
						media: { id: "18000000000000001", media_product_type: "REELS" },
					},
				},
			],
		},
	],
};

const payloadDm = {
	object: "instagram",
	entry: [
		{
			id: "17841400008460056",
			time: 1735689600,
			messaging: [
				{
					sender: { id: "1234567890" },
					recipient: { id: "17841400008460056" },
					timestamp: 1735689600000,
					message: { mid: "mid.abc123", text: "Quero o ebook" },
				},
			],
		},
	],
};

describe("verificação do webhook", () => {
	test("hub.challenge com token certo", () => {
		expect(
			verifyInstagramChallenge({
				mode: "subscribe",
				verifyToken: "segredo",
				challenge: "12345",
				configuredToken: "segredo",
			}),
		).toBe("12345");
	});
	test("token errado ou não configurado recusa", () => {
		expect(
			verifyInstagramChallenge({
				mode: "subscribe",
				verifyToken: "errado",
				challenge: "12345",
				configuredToken: "segredo",
			}),
		).toBeNull();
		expect(
			verifyInstagramChallenge({
				mode: "subscribe",
				verifyToken: "segredo",
				challenge: "12345",
				configuredToken: undefined,
			}),
		).toBeNull();
	});
});

describe("assinatura X-Hub-Signature-256", () => {
	const rawBody = JSON.stringify(payloadComentario);
	const secret = "app-secret-de-teste";
	const signature = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;

	test("assinatura válida passa", () => {
		expect(
			verifyInstagramSignature({ rawBody, signature, appSecret: secret }),
		).toBe(true);
	});
	test("assinatura inválida ou ausente é recusada com secret", () => {
		expect(
			verifyInstagramSignature({
				rawBody,
				signature: `sha256=${"0".repeat(64)}`,
				appSecret: secret,
			}),
		).toBe(false);
		expect(
			verifyInstagramSignature({ rawBody, signature: null, appSecret: secret }),
		).toBe(false);
	});
	test("sem secret configurado recusa tudo (fail-closed)", () => {
		expect(
			verifyInstagramSignature({
				rawBody,
				signature: null,
				appSecret: undefined,
			}),
		).toBe(false);
		expect(
			verifyInstagramSignature({ rawBody, signature, appSecret: "" }),
		).toBe(false);
	});
});

describe("parse dos eventos", () => {
	test("comentário com palavra-chave", () => {
		const [event] = parseInstagramWebhook(payloadComentario);
		expect(event?.eventType).toBe("comentario");
		expect(event?.igUserId).toBe("17841400008460056");
		expect(event?.igsid).toBe("1234567890");
		expect(event?.username).toBe("maria.silva");
		expect(event?.commentId).toBe("17900000000000001");
		expect(event?.mediaId).toBe("18000000000000001");
		expect(event?.dedupeKey).toBe("comentario:17900000000000001");
		expect(event?.ignored).toBe(false);
	});
	test("DM recebida", () => {
		const [event] = parseInstagramWebhook(payloadDm);
		expect(event?.eventType).toBe("dm");
		expect(event?.text).toBe("Quero o ebook");
		expect(event?.dedupeKey).toBe("dm:mid.abc123");
		expect(event?.messageId).toBe("mid.abc123");
	});
	test("resposta a story e postback", () => {
		const events = parseInstagramWebhook({
			entry: [
				{
					id: "999",
					messaging: [
						{
							sender: { id: "111" },
							timestamp: 1,
							message: {
								mid: "mid.story",
								text: "quero",
								reply_to: { story: { id: "story-1" } },
							},
						},
						{
							sender: { id: "111" },
							timestamp: 2,
							postback: { payload: "Quero receber", title: "Quero receber" },
						},
					],
				},
			],
		});
		expect(events[0]?.eventType).toBe("story");
		expect(events[0]?.mediaId).toBe("story-1");
		expect(events[1]?.eventType).toBe("postback");
		expect(events[1]?.payload).toBe("Quero receber");
	});
	test("eco da própria conta é ignorado", () => {
		const [event] = parseInstagramWebhook({
			entry: [
				{
					id: "999",
					messaging: [
						{
							sender: { id: "999" },
							timestamp: 1,
							message: { mid: "mid.eco", text: "oi", is_echo: true },
						},
					],
				},
			],
		});
		expect(event?.ignored).toBe(true);
	});
});

describe("correspondência de palavra-chave", () => {
	const config = {
		triggerKind: "instagram_comment" as const,
		keywords: ["eu quero"],
		matchType: "contains" as const,
		postId: null,
		postIds: [] as string[],
		tagNames: [] as string[],
	};
	test("contém, sem diferenciar maiúsculas/acentos", () => {
		expect(
			matchesInstagramTrigger(config, {
				eventType: "comentario",
				text: "EU QUERO o link!!",
				mediaId: "1",
			}),
		).toBe(true);
	});
	test("sem match não dispara", () => {
		expect(
			matchesInstagramTrigger(config, {
				eventType: "comentario",
				text: "muito bom o vídeo",
				mediaId: "1",
			}),
		).toBe(false);
	});
	test("post específico filtra", () => {
		expect(
			matchesInstagramTrigger(
				{ ...config, postId: "post-1" },
				{ eventType: "comentario", text: "eu quero", mediaId: "post-2" },
			),
		).toBe(false);
		expect(
			matchesInstagramTrigger(
				{ ...config, postId: "post-1" },
				{ eventType: "comentario", text: "eu quero", mediaId: "post-1" },
			),
		).toBe(true);
	});
	test("exata e qualquer texto", () => {
		expect(
			matchesInstagramTrigger(
				{ ...config, matchType: "exact", keywords: ["quero"] },
				{ eventType: "comentario", text: "quero!", mediaId: null },
			),
		).toBe(false);
		expect(
			matchesInstagramTrigger(
				{ ...config, matchType: "any", keywords: [] },
				{ eventType: "comentario", text: "qualquer coisa", mediaId: null },
			),
		).toBe(true);
	});
	test("vários posts/stories específicos filtram", () => {
		const specific = { ...config, postIds: ["post-1", "story-9"] };
		expect(
			matchesInstagramTrigger(specific, {
				eventType: "comentario",
				text: "eu quero",
				mediaId: "story-9",
			}),
		).toBe(true);
		expect(
			matchesInstagramTrigger(specific, {
				eventType: "comentario",
				text: "eu quero",
				mediaId: "post-2",
			}),
		).toBe(false);
		expect(
			matchesInstagramTrigger(specific, {
				eventType: "comentario",
				text: "eu quero",
				mediaId: null,
			}),
		).toBe(false);
	});
	test("gatilho de DM aceita postback, não comentário", () => {
		const dm = { ...config, triggerKind: "instagram_dm" as const };
		expect(
			matchesInstagramTrigger(dm, {
				eventType: "postback",
				text: "eu quero",
				mediaId: null,
			}),
		).toBe(true);
		expect(
			matchesInstagramTrigger(dm, {
				eventType: "comentario",
				text: "eu quero",
				mediaId: null,
			}),
		).toBe(false);
	});
});

describe("opt-out/opt-in e trigger_config", () => {
	test("palavras de parar/voltar", () => {
		expect(instagramOptOutOrIn("Parar")).toBe("opt_out");
		expect(instagramOptOutOrIn("cancelar inscrição")).toBe("opt_out");
		expect(instagramOptOutOrIn("começar")).toBe("opt_in");
		expect(instagramOptOutOrIn("eu quero")).toBeNull();
	});
	test("parse do trigger_config com padrões", () => {
		expect(
			parseInstagramTriggerConfig({
				triggerKind: "instagram_dm",
				keywords: [" ebook ", ""],
				matchType: "exact",
				postId: "  ",
			}),
		).toEqual({
			triggerKind: "instagram_dm",
			triggerKinds: ["instagram_dm"],
			keywords: ["ebook"],
			matchType: "exact",
			postId: null,
			postIds: [],
			tagNames: [],
		});
		expect(parseInstagramTriggerConfig({ triggerKind: "keyword" })).toBeNull();
		expect(
			parseInstagramTriggerConfig({
				triggerKind: "instagram_story",
				keywords: ["quero"],
				postId: "story-1",
				postIds: ["story-2", "story-1", " "],
				tagNames: [" quente ", "vip", "quente"],
			}),
		).toEqual({
			triggerKind: "instagram_story",
			triggerKinds: ["instagram_story"],
			keywords: ["quero"],
			matchType: "contains",
			postId: "story-1",
			postIds: ["story-2", "story-1"],
			tagNames: ["quente", "vip"],
		});
	});
});
