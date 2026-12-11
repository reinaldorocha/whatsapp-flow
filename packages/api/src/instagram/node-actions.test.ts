import { describe, expect, test } from "bun:test";
import type { InstagramClient } from "./client";
import {
	executeInstagramNode,
	getInstagramBranchOptions,
	type InstagramExecutionContext,
	pickPublicReply,
} from "./node-actions";

function mockClient(overrides: Partial<InstagramClient> = {}) {
	const calls: Array<{ method: string; input: unknown }> = [];
	const record =
		(method: string, result: unknown) => async (input: unknown) => {
			calls.push({ method, input });
			return result;
		};
	const client = {
		buildAuthorizeUrl: () => "",
		exchangeCodeForLongToken: record("exchange", {}),
		refreshLongLivedToken: record("refresh", {}),
		getProfile: record("getProfile", {}),
		getUserProfile: record("getUserProfile", {
			id: "111",
			name: "Maria",
			username: "maria",
			profilePictureUrl: null,
			followerCount: 10,
			isFollower: true,
			isBusinessFollowUser: false,
		}),
		subscribeWebhooks: record("subscribe", true),
		sendDirectMessage: record("dm", { messageId: "mid.dm" }),
		sendPrivateReply: record("privateReply", { messageId: "mid.pr" }),
		sendDirectMediaMessage: record("media", { messageId: "mid.media" }),
		sendPublicCommentReply: record("publicReply", { id: "r1" }),
		sendReaction: record("reaction", { messageId: "mid.react" }),
		listMedia: record("listMedia", []),
		...overrides,
	} as unknown as InstagramClient;
	return { client, calls };
}

const context: InstagramExecutionContext = {
	accountId: "conta-1",
	igUserId: "999",
	igsid: "111",
	commentId: "comentario-1",
	privateReplyUsed: false,
};
const render = (text: string) => text.replace("{{username}}", "maria");

describe("blocos do Instagram", () => {
	test("primeira DM em fluxo de comentário sai como resposta privada", async () => {
		const { client, calls } = mockClient();
		const result = await executeInstagramNode({
			type: "ig-send-dm",
			data: { igText: "Oi, {{username}}!", igDmMode: "auto" },
			context,
			accessToken: "token",
			client,
			render,
		});
		expect(result.ok).toBe(true);
		expect(result.usedPrivateReply).toBe(true);
		expect(calls[0]?.method).toBe("privateReply");
		expect((calls[0]?.input as { text: string }).text).toBe("Oi, maria!");
	});

	test("depois da resposta privada, DM normal; botão de link vai junto", async () => {
		const { client, calls } = mockClient();
		const result = await executeInstagramNode({
			type: "ig-send-dm",
			data: {
				igText: "Aqui está",
				igButtonLabel: "Abrir link",
				igButtonUrl: "https://exemplo",
			},
			context: { ...context, privateReplyUsed: true },
			accessToken: "token",
			client,
			render,
		});
		expect(result.ok).toBe(true);
		expect(calls[0]?.method).toBe("dm");
		expect((calls[0]?.input as { buttons: unknown[] }).buttons).toHaveLength(1);
	});

	test("responder comentário (público) e erro sem comentário", async () => {
		const { client, calls } = mockClient();
		const ok = await executeInstagramNode({
			type: "ig-reply-comment",
			data: { igText: "Te chamei na DM!" },
			context,
			accessToken: "token",
			client,
			render,
		});
		expect(ok.ok).toBe(true);
		expect(calls[0]?.method).toBe("publicReply");

		const semComentario = await executeInstagramNode({
			type: "ig-reply-comment",
			data: { igText: "oi" },
			context: { ...context, commentId: null },
			accessToken: "token",
			client,
			render,
		});
		expect(semComentario.ok).toBe(false);
		expect(semComentario.error).toContain("comentário");
	});

	test("mídia na DM com texto antes", async () => {
		const { client, calls } = mockClient();
		const result = await executeInstagramNode({
			type: "ig-send-media",
			data: {
				igText: "Olha isso",
				igMediaUrl: "https://exemplo/foto.jpg",
				igMediaType: "image",
			},
			context: { ...context, commentId: null },
			accessToken: "token",
			client,
			render,
		});
		expect(result.ok).toBe(true);
		expect(calls.map((call) => call.method)).toEqual(["dm", "media"]);
	});

	test("condição segue o perfil: sim e não", async () => {
		const { client } = mockClient();
		const sim = await executeInstagramNode({
			type: "ig-follower-condition",
			data: {},
			context,
			accessToken: "token",
			client,
			render,
		});
		expect(sim.branch).toBe("true");

		const { client: clientNao } = mockClient({
			getUserProfile: async () => ({
				id: "111",
				name: null,
				username: "maria",
				profilePictureUrl: null,
				followerCount: null,
				isFollower: false,
				isBusinessFollowUser: null,
			}),
		});
		const nao = await executeInstagramNode({
			type: "ig-follower-condition",
			data: {},
			context,
			accessToken: "token",
			client: clientNao,
			render,
		});
		expect(nao.branch).toBe("false");
	});

	test("sem contexto Instagram ou sem token: erro claro, sem chamar a Meta", async () => {
		const { client, calls } = mockClient();
		const semContexto = await executeInstagramNode({
			type: "ig-send-dm",
			data: { igText: "oi" },
			context: null,
			accessToken: "token",
			client,
			render,
		});
		expect(semContexto.ok).toBe(false);
		const semToken = await executeInstagramNode({
			type: "ig-send-dm",
			data: { igText: "oi" },
			context,
			accessToken: null,
			client,
			render,
		});
		expect(semToken.ok).toBe(false);
		expect(calls).toHaveLength(0);
	});

	test("responder no privado: comentário usa resposta privada, depois DM", async () => {
		const { client, calls } = mockClient();
		const first = await executeInstagramNode({
			type: "ig-private-reply",
			data: { igText: "Oi, {{username}}!" },
			context,
			accessToken: "token",
			client,
			render,
		});
		expect(first.usedPrivateReply).toBe(true);
		expect(calls[0]?.method).toBe("privateReply");
		const second = await executeInstagramNode({
			type: "ig-private-reply",
			data: { igText: "de novo" },
			context: { ...context, privateReplyUsed: true },
			accessToken: "token",
			client,
			render,
		});
		expect(second.usedPrivateReply).toBe(false);
		expect(calls[1]?.method).toBe("dm");
	});

	test("resposta pública com rotação: fixa pega a primeira, aleatória sorteia", async () => {
		expect(pickPublicReply(["a", "b"], "fixed")).toBe("a");
		expect(pickPublicReply(["a", "b"], "random", () => 0.99)).toBe("b");
		const { client, calls } = mockClient();
		const result = await executeInstagramNode({
			type: "ig-public-reply",
			data: {
				igPublicReplies: ["Te chamei na DM!", "Olha seu privado 👀"],
				igPublicReplyMode: "random",
			},
			context,
			accessToken: "token",
			client,
			render,
			random: () => 0.99,
		});
		expect(result.ok).toBe(true);
		expect((calls[0]?.input as { text: string }).text).toBe(
			"Olha seu privado 👀",
		);
	});

	test("botão/link/payload: payload aguarda resposta e ramifica, link não", async () => {
		const { client, calls } = mockClient();
		const data = {
			igText: "Escolha",
			igButtons: [
				{ id: "b1", title: "Quero", kind: "postback", payload: "quero" },
				{
					id: "b2",
					title: "Ver site",
					kind: "web_url",
					url: "https://exemplo",
				},
			],
		};
		const result = await executeInstagramNode({
			type: "ig-button-message",
			data,
			context: { ...context, commentId: null },
			accessToken: "token",
			client,
			render,
		});
		expect(result.ok).toBe(true);
		expect(result.waitingReply).toBe(true);
		const buttons = (calls[0]?.input as { buttons: unknown[] }).buttons;
		expect(buttons).toHaveLength(2);
		expect(getInstagramBranchOptions("ig-button-message", data)).toEqual([
			{ id: "quero", text: "Quero" },
		]);
		const onlyLink = {
			igText: "Oi",
			igButtons: [
				{ id: "b1", title: "Abrir", kind: "web_url", url: "https://x" },
			],
		};
		expect(getInstagramBranchOptions("ig-button-message", onlyLink)).toEqual(
			[],
		);
	});

	test("respostas rápidas enviam payloads e aguardam a escolha", async () => {
		const { client, calls } = mockClient();
		const data = {
			igText: "Quer receber?",
			igQuickReplies: [
				{ id: "q1", title: "Sim", payload: "sim" },
				{ id: "q2", title: "Não", payload: "nao" },
			],
		};
		const result = await executeInstagramNode({
			type: "ig-quick-replies",
			data,
			context: { ...context, commentId: null },
			accessToken: "token",
			client,
			render,
		});
		expect(result.waitingReply).toBe(true);
		expect(
			(calls[0]?.input as { quickReplies: unknown[] }).quickReplies,
		).toHaveLength(2);
		expect(getInstagramBranchOptions("ig-quick-replies", data)).toEqual([
			{ id: "sim", text: "Sim" },
			{ id: "nao", text: "Não" },
		]);
	});

	test("link e reação (com e sem DM para reagir)", async () => {
		const { client, calls } = mockClient();
		const link = await executeInstagramNode({
			type: "ig-link",
			data: {
				igText: "Aqui está",
				igButtonLabel: "Acessar",
				igButtonUrl: "https://exemplo",
			},
			context: { ...context, privateReplyUsed: true },
			accessToken: "token",
			client,
			render,
		});
		expect(link.ok).toBe(true);
		expect(calls[0]?.method).toBe("dm");

		const reaction = await executeInstagramNode({
			type: "ig-send-reaction",
			data: { igReactionEmoji: "🔥" },
			context: { ...context, commentId: null, lastMessageId: "mid.1" },
			accessToken: "token",
			client,
			render,
		});
		expect(reaction.ok).toBe(true);
		expect(calls[1]?.method).toBe("reaction");
		expect((calls[1]?.input as { messageId: string }).messageId).toBe("mid.1");

		const semDm = await executeInstagramNode({
			type: "ig-send-reaction",
			data: {},
			context,
			accessToken: "token",
			client,
			render,
		});
		expect(semDm.ok).toBe(false);
		expect(semDm.error).toContain("DM recebida");
	});

	test("mídia GIF sai como imagem", async () => {
		const { client, calls } = mockClient();
		const result = await executeInstagramNode({
			type: "ig-send-media",
			data: { igMediaUrl: "https://exemplo/a.gif", igMediaType: "gif" },
			context: { ...context, commentId: null },
			accessToken: "token",
			client,
			render,
		});
		expect(result.ok).toBe(true);
		expect((calls[0]?.input as { mediaType: string }).mediaType).toBe("image");
	});

	test("portão de seguidor: não segue recebe Seguir Agora/Já Segui e aguarda", async () => {
		const { client, calls } = mockClient({
			getUserProfile: async () => ({
				id: "111",
				name: null,
				username: "maria",
				profilePictureUrl: null,
				followerCount: null,
				isFollower: false,
				isBusinessFollowUser: null,
			}),
		});
		const gateRender = (text: string) =>
			text.replace("{{perfil_conta_url}}", "https://www.instagram.com/loja");
		const data = { igGateText: "Siga o perfil para receber 👇" };
		const result = await executeInstagramNode({
			type: "ig-follower-condition",
			data,
			context,
			accessToken: "token",
			client,
			render: gateRender,
			nodeId: "cond-1",
		});
		expect(result.branch).toBe("false");
		expect(result.waitingReply).toBe(true);
		expect(result.usedPrivateReply).toBe(true);
		const buttons = (
			calls.find((call) => call.method === "privateReply")?.input as {
				buttons: Array<{ type: string; title: string; payload?: string }>;
			}
		).buttons;
		expect(buttons.map((button) => button.title)).toEqual([
			"🔗 Seguir Agora",
			"✅ Já Segui",
		]);
		expect(buttons[1]?.payload).toBe("ig_follow_check:cond-1");
		expect(
			getInstagramBranchOptions("ig-follower-condition", data, "cond-1"),
		).toEqual([{ id: "ig_follow_check:cond-1", text: "✅ Já Segui" }]);
	});
});
