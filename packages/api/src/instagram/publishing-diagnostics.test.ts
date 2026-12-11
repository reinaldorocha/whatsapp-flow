import { describe, expect, test } from "bun:test";
import type { InstagramClient } from "./client";
import { createInstagramClient } from "./client";
import {
	checkTokenExpiry,
	runInstagramDiagnostics,
	translateMetaError,
} from "./diagnostics";
import {
	publishInstagramContent,
	validatePublicationInput,
} from "./publishing";

function mockClient(overrides: Partial<InstagramClient> = {}) {
	const calls: string[] = [];
	const client = {
		async getProfile() {
			calls.push("getProfile");
			return {
				userId: "999",
				username: "loja.exemplo",
				name: "Loja Exemplo",
				profilePictureUrl: null,
			};
		},
		async listMedia() {
			calls.push("listMedia");
			return [
				{
					id: "m1",
					mediaType: "IMAGE",
					mediaUrl: null,
					thumbnailUrl: null,
					caption: null,
					permalink: null,
					timestamp: null,
					isStory: false,
				},
			];
		},
		async getSubscribedApps() {
			calls.push("getSubscribedApps");
			return [{ id: "app-1" }];
		},
		async getMessengerProfile({ fields }: { fields: string }) {
			calls.push(`getMessengerProfile:${fields}`);
			return fields === "persistent_menu"
				? [{ persistent_menu: [{}] }]
				: [{ ice_breakers: [{}] }];
		},
		...overrides,
	} as unknown as InstagramClient;
	return { client, calls };
}

describe("diagnóstico da conexão", () => {
	test("tudo certo quando token, perfil, mídia, webhook e menu respondem", async () => {
		const { client } = mockClient();
		const result = await runInstagramDiagnostics({
			client,
			account: {
				igUserId: "999",
				username: "loja.exemplo",
				tokenExpiresAt: new Date(Date.now() + 40 * 86_400_000),
				webhookSubscribedAt: new Date(),
			},
			accessToken: "token",
			serverConfigured: true,
			webhookUrl: "https://exemplo.com/api/instagram/webhook",
		});
		expect(result.summary.status).toBe("ok");
		expect(result.checks.map((check) => check.key)).toContain("webhook");
	});

	test("sem token e sem assinatura vira erro/aviso legível", async () => {
		const { client } = mockClient({
			async getSubscribedApps() {
				return [];
			},
		});
		const result = await runInstagramDiagnostics({
			client,
			account: {
				igUserId: "999",
				username: "loja.exemplo",
				tokenExpiresAt: new Date(Date.now() - 1000),
				webhookSubscribedAt: null,
			},
			accessToken: "token",
			serverConfigured: true,
			webhookUrl: "https://exemplo.com/api/instagram/webhook",
		});
		expect(result.summary.status).toBe("erro");
		const webhook = result.checks.find((check) => check.key === "webhook");
		expect(webhook?.status).toBe("aviso");
		expect(webhook?.detail).toContain("Reconecte");
	});

	test("validade do token e tradução de erro da Meta", () => {
		expect(checkTokenExpiry(null).status).toBe("aviso");
		expect(checkTokenExpiry(new Date(Date.now() + 3 * 86_400_000)).status).toBe(
			"aviso",
		);
		expect(
			translateMetaError(new Error("Error validating access token: x")),
		).toContain("Reconecte");
	});
});

describe("publicação de conteúdo", () => {
	test("validação de tipo, URL https e carrossel", () => {
		expect(() =>
			validatePublicationInput({
				kind: "feed",
				mediaItems: [{ type: "image", url: "http://exemplo.com/a.jpg" }],
			}),
		).toThrow("https");
		expect(() =>
			validatePublicationInput({
				kind: "carrossel",
				mediaItems: [{ type: "image", url: "https://exemplo.com/a.jpg" }],
			}),
		).toThrow("2 a 10");
		expect(() =>
			validatePublicationInput({
				kind: "reel",
				mediaItems: [{ type: "image", url: "https://exemplo.com/a.jpg" }],
			}),
		).toThrow("vídeo");
		const ok = validatePublicationInput({
			kind: "story-video",
			mediaItems: [{ type: "video", url: "https://exemplo.com/v.mp4" }],
		});
		expect(ok.kind).toBe("story-video");
	});

	test("feed: contêiner, aguarda FINISHED, publica e busca permalink", async () => {
		const calls: string[] = [];
		let statusCalls = 0;
		const { client } = mockClient({
			async createMediaContainer(input) {
				calls.push(`container:${input.kind}:${input.mediaUrl}`);
				return { containerId: "cont-1" };
			},
			async getContainerStatus() {
				statusCalls += 1;
				return {
					statusCode: statusCalls < 2 ? "IN_PROGRESS" : "FINISHED",
					status: null,
				};
			},
			async publishContainer() {
				calls.push("publish");
				return { mediaId: "media-1" };
			},
			async getPublishedMedia() {
				return { permalink: "https://www.instagram.com/p/abc/" };
			},
		});
		const result = await publishInstagramContent({
			client,
			igUserId: "999",
			accessToken: "token",
			kind: "feed",
			mediaItems: [{ type: "image", url: "https://exemplo.com/a.jpg" }],
			caption: "legenda",
			sleep: async () => {},
		});
		expect(result.mediaId).toBe("media-1");
		expect(result.permalink).toContain("instagram.com/p/abc");
		expect(calls[0]).toContain("container:feed");
	});

	test("carrossel cria filhos e contêiner pai; erro da Meta interrompe", async () => {
		const children: string[] = [];
		const { client } = mockClient({
			async createCarouselItemContainer() {
				const id = `filho-${children.length + 1}`;
				children.push(id);
				return { containerId: id };
			},
			async createCarouselContainer(input) {
				expect(input.childrenIds).toEqual(["filho-1", "filho-2"]);
				return { containerId: "pai-1" };
			},
			async getContainerStatus() {
				return { statusCode: "ERROR", status: "formato inválido" };
			},
		});
		await expect(
			publishInstagramContent({
				client,
				igUserId: "999",
				accessToken: "token",
				kind: "carrossel",
				mediaItems: [
					{ type: "image", url: "https://exemplo.com/1.jpg" },
					{ type: "video", url: "https://exemplo.com/2.mp4" },
				],
				sleep: async () => {},
			}),
		).rejects.toThrow("recusou a mídia");
	});
});

describe("cliente Graph: menu, ice breakers e publicação (fetch mockado)", () => {
	test("monta os corpos certos do messenger_profile e da publicação", async () => {
		const requests: Array<{ url: string; body: unknown }> = [];
		const client = createInstagramClient({
			appId: "app",
			appSecret: "secret",
			fetchFn: async (input, init) => {
				requests.push({
					url: String(input),
					body: init?.body ? JSON.parse(String(init.body)) : null,
				});
				return new Response(JSON.stringify({ id: "123", result: "success" }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
		});
		await client.setPersistentMenu({
			igUserId: "999",
			accessToken: "token",
			items: [
				{ title: "Catálogo", type: "postback", payload: "menu_catalogo" },
				{ title: "Site", type: "web_url", url: "https://exemplo.com" },
			],
		});
		await client.setIceBreakers({
			igUserId: "999",
			accessToken: "token",
			items: [{ question: "Qual o preço?", payload: "ice_preco" }],
		});
		await client.createMediaContainer({
			igUserId: "999",
			accessToken: "token",
			kind: "reel",
			mediaUrl: "https://exemplo.com/v.mp4",
			caption: "oi",
		});
		expect(requests[0]?.url).toContain("/999/messenger_profile");
		expect(JSON.stringify(requests[0]?.body)).toContain("persistent_menu");
		expect(JSON.stringify(requests[1]?.body)).toContain("ice_breakers");
		expect(JSON.stringify(requests[2]?.body)).toContain('"media_type":"REELS"');
	});
});
