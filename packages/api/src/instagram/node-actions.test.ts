import { describe, expect, test } from "bun:test";
import type { InstagramClient } from "./client";
import {
	executeInstagramNode,
	type InstagramExecutionContext,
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
});
