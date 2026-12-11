import type { InstagramButton, InstagramClient } from "./client";

/**
 * Blocos do Instagram no canvas do fluxo (paridade com o editor do UaiFlow):
 * - `ig-send-dm`: Enviar DM — texto com botão de link ou resposta rápida
 *   opcional (dm do UaiFlow). No comentário, a primeira sai como resposta
 *   privada; as seguintes como DM normal.
 * - `ig-private-reply`: Responder no privado (privateReply) — resposta
 *   privada ao comentário; se já usada ou sem comentário, DM normal (mesma
 *   regra do executor antigo).
 * - `ig-reply-comment`: Responder comentário (commentReply) — pública, 1 texto.
 * - `ig-public-reply`: Resposta pública com rotação (publicReply) — lista de
 *   textos, modo fixo (primeiro) ou aleatório, como no UaiFlow.
 * - `ig-button-message`: Botão/link/payload (buttonMessage) — até 3 botões
 *   de link (web_url) e/ou payload (postback). Botão de payload ramifica:
 *   o fluxo aguarda o toque e segue pela saída daquela opção.
 * - `ig-quick-replies`: Respostas rápidas (quickReplies) — texto + até 13
 *   respostas rápidas; ramifica conforme a resposta tocada (no UaiFlow o
 *   bloco só anexava as respostas à DM anterior, sem ramificar).
 * - `ig-link`: Link (link) — texto + botão de link.
 * - `ig-send-media`: Enviar mídia na DM (mediaMessage) — imagem/GIF/áudio/
 *   vídeo por URL pública (GIF sai como imagem, como no executor antigo).
 * - `ig-send-reaction`: Enviar reação (reaction) — emoji na última DM
 *   recebida. No UaiFlow o bloco existia no editor mas o executor nunca o
 *   executava; aqui funciona de verdade.
 * - `ig-follower-condition`: Segue o perfil? (condition) — saídas sim/não,
 *   com portão de seguidor opcional: para quem não segue, envia a mensagem
 *   com os botões "Seguir Agora" (link do perfil) e "Já Segui" (postback),
 *   aguarda o toque e confere de novo.
 * - `ig-connect-flow`: Conectar automação (automationLink) — pula para outro
 *   fluxo da mesma conta; executado pelo motor (flow-executor), não aqui.
 *
 * Equivalentes que já existiam e não foram duplicados: palavra-chave =
 * gatilho do Instagram; condição genérica = bloco Condição; esperar/lembrete
 * = bloco Aguardar (delay, agora com fixo/aleatório e unidade) + Enviar DM;
 * adicionar etiqueta = bloco Adicionar tag; finalizar = bloco Fim.
 *
 * A lógica recebe o cliente Graph injetável para testar sem rede.
 */

export const INSTAGRAM_NODE_TYPES = [
	"ig-send-dm",
	"ig-private-reply",
	"ig-reply-comment",
	"ig-public-reply",
	"ig-button-message",
	"ig-quick-replies",
	"ig-link",
	"ig-send-media",
	"ig-send-reaction",
	"ig-follower-condition",
] as const;

export type InstagramNodeType = (typeof INSTAGRAM_NODE_TYPES)[number];

/** Conectar automação: tratado pelo motor, fora de INSTAGRAM_NODE_TYPES. */
export const IG_CONNECT_FLOW_TYPE = "ig-connect-flow";

export function isInstagramNodeType(type: string): type is InstagramNodeType {
	return (INSTAGRAM_NODE_TYPES as readonly string[]).includes(type);
}

/** Payload do botão "Já Segui" do portão de seguidor. */
export const IG_FOLLOW_CHECK_PAYLOAD_PREFIX = "ig_follow_check:";

export function buildFollowCheckPayload(nodeId: string) {
	return `${IG_FOLLOW_CHECK_PAYLOAD_PREFIX}${nodeId}`;
}

export const IG_GATE_DEFAULT_FOLLOW_LABEL = "🔗 Seguir Agora";
export const IG_GATE_DEFAULT_CONFIRM_LABEL = "✅ Já Segui";

/** Contexto do canal Instagram durante a execução (vai nas variáveis). */
export type InstagramExecutionContext = {
	accountId: string;
	/** Conta conectada (remetente). */
	igUserId: string;
	/** IGSID do contato. */
	igsid: string;
	/** Comentário que disparou o fluxo, quando houver. */
	commentId: string | null;
	/** Já usou a resposta privada deste comentário nesta execução. */
	privateReplyUsed: boolean;
	/** ID da última DM recebida (para reação), quando houver. */
	lastMessageId?: string | null;
};

export type InstagramNodeResult = {
	ok: boolean;
	output?: string;
	error?: string;
	/** true quando este bloco consumiu a resposta privada do comentário. */
	usedPrivateReply?: boolean;
	/** Saída da condição de seguidor. */
	branch?: "true" | "false";
	/** true quando o bloco aguarda resposta (botão/resposta rápida/portão). */
	waitingReply?: boolean;
};

type RenderFn = (text: string) => string;

function text(data: Record<string, unknown>, key: string, render: RenderFn) {
	return render(String(data[key] ?? "")).trim();
}

function rawText(data: Record<string, unknown>, key: string) {
	return String(data[key] ?? "").trim();
}

export type IgButtonConfig = {
	id: string;
	title: string;
	kind: "web_url" | "postback";
	url: string;
	payload: string;
};

/** Lê igButtons do bloco, descartando itens inválidos. */
export function parseIgButtons(
	data: Record<string, unknown>,
): IgButtonConfig[] {
	if (!Array.isArray(data.igButtons)) return [];
	const buttons: IgButtonConfig[] = [];
	for (const [index, value] of data.igButtons.entries()) {
		if (!value || typeof value !== "object") continue;
		const item = value as Record<string, unknown>;
		const kind = item.kind === "postback" ? "postback" : "web_url";
		const title = String(item.title ?? "").trim();
		const url = String(item.url ?? "").trim();
		const payload = String(item.payload ?? "").trim();
		if (!title) continue;
		if (kind === "web_url" && !url) continue;
		if (kind === "postback" && !payload) continue;
		buttons.push({
			id: String(item.id ?? `btn_${index + 1}`),
			title,
			kind,
			url,
			payload,
		});
		if (buttons.length >= 3) break;
	}
	return buttons;
}

export type IgQuickReplyConfig = { id: string; title: string; payload: string };

/** Lê igQuickReplies do bloco, descartando itens inválidos (máx. 13). */
export function parseIgQuickReplies(
	data: Record<string, unknown>,
): IgQuickReplyConfig[] {
	if (!Array.isArray(data.igQuickReplies)) return [];
	const replies: IgQuickReplyConfig[] = [];
	for (const [index, value] of data.igQuickReplies.entries()) {
		if (!value || typeof value !== "object") continue;
		const item = value as Record<string, unknown>;
		const title = String(item.title ?? "").trim();
		const payload = String(item.payload ?? "").trim() || title;
		if (!title || !payload) continue;
		replies.push({ id: String(item.id ?? `qr_${index + 1}`), title, payload });
		if (replies.length >= 13) break;
	}
	return replies;
}

/**
 * Opções que ramificam o fluxo conforme a resposta da pessoa. O `id` é o
 * payload que a Meta devolve no webhook (postback/quick-reply), e a saída
 * no canvas é `option:<id>` — mesmo mecanismo dos blocos interativos do
 * WhatsApp. Botão de link não ramifica (não gera webhook).
 */
export function getInstagramBranchOptions(
	type: string,
	data: Record<string, unknown>,
	nodeId = "",
): Array<{ id: string; text: string }> {
	if (type === "ig-button-message") {
		return parseIgButtons(data)
			.filter((button) => button.kind === "postback")
			.map((button) => ({ id: button.payload, text: button.title }));
	}
	if (type === "ig-quick-replies") {
		return parseIgQuickReplies(data).map((reply) => ({
			id: reply.payload,
			text: reply.title,
		}));
	}
	if (type === "ig-follower-condition" && rawText(data, "igGateText")) {
		return [
			{
				id: buildFollowCheckPayload(nodeId),
				text:
					rawText(data, "igGateConfirmLabel") || IG_GATE_DEFAULT_CONFIRM_LABEL,
			},
		];
	}
	return [];
}

/** Escolhe a resposta pública: fixa = primeira; aleatória = rotação. */
export function pickPublicReply(
	texts: string[],
	mode: string,
	random: () => number = Math.random,
): string {
	const replies = texts.map((item) => item.trim()).filter(Boolean);
	if (!replies.length) return "";
	if (mode !== "random") return replies[0] as string;
	return replies[Math.floor(random() * replies.length)] as string;
}

export async function executeInstagramNode(input: {
	type: InstagramNodeType;
	data: Record<string, unknown>;
	context: InstagramExecutionContext | null;
	accessToken: string | null;
	client: InstagramClient;
	render: RenderFn;
	/** ID do bloco no canvas (payload do portão de seguidor). */
	nodeId?: string;
	random?: () => number;
}): Promise<InstagramNodeResult> {
	const { context, accessToken, client, render, data } = input;
	if (!context) {
		return {
			ok: false,
			error:
				"Este bloco do Instagram só funciona em fluxo disparado pelo Instagram (comentário, DM ou story)",
		};
	}
	if (!accessToken) {
		return {
			ok: false,
			error: "Conta do Instagram desconectada ou token indisponível",
		};
	}

	/**
	 * Envia como resposta privada ao comentário quando ainda dá (é assim que
	 * a Meta abre a conversa; 1 por comentário); senão, DM normal.
	 */
	async function sendPrivateOrDm(message: {
		text: string;
		buttons?: InstagramButton[] | null;
		quickReplies?: Array<{ title: string; payload: string }> | null;
	}): Promise<{ usedPrivateReply: boolean }> {
		if (context?.commentId && !context.privateReplyUsed) {
			await client.sendPrivateReply({
				igUserId: context.igUserId,
				commentId: context.commentId,
				accessToken: accessToken as string,
				...message,
			});
			return { usedPrivateReply: true };
		}
		await client.sendDirectMessage({
			igUserId: (context as InstagramExecutionContext).igUserId,
			recipientId: (context as InstagramExecutionContext).igsid,
			accessToken: accessToken as string,
			...message,
		});
		return { usedPrivateReply: false };
	}

	try {
		switch (input.type) {
			case "ig-send-dm": {
				const message = text(data, "igText", render);
				if (!message) {
					return { ok: false, error: "O bloco Enviar DM precisa do texto" };
				}
				const buttonLabel = text(data, "igButtonLabel", render);
				const buttonUrl = text(data, "igButtonUrl", render);
				const quickReplyLabel = text(data, "igQuickReplyLabel", render);
				const buttons =
					buttonLabel && buttonUrl
						? [{ type: "web_url" as const, title: buttonLabel, url: buttonUrl }]
						: null;
				const quickReplies =
					!buttons && quickReplyLabel
						? [{ title: quickReplyLabel, payload: quickReplyLabel }]
						: null;
				const mode = String(data.igDmMode ?? "auto");
				if (mode === "private_reply" && !context.commentId) {
					return {
						ok: false,
						error:
							"Resposta privada precisa de um comentário: use este modo só em fluxo de comentário",
					};
				}
				if (mode === "dm" || !context.commentId || context.privateReplyUsed) {
					await client.sendDirectMessage({
						igUserId: context.igUserId,
						recipientId: context.igsid,
						accessToken,
						text: message,
						buttons,
						quickReplies,
					});
					return { ok: true, output: "dm-instagram:enviada" };
				}
				await client.sendPrivateReply({
					igUserId: context.igUserId,
					commentId: context.commentId,
					accessToken,
					text: message,
					buttons,
					quickReplies,
				});
				return {
					ok: true,
					output: "dm-instagram:resposta-privada",
					usedPrivateReply: true,
				};
			}
			case "ig-private-reply": {
				const message = text(data, "igText", render);
				if (!message) {
					return {
						ok: false,
						error: "O bloco Responder no privado precisa do texto",
					};
				}
				const sent = await sendPrivateOrDm({ text: message });
				return {
					ok: true,
					output: sent.usedPrivateReply
						? "resposta-privada:enviada"
						: "resposta-privada:dm",
					usedPrivateReply: sent.usedPrivateReply,
				};
			}
			case "ig-reply-comment": {
				const message = text(data, "igText", render);
				if (!message) {
					return {
						ok: false,
						error: "O bloco Responder comentário precisa do texto",
					};
				}
				if (!context.commentId) {
					return {
						ok: false,
						error:
							"Este bloco só funciona em fluxo disparado por comentário no Instagram",
					};
				}
				await client.sendPublicCommentReply({
					commentId: context.commentId,
					accessToken,
					text: message,
				});
				return { ok: true, output: "comentario-instagram:respondido" };
			}
			case "ig-public-reply": {
				const texts = Array.isArray(data.igPublicReplies)
					? data.igPublicReplies.map((item) => render(String(item ?? "")))
					: [text(data, "igText", render)];
				const message = pickPublicReply(
					texts,
					String(data.igPublicReplyMode ?? "random"),
					input.random,
				);
				if (!message) {
					return {
						ok: false,
						error: "O bloco Resposta pública precisa de pelo menos um texto",
					};
				}
				if (!context.commentId) {
					return {
						ok: false,
						error:
							"Este bloco só funciona em fluxo disparado por comentário no Instagram",
					};
				}
				await client.sendPublicCommentReply({
					commentId: context.commentId,
					accessToken,
					text: message,
				});
				return {
					ok: true,
					output: `resposta-publica:${String(data.igPublicReplyMode ?? "random")}`,
				};
			}
			case "ig-button-message": {
				const message = text(data, "igText", render);
				if (!message) {
					return {
						ok: false,
						error: "O bloco Botão/link/payload precisa do texto",
					};
				}
				const configured = parseIgButtons(data);
				if (!configured.length) {
					return {
						ok: false,
						error:
							"O bloco Botão/link/payload precisa de pelo menos um botão válido (link com URL ou payload)",
					};
				}
				const buttons: InstagramButton[] = configured.map((button) =>
					button.kind === "web_url"
						? {
								type: "web_url" as const,
								title: render(button.title).trim(),
								url: render(button.url).trim(),
							}
						: {
								type: "postback" as const,
								title: render(button.title).trim(),
								payload: button.payload,
							},
				);
				const sent = await sendPrivateOrDm({ text: message, buttons });
				const waitingReply = configured.some(
					(button) => button.kind === "postback",
				);
				return {
					ok: true,
					output: waitingReply
						? "botoes-instagram:aguardando-resposta"
						: "botoes-instagram:enviados",
					usedPrivateReply: sent.usedPrivateReply,
					waitingReply,
				};
			}
			case "ig-quick-replies": {
				const message = text(data, "igText", render);
				if (!message) {
					return {
						ok: false,
						error: "O bloco Respostas rápidas precisa do texto",
					};
				}
				const replies = parseIgQuickReplies(data);
				if (!replies.length) {
					return {
						ok: false,
						error:
							"O bloco Respostas rápidas precisa de pelo menos uma resposta",
					};
				}
				const sent = await sendPrivateOrDm({
					text: message,
					quickReplies: replies.map((reply) => ({
						title: render(reply.title).trim(),
						payload: reply.payload,
					})),
				});
				return {
					ok: true,
					output: "respostas-rapidas:aguardando-resposta",
					usedPrivateReply: sent.usedPrivateReply,
					waitingReply: true,
				};
			}
			case "ig-link": {
				const message = text(data, "igText", render);
				const buttonLabel = text(data, "igButtonLabel", render);
				const buttonUrl = text(data, "igButtonUrl", render);
				if (!message || !buttonLabel || !buttonUrl) {
					return {
						ok: false,
						error: "O bloco Link precisa de texto, rótulo do botão e URL",
					};
				}
				const sent = await sendPrivateOrDm({
					text: message,
					buttons: [
						{ type: "web_url" as const, title: buttonLabel, url: buttonUrl },
					],
				});
				return {
					ok: true,
					output: "link-instagram:enviado",
					usedPrivateReply: sent.usedPrivateReply,
				};
			}
			case "ig-send-media": {
				const url = text(data, "igMediaUrl", render);
				if (!url) {
					return { ok: false, error: "O bloco de mídia precisa da URL" };
				}
				// GIF sai como imagem (a Meta não tem attachment gif; era assim
				// no executor do UaiFlow).
				const mediaType =
					data.igMediaType === "audio" || data.igMediaType === "video"
						? data.igMediaType
						: "image";
				const caption = text(data, "igText", render);
				if (caption) {
					await client.sendDirectMessage({
						igUserId: context.igUserId,
						recipientId: context.igsid,
						accessToken,
						text: caption,
					});
				}
				await client.sendDirectMediaMessage({
					igUserId: context.igUserId,
					recipientId: context.igsid,
					accessToken,
					mediaType,
					url,
				});
				return { ok: true, output: `midia-instagram:${mediaType}` };
			}
			case "ig-send-reaction": {
				const emoji = rawText(data, "igReactionEmoji") || "❤️";
				if (!context.lastMessageId) {
					return {
						ok: false,
						error:
							"Enviar reação precisa de uma DM recebida para reagir (não funciona em fluxo de comentário)",
					};
				}
				await client.sendReaction({
					igUserId: context.igUserId,
					recipientId: context.igsid,
					accessToken,
					messageId: context.lastMessageId,
					emoji,
				});
				return { ok: true, output: `reacao-instagram:${emoji}` };
			}
			case "ig-follower-condition": {
				const profile = await client.getUserProfile(context.igsid, accessToken);
				const isFollower = profile.isFollower === true;
				if (isFollower) {
					return {
						ok: true,
						output: "segue-perfil=sim",
						branch: "true",
					};
				}
				const gateText = text(data, "igGateText", render);
				if (!gateText) {
					return {
						ok: true,
						output: "segue-perfil=nao",
						branch: "false",
					};
				}
				// Portão de seguidor: Seguir Agora (link) + Já Segui (postback).
				// O fluxo aguarda o "Já Segui" e este bloco confere de novo.
				const followUrl =
					text(data, "igGateFollowUrl", render) ||
					render("{{perfil_conta_url}}").trim();
				const buttons: InstagramButton[] = [
					...(followUrl
						? [
								{
									type: "web_url" as const,
									title:
										text(data, "igGateFollowLabel", render) ||
										IG_GATE_DEFAULT_FOLLOW_LABEL,
									url: followUrl,
								},
							]
						: []),
					{
						type: "postback" as const,
						title:
							text(data, "igGateConfirmLabel", render) ||
							IG_GATE_DEFAULT_CONFIRM_LABEL,
						payload: buildFollowCheckPayload(input.nodeId ?? ""),
					},
				];
				const sent = await sendPrivateOrDm({ text: gateText, buttons });
				return {
					ok: true,
					output: "segue-perfil=nao:portao-enviado",
					branch: "false",
					usedPrivateReply: sent.usedPrivateReply,
					waitingReply: true,
				};
			}
		}
	} catch (error) {
		return {
			ok: false,
			error:
				error instanceof Error
					? error.message
					: "Erro desconhecido no bloco do Instagram",
		};
	}
}
