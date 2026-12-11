import type { createDb } from "@whatsapp-flow/db";
import { instagramAccount } from "@whatsapp-flow/db/schema/instagram";
import { instagramPublication } from "@whatsapp-flow/db/schema/instagram-extras";
import { and, eq, lte } from "drizzle-orm";
import type {
	InstagramClient,
	InstagramPublishKind,
	InstagramPublishMediaItem,
} from "./client";
import { translateMetaError } from "./diagnostics";

/**
 * Publicação de conteúdo do Instagram (frente Instagram, item 8): feed,
 * reel, story (imagem/vídeo) e carrossel por URL pública de mídia.
 *
 * Fluxo da Meta: cria o contêiner (ou os filhos + contêiner do
 * carrossel), aguarda o processamento (status FINISHED) e publica.
 * Agendamento: a publicação fica `agendada` e um job da fila existente
 * (`instagram.publication`, enfileirado com runAt = horário) dispara a
 * publicação; uma varredura periódica no servidor também processa
 * vencidas, caso o job se perca. Cliente e espera injetáveis p/ testes.
 */

export const PUBLISH_KIND_LABELS: Record<InstagramPublishKind, string> = {
	feed: "Feed (imagem)",
	reel: "Reel (vídeo)",
	"story-imagem": "Story (imagem)",
	"story-video": "Story (vídeo)",
	carrossel: "Carrossel (2 a 10 mídias)",
};

export function validatePublicationInput(input: {
	kind: string;
	mediaItems: unknown;
	caption?: string | null;
}): { kind: InstagramPublishKind; mediaItems: InstagramPublishMediaItem[] } {
	const kinds: InstagramPublishKind[] = [
		"feed",
		"reel",
		"story-imagem",
		"story-video",
		"carrossel",
	];
	if (!kinds.includes(input.kind as InstagramPublishKind)) {
		throw new Error(
			"Tipo de publicação inválido: use feed, reel, story-imagem, story-video ou carrossel",
		);
	}
	const kind = input.kind as InstagramPublishKind;
	if (!Array.isArray(input.mediaItems) || !input.mediaItems.length) {
		throw new Error("Informe pelo menos uma URL pública de mídia");
	}
	const mediaItems: InstagramPublishMediaItem[] = input.mediaItems.map(
		(raw) => {
			const item = (raw ?? {}) as Record<string, unknown>;
			const url = String(item.url ?? "").trim();
			if (!/^https:\/\//i.test(url)) {
				throw new Error(
					"A mídia precisa ser uma URL pública https (a Meta baixa o arquivo dessa URL)",
				);
			}
			const type = item.type === "video" ? "video" : "image";
			const coverUrl = String(item.coverUrl ?? "").trim();
			return {
				type,
				url,
				coverUrl: /^https:\/\//i.test(coverUrl) ? coverUrl : null,
			};
		},
	);
	if (kind === "carrossel") {
		if (mediaItems.length < 2 || mediaItems.length > 10) {
			throw new Error("O carrossel precisa de 2 a 10 mídias");
		}
	} else if (mediaItems.length !== 1) {
		throw new Error("Este tipo de publicação aceita exatamente uma mídia");
	}
	const expectedType =
		kind === "reel" || kind === "story-video" ? "video" : "image";
	if (kind !== "carrossel" && mediaItems[0]?.type !== expectedType) {
		throw new Error(
			expectedType === "video"
				? "Este tipo de publicação precisa de um vídeo"
				: "Este tipo de publicação precisa de uma imagem",
		);
	}
	if ((input.caption ?? "").length > 2200) {
		throw new Error("A legenda aceita no máximo 2200 caracteres");
	}
	return { kind, mediaItems };
}

export type PublishResult = {
	mediaId: string;
	permalink: string | null;
	containerId: string;
};

/**
 * Publica agora (contêiner → aguarda FINISHED → publica → permalink).
 * `sleep`/`maxAttempts` injetáveis: vídeo pode levar minutos na Meta.
 */
export async function publishInstagramContent(input: {
	client: InstagramClient;
	igUserId: string;
	accessToken: string;
	kind: InstagramPublishKind;
	mediaItems: InstagramPublishMediaItem[];
	caption?: string | null;
	sleep?: (ms: number) => Promise<void>;
	maxAttempts?: number;
	pollIntervalMs?: number;
}): Promise<PublishResult> {
	const sleep =
		input.sleep ??
		((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
	const maxAttempts = input.maxAttempts ?? 30;
	const pollIntervalMs = input.pollIntervalMs ?? 5000;

	let containerId: string;
	if (input.kind === "carrossel") {
		const childrenIds: string[] = [];
		for (const item of input.mediaItems) {
			const child = await input.client.createCarouselItemContainer({
				igUserId: input.igUserId,
				accessToken: input.accessToken,
				item,
			});
			childrenIds.push(child.containerId);
		}
		const parent = await input.client.createCarouselContainer({
			igUserId: input.igUserId,
			accessToken: input.accessToken,
			childrenIds,
			caption: input.caption,
		});
		containerId = parent.containerId;
	} else {
		const item = input.mediaItems[0] as InstagramPublishMediaItem;
		const created = await input.client.createMediaContainer({
			igUserId: input.igUserId,
			accessToken: input.accessToken,
			kind: input.kind,
			mediaUrl: item.url,
			caption: input.caption,
			coverUrl: item.coverUrl,
		});
		containerId = created.containerId;
	}

	for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
		const status = await input.client.getContainerStatus({
			containerId,
			accessToken: input.accessToken,
		});
		if (status.statusCode === "FINISHED") break;
		if (status.statusCode === "ERROR" || status.statusCode === "EXPIRED") {
			throw new Error(
				`A Meta recusou a mídia (status ${status.statusCode}${status.status ? `: ${status.status}` : ""}). Confira formato, tamanho e se a URL é pública.`,
			);
		}
		if (attempt === maxAttempts - 1) {
			throw new Error(
				"A Meta ainda está processando a mídia. Tente publicar de novo em alguns minutos (o contêiner expira em 24h).",
			);
		}
		await sleep(pollIntervalMs);
	}

	const published = await input.client.publishContainer({
		igUserId: input.igUserId,
		accessToken: input.accessToken,
		containerId,
	});
	let permalink: string | null = null;
	try {
		permalink = (
			await input.client.getPublishedMedia({
				mediaId: published.mediaId,
				accessToken: input.accessToken,
			})
		).permalink;
	} catch {
		// Permalink é cosmético; a publicação já aconteceu.
	}
	return { mediaId: published.mediaId, permalink, containerId };
}

type Db = ReturnType<typeof createDb>;
export type PublicationRow = typeof instagramPublication.$inferSelect;

/**
 * Processa uma publicação agendada (job da fila ou varredura). Marca
 * publicando → publicada/erro. Devolve false se já foi processada.
 */
export async function processInstagramPublication(input: {
	db: Db;
	publicationId: string;
	client: InstagramClient;
	decryptToken: (account: { accessTokenEncrypted: string }) => string | null;
	sleep?: (ms: number) => Promise<void>;
}): Promise<boolean> {
	const [claimed] = await input.db
		.update(instagramPublication)
		.set({ status: "publicando", updatedAt: new Date() })
		.where(
			and(
				eq(instagramPublication.id, input.publicationId),
				eq(instagramPublication.status, "agendada"),
			),
		)
		.returning();
	if (!claimed) return false;
	try {
		const [account] = await input.db
			.select()
			.from(instagramAccount)
			.where(eq(instagramAccount.id, claimed.accountId))
			.limit(1);
		if (!account?.isActive) {
			throw new Error("Conta do Instagram desconectada");
		}
		const accessToken = input.decryptToken(account);
		if (!accessToken) throw new Error("Token da conta indisponível");
		const { kind, mediaItems } = validatePublicationInput({
			kind: claimed.kind,
			mediaItems: claimed.mediaItems,
			caption: claimed.caption,
		});
		const result = await publishInstagramContent({
			client: input.client,
			igUserId: account.igUserId,
			accessToken,
			kind,
			mediaItems,
			caption: claimed.caption,
			sleep: input.sleep,
		});
		await input.db
			.update(instagramPublication)
			.set({
				status: "publicada",
				publishedAt: new Date(),
				containerId: result.containerId,
				mediaId: result.mediaId,
				permalink: result.permalink,
				error: null,
				updatedAt: new Date(),
			})
			.where(eq(instagramPublication.id, claimed.id));
	} catch (error) {
		await input.db
			.update(instagramPublication)
			.set({
				status: "erro",
				error: translateMetaError(error),
				updatedAt: new Date(),
			})
			.where(eq(instagramPublication.id, claimed.id));
	}
	return true;
}

/** IDs de publicações agendadas vencidas (varredura de segurança). */
export async function listDuePublicationIds(
	db: Db,
	now = new Date(),
	limit = 20,
): Promise<string[]> {
	const rows = await db
		.select({ id: instagramPublication.id })
		.from(instagramPublication)
		.where(
			and(
				eq(instagramPublication.status, "agendada"),
				lte(instagramPublication.scheduledAt, now),
			),
		)
		.limit(limit);
	return rows.map((row) => row.id);
}
