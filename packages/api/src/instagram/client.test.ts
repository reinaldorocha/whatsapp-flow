import { describe, expect, test } from "bun:test";
import { createInstagramClient, type FetchFn } from "./client";

type Call = { url: string; init?: RequestInit };

function mockFetch(responses: Array<{ status?: number; body: unknown }>): {
	fetchFn: FetchFn;
	calls: Call[];
} {
	const calls: Call[] = [];
	let index = 0;
	const fetchFn: FetchFn = async (input, init) => {
		calls.push({ url: String(input), init });
		const response = responses[Math.min(index, responses.length - 1)];
		index += 1;
		return new Response(JSON.stringify(response?.body ?? {}), {
			status: response?.status ?? 200,
			headers: { "Content-Type": "application/json" },
		});
	};
	return { fetchFn, calls };
}

const config = { appId: "app-123", appSecret: "segredo", apiVersion: "v25.0" };

describe("OAuth do Instagram (mock, sem credencial real)", () => {
	test("URL de autorização com escopos do UaiFlow", () => {
		const client = createInstagramClient({
			...config,
			fetchFn: mockFetch([]).fetchFn,
		});
		const url = new URL(
			client.buildAuthorizeUrl({
				redirectUri: "https://crm.exemplo/api/instagram/oauth/callback",
				state: "estado-assinado",
			}),
		);
		expect(url.origin + url.pathname).toBe(
			"https://www.instagram.com/oauth/authorize",
		);
		expect(url.searchParams.get("client_id")).toBe("app-123");
		expect(url.searchParams.get("state")).toBe("estado-assinado");
		expect(url.searchParams.get("scope")).toContain(
			"instagram_business_manage_messages",
		);
		expect(url.searchParams.get("scope")).toContain(
			"instagram_business_manage_comments",
		);
	});

	test("troca código por token curto e depois longa duração", async () => {
		const { fetchFn, calls } = mockFetch([
			{ body: { access_token: "token-curto", user_id: 17841400008460056 } },
			{ body: { access_token: "token-longo", expires_in: 5184000 } },
		]);
		const client = createInstagramClient({ ...config, fetchFn });
		const token = await client.exchangeCodeForLongToken({
			code: "codigo#_",
			redirectUri: "https://crm.exemplo/api/instagram/oauth/callback",
		});
		expect(token.accessToken).toBe("token-longo");
		expect(token.expiresIn).toBe(5184000);
		expect(token.shortLived).toBe(false);
		expect(calls[0]?.url).toBe("https://api.instagram.com/oauth/access_token");
		expect(calls[1]?.url).toContain("grant_type=ig_exchange_token");
	});

	test("se a longa duração falhar, mantém o token curto", async () => {
		const { fetchFn } = mockFetch([
			{ body: { access_token: "token-curto", user_id: 1 } },
			{ status: 400, body: { error: { message: "falhou" } } },
			{ status: 400, body: { error: { message: "falhou" } } },
		]);
		const client = createInstagramClient({ ...config, fetchFn });
		const token = await client.exchangeCodeForLongToken({
			code: "codigo",
			redirectUri: "https://crm.exemplo/callback",
		});
		expect(token.accessToken).toBe("token-curto");
		expect(token.shortLived).toBe(true);
	});

	test("refresh do token de longa duração", async () => {
		const { fetchFn, calls } = mockFetch([
			{ body: { access_token: "token-renovado", expires_in: 5184000 } },
		]);
		const client = createInstagramClient({ ...config, fetchFn });
		const token = await client.refreshLongLivedToken("token-atual");
		expect(token.accessToken).toBe("token-renovado");
		expect(calls[0]?.url).toContain("grant_type=ig_refresh_token");
	});

	test("sem credenciais, erro claro em pt-BR", () => {
		const client = createInstagramClient({ fetchFn: mockFetch([]).fetchFn });
		expect(() =>
			client.buildAuthorizeUrl({ redirectUri: "https://x", state: "s" }),
		).toThrow("INSTAGRAM_APP_ID");
	});
});

describe("envios pela Graph API (mock)", () => {
	test("DM com botão de link", async () => {
		const { fetchFn, calls } = mockFetch([{ body: { message_id: "mid.1" } }]);
		const client = createInstagramClient({ ...config, fetchFn });
		const result = await client.sendDirectMessage({
			igUserId: "999",
			recipientId: "111",
			accessToken: "token",
			text: "Aqui está o link",
			buttons: [
				{ type: "web_url", title: "Abrir link", url: "https://exemplo" },
			],
		});
		expect(result.messageId).toBe("mid.1");
		expect(calls[0]?.url).toBe(
			"https://graph.instagram.com/v25.0/999/messages",
		);
		const body = JSON.parse(String(calls[0]?.init?.body)) as {
			recipient: unknown;
			message: { attachment: { payload: { buttons: unknown[] } } };
		};
		expect(body.recipient).toEqual({ id: "111" });
		expect(body.message.attachment.payload.buttons).toEqual([
			{ type: "web_url", url: "https://exemplo", title: "Abrir link" },
		]);
	});

	test("resposta privada ao comentário e resposta pública", async () => {
		const { fetchFn, calls } = mockFetch([
			{ body: { message_id: "mid.2" } },
			{ body: { id: "resposta-1" } },
		]);
		const client = createInstagramClient({ ...config, fetchFn });
		await client.sendPrivateReply({
			igUserId: "999",
			commentId: "comentario-1",
			accessToken: "token",
			text: "Oi! Te chamei aqui",
			quickReplies: [{ title: "Quero receber", payload: "Quero receber" }],
		});
		const body = JSON.parse(String(calls[0]?.init?.body)) as {
			recipient: unknown;
			message: { quick_replies: unknown[] };
		};
		expect(body.recipient).toEqual({ comment_id: "comentario-1" });
		expect(body.message.quick_replies).toEqual([
			{
				content_type: "text",
				title: "Quero receber",
				payload: "Quero receber",
			},
		]);

		const reply = await client.sendPublicCommentReply({
			commentId: "comentario-1",
			accessToken: "token",
			text: "Te chamei na DM!",
		});
		expect(reply.id).toBe("resposta-1");
		expect(calls[1]?.url).toBe(
			"https://graph.instagram.com/v25.0/comentario-1/replies",
		);
	});

	test("erro da Graph vira mensagem em pt-BR com o detalhe", async () => {
		const { fetchFn } = mockFetch([
			{ status: 400, body: { error: { message: "Invalid OAuth token" } } },
		]);
		const client = createInstagramClient({ ...config, fetchFn });
		await expect(client.getProfile("token-ruim")).rejects.toThrow(
			"Instagram Graph v25.0: Invalid OAuth token",
		);
	});
});

describe("mídias e reação (mock)", () => {
	test("lista stories primeiro e depois posts/reels", async () => {
		const { fetchFn, calls } = mockFetch([
			{
				body: {
					data: [
						{
							id: "post-1",
							media_type: "VIDEO",
							media_url: "https://cdn/video.mp4",
							thumbnail_url: "https://cdn/capa.jpg",
							caption: "Reel do ebook",
							permalink: "https://instagram.com/reel/x",
						},
					],
				},
			},
			{ body: { data: [{ id: "story-1", media_type: "IMAGE" }] } },
		]);
		const client = createInstagramClient({ ...config, fetchFn });
		const midias = await client.listMedia({
			igUserId: "999",
			accessToken: "token",
		});
		expect(calls[0]?.url).toContain("/999/media");
		expect(calls[1]?.url).toContain("/999/stories");
		expect(midias.map((item) => item.id)).toEqual(["story-1", "post-1"]);
		expect(midias[0]?.isStory).toBe(true);
		expect(midias[0]?.mediaType).toBe("STORIES");
		expect(midias[1]?.caption).toBe("Reel do ebook");
	});

	test("se stories falharem, devolve os posts mesmo assim", async () => {
		const { fetchFn } = mockFetch([
			{ body: { data: [{ id: "post-1", media_type: "IMAGE" }] } },
			{ status: 400, body: { error: { message: "sem permissão" } } },
		]);
		const client = createInstagramClient({ ...config, fetchFn });
		const midias = await client.listMedia({
			igUserId: "999",
			accessToken: "token",
		});
		expect(midias.map((item) => item.id)).toEqual(["post-1"]);
	});

	test("reação usa sender_action react com message_id e emoji", async () => {
		const { fetchFn, calls } = mockFetch([{ body: { message_id: "mid.r" } }]);
		const client = createInstagramClient({ ...config, fetchFn });
		await client.sendReaction({
			igUserId: "999",
			recipientId: "111",
			accessToken: "token",
			messageId: "mid.1",
			emoji: "❤️",
		});
		const body = JSON.parse(String(calls[0]?.init?.body)) as Record<
			string,
			unknown
		>;
		expect(body.sender_action).toBe("react");
		expect(body.payload).toEqual({ message_id: "mid.1", reaction: "❤️" });
		expect(body.recipient).toEqual({ id: "111" });
	});
});
