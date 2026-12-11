/**
 * Cliente da Instagram Graph API (login do Instagram), adaptado de
 * `src/lib/instagram/client.ts` do UaiFlow.
 *
 * Diferenças para o original: configuração e `fetch` são injetáveis (testes
 * com mock, sem credencial real), nenhum token/segredo vai para log e as
 * mensagens de erro são em pt-BR. Inclui menu persistente, ice breakers,
 * diagnóstico (assinatura de webhook) e publicação de conteúdo
 * (feed/reel/story/carrossel), portados do UaiFlow na frente Instagram.
 */

export type FetchFn = (
	input: string | URL,
	init?: RequestInit,
) => Promise<Response>;

export type InstagramClientConfig = {
	appId?: string;
	appSecret?: string;
	/** Ex.: "v25.0" (mesma versão que o UaiFlow usa). */
	apiVersion?: string;
	fetchFn?: FetchFn;
};

export const INSTAGRAM_OAUTH_SCOPES = [
	"instagram_business_basic",
	"instagram_business_manage_messages",
	"instagram_business_manage_comments",
	"instagram_business_content_publish",
	"instagram_business_manage_insights",
].join(",");

export type InstagramToken = {
	accessToken: string;
	/** Segundos até expirar (longa duração ≈ 60 dias). */
	expiresIn: number;
	/** true quando a troca para longa duração falhou e ficou o token curto. */
	shortLived: boolean;
};

export type InstagramProfile = {
	userId: string;
	username: string;
	name: string | null;
	profilePictureUrl: string | null;
};

export type InstagramUserProfile = {
	id: string;
	name: string | null;
	username: string | null;
	profilePictureUrl: string | null;
	followerCount: number | null;
	isFollower: boolean | null;
	isBusinessFollowUser: boolean | null;
};

export type InstagramQuickReply = { title: string; payload: string };
export type InstagramButton = {
	type: "web_url" | "postback";
	title: string;
	url?: string | null;
	payload?: string | null;
};

/** Mídia da conta (post/reel/story) para o seletor do gatilho. */
export type InstagramMediaItem = {
	id: string;
	/** IMAGE, VIDEO, CAROUSEL_ALBUM, STORIES etc. (como a Meta devolve). */
	mediaType: string | null;
	mediaUrl: string | null;
	thumbnailUrl: string | null;
	caption: string | null;
	permalink: string | null;
	timestamp: string | null;
	isStory: boolean;
};

/** Item do menu persistente do direct (messenger_profile). */
export type InstagramMenuItem = {
	title: string;
	type: "postback" | "web_url";
	payload?: string | null;
	url?: string | null;
};

/** Pergunta inicial do direct (ice breaker, máx. 4 na Meta). */
export type InstagramIceBreaker = { question: string; payload: string };

export type InstagramPublishKind =
	| "feed"
	| "reel"
	| "story-imagem"
	| "story-video"
	| "carrossel";

export type InstagramPublishMediaItem = {
	type: "image" | "video";
	url: string;
	coverUrl?: string | null;
};

export type InstagramDmInput = {
	igUserId: string;
	accessToken: string;
	text: string;
	buttons?: InstagramButton[] | null;
	quickReplies?: InstagramQuickReply[] | null;
};

export interface InstagramClient {
	buildAuthorizeUrl(input: { redirectUri: string; state: string }): string;
	exchangeCodeForLongToken(input: {
		code: string;
		redirectUri: string;
	}): Promise<InstagramToken>;
	refreshLongLivedToken(accessToken: string): Promise<InstagramToken>;
	getProfile(accessToken: string): Promise<InstagramProfile>;
	getUserProfile(
		igsid: string,
		accessToken: string,
	): Promise<InstagramUserProfile>;
	subscribeWebhooks(igUserId: string, accessToken: string): Promise<boolean>;
	sendDirectMessage(
		input: InstagramDmInput & { recipientId: string },
	): Promise<{ messageId: string | null }>;
	/** Resposta privada a um comentário (abre a DM; 1 por comentário). */
	sendPrivateReply(
		input: InstagramDmInput & { commentId: string },
	): Promise<{ messageId: string | null }>;
	sendDirectMediaMessage(input: {
		igUserId: string;
		recipientId: string;
		accessToken: string;
		mediaType: "image" | "audio" | "video";
		url: string;
	}): Promise<{ messageId: string | null }>;
	/** Resposta pública no comentário. */
	sendPublicCommentReply(input: {
		commentId: string;
		accessToken: string;
		text: string;
	}): Promise<{ id: string | null }>;
	/** Reage com emoji a uma DM recebida (sender_action react). */
	sendReaction(input: {
		igUserId: string;
		recipientId: string;
		accessToken: string;
		messageId: string;
		emoji: string;
	}): Promise<{ messageId: string | null }>;
	/**
	 * Lista posts/reels e stories ativos da conta (seletor de mídia do
	 * gatilho, como o /api/media do UaiFlow). Stories vêm primeiro; se uma
	 * das duas chamadas falhar, devolve a outra.
	 */
	listMedia(input: {
		igUserId: string;
		accessToken: string;
	}): Promise<InstagramMediaItem[]>;
	/** Assinaturas de webhook ativas na Meta (diagnóstico). */
	getSubscribedApps(input: {
		igUserId: string;
		accessToken: string;
	}): Promise<Array<Record<string, unknown>>>;
	/** Publica o menu persistente do direct (messenger_profile). */
	setPersistentMenu(input: {
		igUserId: string;
		accessToken: string;
		items: InstagramMenuItem[];
	}): Promise<void>;
	/** Publica os ice breakers do direct (messenger_profile). */
	setIceBreakers(input: {
		igUserId: string;
		accessToken: string;
		items: InstagramIceBreaker[];
	}): Promise<void>;
	/** Lê menu/ice breakers publicados (diagnóstico). */
	getMessengerProfile(input: {
		igUserId: string;
		accessToken: string;
		fields: "persistent_menu" | "ice_breakers";
	}): Promise<Array<Record<string, unknown>>>;
	/** Remove menu ou ice breakers publicados. */
	deleteMessengerProfile(input: {
		igUserId: string;
		accessToken: string;
		fields: "persistent_menu" | "ice_breakers";
	}): Promise<void>;
	/** Cria o contêiner de mídia (feed/reel/story) p/ publicação. */
	createMediaContainer(input: {
		igUserId: string;
		accessToken: string;
		kind: Exclude<InstagramPublishKind, "carrossel">;
		mediaUrl: string;
		caption?: string | null;
		coverUrl?: string | null;
	}): Promise<{ containerId: string }>;
	/** Cria um item do carrossel (contêiner filho). */
	createCarouselItemContainer(input: {
		igUserId: string;
		accessToken: string;
		item: InstagramPublishMediaItem;
	}): Promise<{ containerId: string }>;
	/** Cria o contêiner do carrossel a partir dos filhos. */
	createCarouselContainer(input: {
		igUserId: string;
		accessToken: string;
		childrenIds: string[];
		caption?: string | null;
	}): Promise<{ containerId: string }>;
	/** Status do contêiner: IN_PROGRESS | FINISHED | ERROR | EXPIRED... */
	getContainerStatus(input: {
		containerId: string;
		accessToken: string;
	}): Promise<{ statusCode: string | null; status: string | null }>;
	/** Publica um contêiner pronto; devolve o id da mídia publicada. */
	publishContainer(input: {
		igUserId: string;
		accessToken: string;
		containerId: string;
	}): Promise<{ mediaId: string }>;
	/** Permalink da mídia publicada. */
	getPublishedMedia(input: {
		mediaId: string;
		accessToken: string;
	}): Promise<{ permalink: string | null }>;
}

export function createInstagramClient(
	config: InstagramClientConfig = {},
): InstagramClient {
	const apiVersion = config.apiVersion?.trim() || "v25.0";
	const graphBase = `https://graph.instagram.com/${apiVersion}`;
	const fetchFn: FetchFn =
		config.fetchFn ?? ((input, init) => fetch(input, init));

	function requireAppCredentials() {
		if (!config.appId || !config.appSecret) {
			throw new Error(
				"Instagram não configurado: defina INSTAGRAM_APP_ID e INSTAGRAM_APP_SECRET no servidor",
			);
		}
		return { appId: config.appId, appSecret: config.appSecret };
	}

	async function readGraph<T>(response: Response): Promise<T> {
		const raw = await response.text();
		let payload: Record<string, unknown> = {};
		try {
			payload = JSON.parse(raw) as Record<string, unknown>;
		} catch {
			// resposta não-JSON: usa o texto cru na mensagem
		}
		const errObj = payload.error as
			| Record<string, unknown>
			| string
			| undefined;
		const message =
			(typeof errObj === "string" ? errObj : (errObj?.message as string)) ||
			(payload.error_description as string) ||
			(payload.error_message as string) ||
			(payload.message as string) ||
			raw ||
			`${response.status} ${response.statusText}`;
		if (!response.ok || payload.error || payload.error_message) {
			throw new Error(`Instagram Graph ${apiVersion}: ${message}`);
		}
		return payload as T;
	}

	async function graphFetch<T>(
		url: URL,
		accessToken: string,
		init: RequestInit = {},
	): Promise<T> {
		const response = await fetchFn(url, {
			...init,
			headers: {
				Authorization: `Bearer ${accessToken}`,
				"Content-Type": "application/json",
				...init.headers,
			},
		});
		return readGraph<T>(response);
	}

	function buildMessage(input: {
		text: string;
		buttons?: InstagramButton[] | null;
		quickReplies?: InstagramQuickReply[] | null;
	}): Record<string, unknown> {
		const buttons = (input.buttons ?? []).filter(
			(button) =>
				button.title.trim() &&
				(button.type === "web_url" ? button.url : button.payload),
		);
		if (buttons.length) {
			return {
				attachment: {
					type: "template",
					payload: {
						template_type: "button",
						text: input.text,
						buttons: buttons.slice(0, 3).map((button) =>
							button.type === "web_url"
								? {
										type: "web_url",
										url: button.url,
										title: button.title.slice(0, 20),
									}
								: {
										type: "postback",
										payload: button.payload || button.title,
										title: button.title.slice(0, 20),
									},
						),
					},
				},
			};
		}
		const message: Record<string, unknown> = { text: input.text };
		const replies = (input.quickReplies ?? []).filter(
			(reply) => reply.title.trim() && reply.payload.trim(),
		);
		if (replies.length) {
			message.quick_replies = replies.slice(0, 13).map((reply) => ({
				content_type: "text",
				title: reply.title.slice(0, 20),
				payload: reply.payload,
			}));
		}
		return message;
	}

	async function sendMessage(input: {
		igUserId: string;
		accessToken: string;
		recipient: Record<string, string>;
		message: Record<string, unknown>;
	}) {
		const result = await graphFetch<{ message_id?: string }>(
			new URL(`${graphBase}/${input.igUserId}/messages`),
			input.accessToken,
			{
				method: "POST",
				body: JSON.stringify({
					recipient: input.recipient,
					message: input.message,
				}),
			},
		);
		return { messageId: result.message_id ?? null };
	}

	return {
		buildAuthorizeUrl({ redirectUri, state }) {
			const { appId } = requireAppCredentials();
			const url = new URL("https://www.instagram.com/oauth/authorize");
			url.searchParams.set("client_id", appId);
			url.searchParams.set("redirect_uri", redirectUri);
			url.searchParams.set("response_type", "code");
			url.searchParams.set("state", state);
			url.searchParams.set("scope", INSTAGRAM_OAUTH_SCOPES);
			return url.toString();
		},

		async exchangeCodeForLongToken({ code, redirectUri }) {
			const { appId, appSecret } = requireAppCredentials();
			const cleanCode = code.replace(/#.*$/, "").trim();
			const shortResponse = await fetchFn(
				"https://api.instagram.com/oauth/access_token",
				{
					method: "POST",
					headers: { "Content-Type": "application/x-www-form-urlencoded" },
					body: new URLSearchParams({
						client_id: appId,
						client_secret: appSecret,
						grant_type: "authorization_code",
						redirect_uri: redirectUri,
						code: cleanCode,
					}),
				},
			);
			const short = await readGraph<{
				access_token: string;
				user_id?: string | number;
			}>(shortResponse);
			if (!short.access_token) {
				throw new Error("Instagram OAuth: resposta sem access_token");
			}

			// Troca o token curto (1h) pelo de longa duração (~60 dias).
			// Como no UaiFlow: GET documentado primeiro, POST como alternativa,
			// e se os dois falharem mantém o curto para não travar a conexão.
			const longUrl = new URL("https://graph.instagram.com/access_token");
			longUrl.searchParams.set("grant_type", "ig_exchange_token");
			longUrl.searchParams.set("client_secret", appSecret);
			longUrl.searchParams.set("access_token", short.access_token);
			for (const init of [
				undefined,
				{
					method: "POST",
					headers: { "Content-Type": "application/x-www-form-urlencoded" },
					body: new URLSearchParams({
						grant_type: "ig_exchange_token",
						client_secret: appSecret,
						access_token: short.access_token,
					}),
				} satisfies RequestInit,
			]) {
				try {
					const response = await fetchFn(
						init ? "https://graph.instagram.com/access_token" : longUrl,
						init,
					);
					const long = await readGraph<{
						access_token: string;
						expires_in?: number;
					}>(response);
					if (long.access_token) {
						return {
							accessToken: long.access_token,
							expiresIn: long.expires_in ?? 60 * 24 * 3600,
							shortLived: false,
						};
					}
				} catch {
					// tenta a próxima forma; o fallback abaixo cobre a falha total
				}
			}
			return {
				accessToken: short.access_token,
				expiresIn: 3600,
				shortLived: true,
			};
		},

		async refreshLongLivedToken(accessToken) {
			const url = new URL(`${graphBase}/refresh_access_token`);
			url.searchParams.set("grant_type", "ig_refresh_token");
			url.searchParams.set("access_token", accessToken);
			const result = await readGraph<{
				access_token: string;
				expires_in?: number;
			}>(await fetchFn(url));
			return {
				accessToken: result.access_token,
				expiresIn: result.expires_in ?? 60 * 24 * 3600,
				shortLived: false,
			};
		},

		async getProfile(accessToken) {
			const url = new URL(`${graphBase}/me`);
			url.searchParams.set(
				"fields",
				"user_id,username,name,profile_picture_url",
			);
			const profile = await graphFetch<{
				user_id: string | number;
				username: string;
				name?: string;
				profile_picture_url?: string;
			}>(url, accessToken);
			return {
				userId: String(profile.user_id),
				username: profile.username,
				name: profile.name ?? null,
				profilePictureUrl: profile.profile_picture_url ?? null,
			};
		},

		async getUserProfile(igsid, accessToken) {
			const url = new URL(`${graphBase}/${igsid}`);
			url.searchParams.set(
				"fields",
				"name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user",
			);
			const profile = await graphFetch<{
				id: string;
				name?: string;
				username?: string;
				profile_pic?: string;
				follower_count?: number;
				is_user_follow_business?: boolean;
				is_business_follow_user?: boolean;
			}>(url, accessToken);
			return {
				id: String(profile.id),
				name: profile.name ?? null,
				username: profile.username ?? null,
				profilePictureUrl: profile.profile_pic ?? null,
				followerCount: profile.follower_count ?? null,
				isFollower: profile.is_user_follow_business ?? null,
				isBusinessFollowUser: profile.is_business_follow_user ?? null,
			};
		},

		async subscribeWebhooks(igUserId, accessToken) {
			const url = new URL(`${graphBase}/${igUserId}/subscribed_apps`);
			url.searchParams.set("subscribed_fields", "comments,messages");
			const result = await graphFetch<{ success?: boolean }>(url, accessToken, {
				method: "POST",
			});
			return result.success === true;
		},

		sendDirectMessage(input) {
			return sendMessage({
				igUserId: input.igUserId,
				accessToken: input.accessToken,
				recipient: { id: input.recipientId },
				message: buildMessage(input),
			});
		},

		sendPrivateReply(input) {
			return sendMessage({
				igUserId: input.igUserId,
				accessToken: input.accessToken,
				recipient: { comment_id: input.commentId },
				message: buildMessage(input),
			});
		},

		sendDirectMediaMessage(input) {
			return sendMessage({
				igUserId: input.igUserId,
				accessToken: input.accessToken,
				recipient: { id: input.recipientId },
				message: {
					attachment: { type: input.mediaType, payload: { url: input.url } },
				},
			});
		},

		async sendPublicCommentReply(input) {
			const result = await graphFetch<{ id?: string }>(
				new URL(`${graphBase}/${input.commentId}/replies`),
				input.accessToken,
				{ method: "POST", body: JSON.stringify({ message: input.text }) },
			);
			return { id: result.id ?? null };
		},

		async sendReaction(input) {
			const result = await graphFetch<{ message_id?: string }>(
				new URL(`${graphBase}/${input.igUserId}/messages`),
				input.accessToken,
				{
					method: "POST",
					body: JSON.stringify({
						recipient: { id: input.recipientId },
						sender_action: "react",
						payload: {
							message_id: input.messageId,
							reaction: input.emoji,
						},
					}),
				},
			);
			return { messageId: result.message_id ?? null };
		},

		async listMedia(input) {
			type RawMedia = {
				id?: string | number;
				media_type?: string;
				media_url?: string;
				thumbnail_url?: string;
				caption?: string;
				permalink?: string;
				timestamp?: string;
			};
			const mediaUrl = new URL(`${graphBase}/${input.igUserId}/media`);
			mediaUrl.searchParams.set(
				"fields",
				"id,media_type,media_url,thumbnail_url,caption,permalink,timestamp",
			);
			mediaUrl.searchParams.set("limit", "50");
			const storiesUrl = new URL(`${graphBase}/${input.igUserId}/stories`);
			storiesUrl.searchParams.set(
				"fields",
				"id,media_type,media_url,thumbnail_url,caption,permalink,timestamp",
			);
			const [mediaResult, storiesResult] = await Promise.allSettled([
				graphFetch<{ data?: RawMedia[] }>(mediaUrl, input.accessToken),
				graphFetch<{ data?: RawMedia[] }>(storiesUrl, input.accessToken),
			]);
			if (
				mediaResult.status === "rejected" &&
				storiesResult.status === "rejected"
			) {
				throw mediaResult.reason instanceof Error
					? mediaResult.reason
					: new Error("Não consegui carregar posts, reels e stories");
			}
			const normalize = (
				item: RawMedia,
				isStory: boolean,
			): InstagramMediaItem | null =>
				item.id == null
					? null
					: {
							id: String(item.id),
							mediaType: isStory ? "STORIES" : (item.media_type ?? null),
							mediaUrl: item.media_url ?? null,
							thumbnailUrl: item.thumbnail_url ?? null,
							caption: item.caption ?? null,
							permalink: item.permalink ?? null,
							timestamp: item.timestamp ?? null,
							isStory,
						};
			const stories =
				storiesResult.status === "fulfilled"
					? (storiesResult.value.data ?? [])
							.map((item) => normalize(item, true))
							.filter((item): item is InstagramMediaItem => item != null)
					: [];
			const media =
				mediaResult.status === "fulfilled"
					? (mediaResult.value.data ?? [])
							.map((item) => normalize(item, false))
							.filter((item): item is InstagramMediaItem => item != null)
					: [];
			return [...stories, ...media];
		},

		async getSubscribedApps(input) {
			const result = await graphFetch<{
				data?: Array<Record<string, unknown>>;
			}>(
				new URL(`${graphBase}/${input.igUserId}/subscribed_apps`),
				input.accessToken,
			);
			return result.data ?? [];
		},

		async setPersistentMenu(input) {
			await graphFetch(
				new URL(`${graphBase}/${input.igUserId}/messenger_profile`),
				input.accessToken,
				{
					method: "POST",
					body: JSON.stringify({
						platform: "instagram",
						persistent_menu: [
							{
								locale: "default",
								composer_input_disabled: false,
								call_to_actions: input.items.map((item) =>
									item.type === "web_url"
										? {
												type: "web_url",
												title: item.title.slice(0, 30),
												url: item.url,
												webview_height_ratio: "full",
											}
										: {
												type: "postback",
												title: item.title.slice(0, 30),
												payload: item.payload,
											},
								),
							},
						],
					}),
				},
			);
		},

		async setIceBreakers(input) {
			await graphFetch(
				new URL(`${graphBase}/${input.igUserId}/messenger_profile`),
				input.accessToken,
				{
					method: "POST",
					body: JSON.stringify({
						platform: "instagram",
						ice_breakers: [
							{
								locale: "default",
								call_to_actions: input.items.slice(0, 4).map((item) => ({
									question: item.question.slice(0, 80),
									payload: item.payload,
								})),
							},
						],
					}),
				},
			);
		},

		async getMessengerProfile(input) {
			const url = new URL(`${graphBase}/${input.igUserId}/messenger_profile`);
			url.searchParams.set("fields", input.fields);
			const result = await graphFetch<{
				data?: Array<Record<string, unknown>>;
			}>(url, input.accessToken);
			return result.data ?? [];
		},

		async deleteMessengerProfile(input) {
			const url = new URL(`${graphBase}/${input.igUserId}/messenger_profile`);
			url.searchParams.set("fields", JSON.stringify([input.fields]));
			await graphFetch(url, input.accessToken, { method: "DELETE" });
		},

		async createMediaContainer(input) {
			const body: Record<string, unknown> = {
				caption: input.caption ?? "",
			};
			if (input.kind === "reel") {
				body.media_type = "REELS";
				body.video_url = input.mediaUrl;
				body.share_to_feed = true;
				if (input.coverUrl) body.cover_url = input.coverUrl;
			} else if (input.kind === "story-video") {
				body.media_type = "STORIES";
				body.video_url = input.mediaUrl;
			} else if (input.kind === "story-imagem") {
				body.media_type = "STORIES";
				body.image_url = input.mediaUrl;
			} else {
				body.image_url = input.mediaUrl;
			}
			const result = await graphFetch<{ id: string }>(
				new URL(`${graphBase}/${input.igUserId}/media`),
				input.accessToken,
				{ method: "POST", body: JSON.stringify(body) },
			);
			return { containerId: String(result.id) };
		},

		async createCarouselItemContainer(input) {
			const body: Record<string, unknown> = { is_carousel_item: true };
			if (input.item.type === "video") {
				body.media_type = "VIDEO";
				body.video_url = input.item.url;
				if (input.item.coverUrl) body.cover_url = input.item.coverUrl;
			} else {
				body.image_url = input.item.url;
			}
			const result = await graphFetch<{ id: string }>(
				new URL(`${graphBase}/${input.igUserId}/media`),
				input.accessToken,
				{ method: "POST", body: JSON.stringify(body) },
			);
			return { containerId: String(result.id) };
		},

		async createCarouselContainer(input) {
			const result = await graphFetch<{ id: string }>(
				new URL(`${graphBase}/${input.igUserId}/media`),
				input.accessToken,
				{
					method: "POST",
					body: JSON.stringify({
						media_type: "CAROUSEL",
						children: input.childrenIds.join(","),
						caption: input.caption ?? "",
					}),
				},
			);
			return { containerId: String(result.id) };
		},

		async getContainerStatus(input) {
			const url = new URL(`${graphBase}/${input.containerId}`);
			url.searchParams.set("fields", "id,status_code,status");
			const result = await graphFetch<{
				status_code?: string;
				status?: string;
			}>(url, input.accessToken);
			return {
				statusCode: result.status_code ?? null,
				status: result.status ?? null,
			};
		},

		async publishContainer(input) {
			const result = await graphFetch<{ id: string }>(
				new URL(`${graphBase}/${input.igUserId}/media_publish`),
				input.accessToken,
				{
					method: "POST",
					body: JSON.stringify({ creation_id: input.containerId }),
				},
			);
			return { mediaId: String(result.id) };
		},

		async getPublishedMedia(input) {
			const url = new URL(`${graphBase}/${input.mediaId}`);
			url.searchParams.set("fields", "id,permalink,media_type,timestamp");
			const result = await graphFetch<{ permalink?: string }>(
				url,
				input.accessToken,
			);
			return { permalink: result.permalink ?? null };
		},
	};
}
