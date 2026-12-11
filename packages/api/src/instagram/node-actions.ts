import type { InstagramClient } from "./client";

/**
 * Blocos do Instagram no canvas do fluxo:
 * - `ig-send-dm`: Enviar DM (Instagram) — texto com botão de link/postback
 *   ou resposta rápida opcional. No contexto de comentário, a primeira DM
 *   sai como resposta privada ao comentário (é assim que a Meta abre a
 *   conversa); as seguintes vão como DM normal. Equivale aos blocos
 *   dm/privateReply/buttonMessage/link/quickReplies do UaiFlow.
 * - `ig-reply-comment`: Responder comentário (Instagram) — resposta pública.
 * - `ig-send-media`: Enviar mídia na DM (imagem/áudio/vídeo por URL).
 * - `ig-follower-condition`: Condição "segue o perfil?" (gate de seguidor do
 *   UaiFlow), saídas sim/não.
 *
 * Follow-up/lembrete do UaiFlow = bloco Aguardar (delay) + Enviar DM, que já
 * existem no motor. A lógica aqui recebe o cliente Graph injetável para
 * testar sem rede.
 */

export const INSTAGRAM_NODE_TYPES = [
	"ig-send-dm",
	"ig-reply-comment",
	"ig-send-media",
	"ig-follower-condition",
] as const;

export type InstagramNodeType = (typeof INSTAGRAM_NODE_TYPES)[number];

export function isInstagramNodeType(type: string): type is InstagramNodeType {
	return (INSTAGRAM_NODE_TYPES as readonly string[]).includes(type);
}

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
};

export type InstagramNodeResult = {
	ok: boolean;
	output?: string;
	error?: string;
	/** true quando este bloco consumiu a resposta privada do comentário. */
	usedPrivateReply?: boolean;
	/** Saída da condição de seguidor. */
	branch?: "true" | "false";
};

type RenderFn = (text: string) => string;

function text(data: Record<string, unknown>, key: string, render: RenderFn) {
	return render(String(data[key] ?? "")).trim();
}

export async function executeInstagramNode(input: {
	type: InstagramNodeType;
	data: Record<string, unknown>;
	context: InstagramExecutionContext | null;
	accessToken: string | null;
	client: InstagramClient;
	render: RenderFn;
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
				const usePrivateReply =
					mode !== "dm" &&
					Boolean(context.commentId) &&
					!context.privateReplyUsed;
				if (mode === "private_reply" && !context.commentId) {
					return {
						ok: false,
						error:
							"Resposta privada precisa de um comentário: use este modo só em fluxo de comentário",
					};
				}
				if (usePrivateReply && context.commentId) {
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
			case "ig-send-media": {
				const url = text(data, "igMediaUrl", render);
				if (!url) {
					return { ok: false, error: "O bloco de mídia precisa da URL" };
				}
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
			case "ig-follower-condition": {
				const profile = await client.getUserProfile(context.igsid, accessToken);
				const isFollower = profile.isFollower === true;
				return {
					ok: true,
					output: `segue-perfil=${isFollower ? "sim" : "nao"}`,
					branch: isFollower ? "true" : "false",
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
