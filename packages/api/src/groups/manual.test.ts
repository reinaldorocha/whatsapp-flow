import { describe, expect, test } from "bun:test";
import {
	appendMentionTokens,
	buildGroupOutgoingMessage,
	extractGroupSender,
	groupMessageHistoryText,
	groupReplyBlockReason,
	resolveBroadcastTargets,
	resolveMentions,
	runGroupBroadcastDispatch,
	validateBroadcastInterval,
	validateGroupManualMessage,
} from "./manual";

const GROUP_JID = "120207123456789012@g.us";
const P1 = "5586999990001@s.whatsapp.net";
const P2 = "5586999990002@s.whatsapp.net";
const PARTICIPANTS = [P1, P2, "5586999990003@s.whatsapp.net"];

describe("gravação de mensagem de grupo recebida (remetente)", () => {
	test("extrai nome/telefone/JID do participante", () => {
		const sender = extractGroupSender({
			sender: {
				jid: P1,
				number: "5586999990001",
				name: "Maria",
			},
			message: { messageKey: { participant: P1 }, raw: {} },
		});
		expect(sender).toEqual({
			jid: P1,
			name: "Maria",
			phone: "5586999990001",
		});
	});

	test("fallback participant + pushName; telefone derivado do JID", () => {
		const sender = extractGroupSender({
			message: {
				messageKey: { participant: P2 },
				raw: { pushName: "João" },
			},
		});
		expect(sender.jid).toBe(P2);
		expect(sender.name).toBe("João");
		expect(sender.phone).toBe("5586999990002");
	});

	test("JID @lid não inventa telefone", () => {
		const sender = extractGroupSender({
			sender: { jid: "123456789@lid", name: "Alguém" },
			message: { raw: {} },
		});
		expect(sender.phone).toBeNull();
		expect(sender.name).toBe("Alguém");
	});
});

describe("mensagem manual para grupo: validação e montagem", () => {
	test("valida cada tipo", () => {
		expect(validateGroupManualMessage({ type: "text", text: " " })).toContain(
			"Escreva",
		);
		expect(validateGroupManualMessage({ type: "text", text: "oi" })).toBeNull();
		expect(validateGroupManualMessage({ type: "image" })).toContain("URL");
		expect(
			validateGroupManualMessage({
				type: "image",
				mediaUrl: "https://exemplo.com/a.jpg",
			}),
		).toBeNull();
		expect(
			validateGroupManualMessage({ type: "sticker", mediaUrl: "ftp://x" }),
		).toContain("http");
		expect(validateGroupManualMessage({ type: "link-preview" })).toContain(
			"URL",
		);
		expect(
			validateGroupManualMessage({
				type: "text",
				text: "oi",
				mentionMode: "selecionados",
				mentionJids: [],
			}),
		).toContain("participante");
	});

	test("monta todos os tipos", () => {
		expect(buildGroupOutgoingMessage({ type: "text", text: "oi" })).toEqual({
			type: "text",
			text: "oi",
		});
		expect(
			buildGroupOutgoingMessage({
				type: "image",
				mediaUrl: "https://e.com/a.jpg",
				text: "legenda",
			}),
		).toEqual({
			type: "image",
			url: "https://e.com/a.jpg",
			caption: "legenda",
		});
		expect(
			buildGroupOutgoingMessage({
				type: "video",
				mediaUrl: "https://e.com/v.mp4",
			}),
		).toEqual({ type: "video", url: "https://e.com/v.mp4" });
		expect(
			buildGroupOutgoingMessage({
				type: "audio",
				mediaUrl: "https://e.com/a.ogg",
			}),
		).toEqual({ type: "audio", url: "https://e.com/a.ogg" });
		expect(
			buildGroupOutgoingMessage({
				type: "document",
				mediaUrl: "https://e.com/catalogo.pdf",
			}),
		).toEqual({
			type: "document",
			url: "https://e.com/catalogo.pdf",
			fileName: "catalogo.pdf",
		});
		expect(
			buildGroupOutgoingMessage({
				type: "sticker",
				mediaUrl: "https://e.com/f.webp",
			}),
		).toEqual({ type: "sticker", url: "https://e.com/f.webp" });
		const link = buildGroupOutgoingMessage({
			type: "link-preview",
			text: "Veja",
			linkUrl: "https://exemplo.com",
			linkTitle: "Exemplo",
		});
		expect(link).toEqual({
			type: "link-preview",
			text: "Veja\nhttps://exemplo.com",
			url: "https://exemplo.com",
			title: "Exemplo",
		});
	});

	test("texto do histórico por tipo", () => {
		expect(groupMessageHistoryText({ type: "audio" })).toBe("[Áudio]");
		expect(groupMessageHistoryText({ type: "sticker" })).toBe("[Figurinha]");
		expect(groupMessageHistoryText({ type: "image", text: "foto" })).toBe(
			"foto",
		);
	});
});

describe("menções", () => {
	test("selecionados são intersectados com os participantes do grupo", () => {
		const resolved = resolveMentions(
			{
				type: "text",
				text: "oi",
				mentionMode: "selecionados",
				mentionJids: [P1 as string, "5500000000000@s.whatsapp.net"],
			},
			PARTICIPANTS,
		);
		expect(resolved.mentions).toEqual([P1]);
		expect(resolved.mentionAll).toBe(false);
	});

	test("todos vira mentionAll e token @all no texto", () => {
		const outgoing = buildGroupOutgoingMessage(
			{ type: "text", text: "Aviso importante", mentionMode: "todos" },
			PARTICIPANTS,
		);
		expect(outgoing).toEqual({
			type: "text",
			text: "Aviso importante\n@all",
			mentionAll: true,
		});
	});

	test("token @número acrescentado uma vez só", () => {
		expect(appendMentionTokens("oi @5586999990001", [P1], false)).toBe(
			"oi @5586999990001",
		);
		expect(appendMentionTokens("oi", [P1], false)).toBe("oi\n@5586999990001");
	});
});

describe("elegibilidade e bloqueios (só Baileys/QR)", () => {
	const base = {
		id: "g1",
		deviceId: "d1",
		jid: GROUP_JID,
		subject: "Grupo A",
		provider: "baileys",
		deviceStatus: "connected",
		isMember: true,
	};

	test("Meta oficial é rejeitado com motivo claro; duplicado sai", () => {
		const resolution = resolveBroadcastTargets([
			base,
			{ ...base },
			{ ...base, id: "g2", jid: "1202@g.us", provider: "meta_cloud" },
			{ ...base, id: "g3", jid: "1203@g.us", isMember: false },
			{ ...base, id: "g4", jid: "1204@g.us", deviceStatus: "disconnected" },
		]);
		expect(resolution.targets.map((g) => g.id)).toEqual(["g1", "g4"]);
		expect(resolution.rejected).toHaveLength(2);
		expect(resolution.rejected[0]?.reason).toContain("Meta oficial");
		expect(resolution.rejected[1]?.reason).toContain("não é mais membro");
		expect(resolution.warnings[0]?.warning).toContain("desconectado");
	});

	test("resposta manual bloqueada na Meta/desconectado/fora do grupo", () => {
		expect(
			groupReplyBlockReason({
				provider: "meta_cloud",
				deviceStatus: "connected",
				isMember: true,
			}),
		).toContain("Meta oficial");
		expect(
			groupReplyBlockReason({
				provider: "baileys",
				deviceStatus: "disconnected",
				isMember: true,
			}),
		).toContain("desconectado");
		expect(
			groupReplyBlockReason({
				provider: "baileys",
				deviceStatus: "connected",
				isMember: true,
			}),
		).toBeNull();
	});

	test("intervalo entre grupos validado", () => {
		expect(validateBroadcastInterval(0, 0)).toContain("2 segundos");
		expect(validateBroadcastInterval(15, 5)).toContain("máximo");
		expect(validateBroadcastInterval(5, 15)).toBeNull();
	});
});

describe("disparo multi-grupo com sucesso/erro parcial", () => {
	test("um por vez, intervalo entre grupos, erro não para os demais", async () => {
		const sleeps: number[] = [];
		const sent: string[] = [];
		const results = await runGroupBroadcastDispatch({
			targets: ["g1", "g2", "g3"],
			intervalMinSeconds: 5,
			intervalMaxSeconds: 15,
			random: () => 0.5,
			sleep: async (ms) => {
				sleeps.push(ms);
			},
			sendOne: async (target) => {
				if (target === "g2") throw new Error("Device is not connected");
				sent.push(target);
			},
		});
		expect(sent).toEqual(["g1", "g3"]);
		// Intervalo só ENTRE grupos: 2 esperas de 10s (meio de 5–15).
		expect(sleeps).toEqual([10_000, 10_000]);
		expect(results.map((r) => r.ok)).toEqual([true, false, true]);
		expect(results[1]?.error).toContain("not connected");
	});
});
