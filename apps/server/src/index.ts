import { createHash, timingSafeEqual } from "node:crypto";
import { trpcServer } from "@hono/trpc-server";
import { getActiveOrganizationMembership } from "@whatsapp-flow/api/authorization/organization";
import {
	processCampaignDispatchJob,
	startCampaignOptOutListener,
	sweepStuckCampaigns,
} from "@whatsapp-flow/api/campaigns/jobs";
import {
	confirmUnsubscribe,
	renderUnsubscribeConfirmation,
} from "@whatsapp-flow/api/campaigns/unsubscribe";
import { createContext } from "@whatsapp-flow/api/context";
import { processDeviceResourceSyncJob } from "@whatsapp-flow/api/engine/device-resource-sync";
import {
	startFlowDispatcher,
	startScheduleDispatcher,
} from "@whatsapp-flow/api/engine/flow-dispatcher";
import {
	executeFlow,
	resumeWaitingSession,
} from "@whatsapp-flow/api/engine/flow-executor";
import {
	processFlowContinueJob,
	processFlowExecuteJob,
	processFlowPollResumeJob,
	processFlowResumeJob,
	processFlowWaitTimeoutJob,
	processFlowWaitWarningJob,
} from "@whatsapp-flow/api/engine/flow-jobs";
import {
	reconcileFlowSessions,
	startFlowSessionReconciler,
} from "@whatsapp-flow/api/engine/flow-reconciliation";
import { enrichInboundMedia } from "@whatsapp-flow/api/engine/inbound-media";
import {
	enqueueJob,
	releaseExpiredLeases,
	startJobWorker,
} from "@whatsapp-flow/api/engine/job-queue";
import { instagramEventJobIdempotencyKey } from "@whatsapp-flow/api/engine/job-types";
import {
	processWebhookDeliveryJob,
	startWebhookDispatcher,
} from "@whatsapp-flow/api/engine/webhook-dispatcher";
import { extractGroupSender } from "@whatsapp-flow/api/groups/manual";
import { processGroupBroadcast } from "@whatsapp-flow/api/groups/service";
import {
	processGroupScheduleDispatchJob,
	sweepDueGroupSchedules,
} from "@whatsapp-flow/api/grupos/jobs";
import { sincronizarGruposEComunidadesAoConectar } from "@whatsapp-flow/api/grupos/router-ajuda";
import {
	createGuardedInstagramClient,
	recordInstagramInbound,
} from "@whatsapp-flow/api/instagram/guard";
import {
	renderDataDeletionPage,
	renderPrivacyPage,
} from "@whatsapp-flow/api/instagram/public-pages";
import {
	listDuePublicationIds,
	processInstagramPublication,
} from "@whatsapp-flow/api/instagram/publishing";
import {
	completeInstagramOAuth,
	createInstagramClientFromEnv,
	createInstagramOAuthState,
	createInstagramStore,
	decryptInstagramToken,
	instagramContactJid,
	parseInstagramOAuthState,
	processInstagramEvent,
	refreshInstagramAccountToken,
	registerInstagramEvents,
} from "@whatsapp-flow/api/instagram/service";
import {
	parseInstagramWebhook,
	verifyInstagramChallenge,
	verifyInstagramSignature,
} from "@whatsapp-flow/api/instagram/webhook";
import {
	createGetfyStore,
	parseGetfyWebhook,
	processGetfyEvent,
	verifyGetfyToken,
} from "@whatsapp-flow/api/integrations/getfy";
import { logger as apiLogger } from "@whatsapp-flow/api/observability/logger";
import { renderMetrics } from "@whatsapp-flow/api/observability/metrics";
import { seedRbac } from "@whatsapp-flow/api/rbac";
import { appRouter } from "@whatsapp-flow/api/routers/index";
import { auth } from "@whatsapp-flow/auth";
import { createDb } from "@whatsapp-flow/db";
import { user } from "@whatsapp-flow/db/schema/auth";
import { channel, chatGroup } from "@whatsapp-flow/db/schema/contact";
import {
	device,
	flow,
	flowExecutionLog,
	flowSession,
	flowTriggerSecret,
} from "@whatsapp-flow/db/schema/device";
import { inboxMessage, inboxThread } from "@whatsapp-flow/db/schema/inbox";
import { instagramPublicPageSettings } from "@whatsapp-flow/db/schema/instagram-extras";
import { tenant } from "@whatsapp-flow/db/schema/tenant";
import { env } from "@whatsapp-flow/env/server";
import {
	isLocalStorageDriver,
	LocalStorageDriver,
	normalizeStorageKey,
	S3StorageDriver,
	storage,
	verifyLocalUploadGrant,
} from "@whatsapp-flow/storage";
import {
	connectionManager,
	deriveThreadKey,
	handleMetaWebhook,
	verifyMetaWebhookChallenge,
} from "@whatsapp-flow/whatsapp";
import { and, eq, isNotNull, or, sql } from "drizzle-orm";
import { Hono, type Context as HonoContext } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { streamSSE } from "hono/streaming";
import { clientIp, createRateLimiter } from "./rate-limit";
import {
	mergePrivateThreadsForContact,
	upsertPrivateContact,
} from "./whatsapp-identity";
import {
	persistSyncedContacts,
	persistSyncedGroups,
	persistSyncedNewsletters,
	upsertGroupParticipantSender,
} from "./whatsapp-persistence";

function validateProductionSecrets() {
	if (env.NODE_ENV !== "production") return;
	const key = env.SETTINGS_ENCRYPTION_KEY;
	if (!key) {
		throw new Error("SETTINGS_ENCRYPTION_KEY is required in production");
	}
	if (Buffer.from(key, "base64").length !== 32) {
		throw new Error(
			"SETTINGS_ENCRYPTION_KEY must be a base64-encoded 32-byte key in production",
		);
	}
}

validateProductionSecrets();

const app = new Hono();

async function requireActiveSession(c: HonoContext) {
	const session = await auth.api.getSession({ headers: c.req.raw.headers });
	if (!session) return { response: c.text("Unauthorized", 401) };

	const db = createDb();
	const [currentUser] = await db
		.select({ id: user.id, status: user.status })
		.from(user)
		.where(eq(user.id, session.user.id))
		.limit(1);
	if (!currentUser) return { response: c.text("Unauthorized", 401) };
	if (currentUser.status === "suspended") {
		return { response: c.text("Account suspended", 403) };
	}

	return { session, db };
}

app.use(logger());

// Rate limit das rotas públicas (webhooks/descadastro/páginas): sem isto,
// flood de POST forjado consumia CPU/banco e tentava token sem custo.
// Limites generosos para não atrapalhar Getfy/Meta legítimos.
const webhookRateLimiter = createRateLimiter({
	limit: 600,
	windowMs: 60_000,
});
const publicRateLimiter = createRateLimiter({ limit: 120, windowMs: 60_000 });
app.use(async (c, next) => {
	const path = c.req.path;
	const isWebhook =
		path.startsWith("/api/integracoes/") ||
		path.startsWith("/api/instagram/webhook") ||
		path.startsWith("/api/whatsapp/meta/webhook") ||
		path.startsWith("/api/flows/");
	const isPublic =
		path.startsWith("/api/campanhas/descadastrar") ||
		path.startsWith("/privacidade/") ||
		path.startsWith("/exclusao-de-dados/");
	if (isWebhook || isPublic) {
		const limiter = isWebhook ? webhookRateLimiter : publicRateLimiter;
		if (
			!limiter.allow(
				`${path.split("/").slice(0, 4).join("/")}:${clientIp(c.req.raw.headers)}`,
			)
		) {
			return c.text("Muitas requisições; tente de novo em instantes", 429);
		}
	}
	await next();
});
app.use(
	"/*",
	cors({
		origin: env.CORS_ORIGIN,
		allowMethods: ["GET", "POST", "PUT", "OPTIONS"],
		allowHeaders: ["Content-Type", "Authorization"],
		credentials: true,
	}),
);

app.on(["POST", "GET"], "/api/auth/*", (c) => auth.handler(c.req.raw));

app.use(
	"/trpc/*",
	trpcServer({
		router: appRouter,
		createContext: (_opts, context) => {
			return createContext({ context });
		},
		onError({ error, path, type }) {
			if (error.code !== "INTERNAL_SERVER_ERROR") return;

			const cause = error.cause instanceof Error ? error.cause : undefined;
			const causeCode = cause && "code" in cause ? cause.code : undefined;

			apiLogger.error("trpc.request.failed", {
				path,
				type,
				code: error.code,
				errorName: cause?.name ?? "UnknownError",
				errorMessage: cause?.message ?? "Unknown error",
				causeCode:
					typeof causeCode === "string" || typeof causeCode === "number"
						? causeCode
						: undefined,
			});
		},
	}),
);

function contentTypeWithoutParameters(value: string | undefined) {
	return value?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

function safeMediaContentType(value: unknown) {
	const mimeType = contentTypeWithoutParameters(
		typeof value === "string" ? value : undefined,
	);
	return /^[!#$%&'*+.^_`|~\w-]+\/[!#$%&'*+.^_`|~\w-]+$/.test(mimeType)
		? mimeType
		: "application/octet-stream";
}

function safeDownloadName(value: unknown) {
	const fallback = "media";
	if (typeof value !== "string") return fallback;
	const normalized = value.replace(/[\\/\r\n\0"]/g, "_").trim();
	return normalized.slice(0, 255) || fallback;
}

function inboundMediaStorage(raw: unknown) {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const media = (raw as Record<string, unknown>).media;
	if (!media || typeof media !== "object" || Array.isArray(media)) return null;
	const mediaRecord = media as Record<string, unknown>;
	const storageInfo = mediaRecord.storage;
	if (
		!storageInfo ||
		typeof storageInfo !== "object" ||
		Array.isArray(storageInfo)
	) {
		return null;
	}
	const storageRecord = storageInfo as Record<string, unknown>;
	if (
		(storageRecord.driver !== "local" && storageRecord.driver !== "s3") ||
		typeof storageRecord.key !== "string"
	) {
		return null;
	}
	try {
		const key = normalizeStorageKey(storageRecord.key);
		if (!key.startsWith("whatsapp/")) return null;
		return {
			driver: storageRecord.driver,
			key,
			mimeType: safeMediaContentType(mediaRecord.mimeType),
			fileName: safeDownloadName(mediaRecord.fileName),
		};
	} catch {
		return null;
	}
}

app.get("/api/media/public/:key{.+}", async (c) => {
	if (!isLocalStorageDriver() || !(storage instanceof LocalStorageDriver)) {
		return c.text("Local media is unavailable", 404);
	}
	const key = c.req.param("key");
	try {
		const safeKey = normalizeStorageKey(key);
		if (!safeKey.startsWith("media/")) return c.text("Not found", 404);
		const data = await storage.read(safeKey);
		return c.body(new Uint8Array(data), 200, {
			"Content-Type": "application/octet-stream",
		});
	} catch {
		return c.text("Not found", 404);
	}
});

app.get("/api/inbox/media/:messageId", async (c) => {
	const authResult = await requireActiveSession(c);
	if (authResult.response) return authResult.response;
	const [message] = await authResult.db
		.select({ raw: inboxMessage.raw })
		.from(inboxMessage)
		.innerJoin(inboxThread, eq(inboxMessage.threadId, inboxThread.id))
		.innerJoin(device, eq(inboxThread.deviceId, device.id))
		.where(
			and(
				eq(inboxMessage.id, c.req.param("messageId")),
				eq(device.userId, authResult.session.user.id),
			),
		)
		.limit(1);
	if (!message) return c.text("Not found", 404);
	const media = inboundMediaStorage(message.raw);
	if (!media) return c.text("Not found", 404);

	if (media.driver === "local") {
		if (!(storage instanceof LocalStorageDriver))
			return c.text("Not found", 404);
		try {
			const data = await storage.read(media.key);
			return c.body(new Uint8Array(data), 200, {
				"Content-Type": media.mimeType,
				"Content-Disposition": `attachment; filename="${media.fileName}"`,
			});
		} catch {
			return c.text("Not found", 404);
		}
	}
	if (!(storage instanceof S3StorageDriver)) return c.text("Not found", 404);
	return c.redirect(
		await storage.presignGet(media.key, 60, {
			fileName: media.fileName,
			contentType: media.mimeType,
		}),
		302,
	);
});

// Local-driver direct uploads require a short-lived grant bound to one user and key.
app.post("/api/uploads/local/:key{.+}", async (c) => {
	if (!isLocalStorageDriver() || !(storage instanceof LocalStorageDriver)) {
		return c.text("Local uploads are disabled", 404);
	}
	const authResult = await requireActiveSession(c);
	if (authResult.response) return authResult.response;
	const key = c.req.param("key");
	const contentType = contentTypeWithoutParameters(
		c.req.header("content-type"),
	);
	const grant = c.req.query("grant");
	if (!grant || !contentType) return c.text("Invalid upload grant", 400);
	const payload = verifyLocalUploadGrant(grant, env.AUTH_SECRET, {
		key,
		userId: authResult.session.user.id,
		mimeType: contentType,
	});
	if (!payload)
		return c.text("Invalid, expired, or unauthorized upload grant", 403);
	const contentLength = c.req.header("content-length");
	if (contentLength) {
		const length = Number(contentLength);
		if (!Number.isSafeInteger(length) || length < 0) {
			return c.text("Invalid Content-Length", 400);
		}
		if (length > payload.maxBytes)
			return c.text("Upload exceeds allowed size", 413);
	}
	try {
		const result = await storage.createFromStream(
			payload.key,
			c.req.raw.body,
			payload.maxBytes,
		);
		if (result.status === "conflict")
			return c.text("Upload key already exists", 409);
		if (result.status === "oversize")
			return c.text("Upload exceeds allowed size", 413);
		return c.json({ url: result.object.url, key: result.object.key });
	} catch {
		return c.text("Failed to store upload", 500);
	}
});

app.get("/api/whatsapp/meta/webhook", (c) => {
	const challenge = verifyMetaWebhookChallenge({
		mode: c.req.query("hub.mode"),
		verifyToken: c.req.query("hub.verify_token"),
		challenge: c.req.query("hub.challenge"),
	});

	return challenge ? c.text(challenge) : c.text("Forbidden", 403);
});

app.post("/api/whatsapp/meta/webhook", async (c) => {
	const rawBody = await c.req.text();
	try {
		await handleMetaWebhook({
			rawBody,
			signature: c.req.header("x-hub-signature-256") ?? null,
			emitDeviceMessage: (event) =>
				connectionManager.emit("device:message", event),
			emitInboxUpdated: (event) =>
				connectionManager.emit("inbox:updated", event),
		});
		return c.text("OK");
	} catch (error) {
		console.error("Failed to process Meta WhatsApp webhook", error);
		return c.text("Unauthorized", 401);
	}
});

app.post("/api/flows/:flowId/webhook", async (c) => {
	const flowId = c.req.param("flowId");
	const token = c.req.query("token") ?? c.req.header("x-webhook-token") ?? "";
	const db = createDb();
	const [webhookFlow] = await db
		.select({ flow, tokenHash: flowTriggerSecret.tokenHash })
		.from(flow)
		.innerJoin(flowTriggerSecret, eq(flowTriggerSecret.flowId, flow.id))
		.where(
			and(
				eq(flow.id, flowId),
				eq(flow.status, "active"),
				eq(flow.triggerType, "webhook"),
			),
		)
		.limit(1);

	if (!webhookFlow || !isValidWebhookToken(webhookFlow.tokenHash, token)) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const body = await c.req.json().catch(() => null);
	const contactNumber = normalizeWebhookContact(body);
	if (!contactNumber) {
		return c.json({ error: "contactNumber is required" }, 400);
	}

	const flowRow = webhookFlow.flow;
	void executeFlow(flowRow, contactNumber, stringifyWebhookText(body), {
		triggerSource: "webhook",
	})
		.then((result) => {
			if (result.status === "failed") {
				console.error("Webhook flow execution failed", {
					flowId: flowRow.id,
					deviceId: flowRow.deviceId,
					contactNumber,
					logId: result.logId,
					error: result.error,
				});
			}
		})
		.catch((error: unknown) => {
			console.error("Webhook flow execution rejected", {
				flowId: flowRow.id,
				deviceId: flowRow.deviceId,
				contactNumber,
				error,
			});
		});
	return c.json({ success: true });
});

/**
 * Webhook do checkout Getfy.
 *
 * URL para cadastrar no painel do Getfy (Integrações → Webhooks):
 *   POST https://<dominio-do-servidor>/api/integracoes/getfy/<tenantId>/webhook
 * Marque os eventos desejados (pix_gerado, pedido_pago etc.) e mapeie cada
 * evento para um fluxo na tela de Webhooks do CRM (seção "Integração Getfy").
 * Se o webhook do Getfy tiver token, ele chega como
 * "Authorization: Bearer <token>" e deve ser igual a GETFY_WEBHOOK_TOKEN.
 * Evento sem fluxo mapeado é registrado e respondido com 200, para não
 * quebrar o checkout; o mesmo pedido+evento reenviado não dispara de novo.
 */
app.post("/api/integracoes/getfy/:tenantId/webhook", async (c) => {
	if (
		!verifyGetfyToken({
			authorization: c.req.header("authorization"),
			headerToken: c.req.header("x-getfy-token"),
			configuredToken: env.GETFY_WEBHOOK_TOKEN,
		})
	) {
		return c.json({ ok: false, erro: "Token do webhook inválido" }, 401);
	}
	const body = await c.req.json().catch(() => null);
	const parsed = parseGetfyWebhook(body);
	if (!parsed.ok) {
		return c.json({ ok: false, erro: parsed.error }, 400);
	}
	try {
		const result = await processGetfyEvent({
			tenantId: c.req.param("tenantId"),
			parsed: parsed.parsed,
			store: createGetfyStore(createDb()),
			runFlow: async ({ mapping, parsed: event }) => {
				// Sem telefone (carrinho de sessão sem telefone): execução
				// só por e-mail — blocos de WhatsApp são ignorados e o
				// fluxo segue (e-mail/tags). Identidade = e-mail.
				const semTelefone = !event.telefone;
				const execution = await executeFlow(
					mapping.flowRow,
					event.telefone,
					`Evento do Getfy: ${event.eventLabel}`,
					{
						triggerSource: "getfy",
						variables: semTelefone
							? { ...event.variables, _sem_whatsapp: "1" }
							: event.variables,
						...(semTelefone && event.email
							? { contactKey: `email:${event.email}` }
							: {}),
					},
				);
				return { status: execution.status, error: execution.error };
			},
		});
		return c.json({
			ok: true,
			evento: parsed.parsed.event,
			pedido_id: parsed.parsed.orderId,
			resultado: result.resultado,
			detalhe: result.detalhe ?? null,
		});
	} catch (error) {
		// Erro nosso: 500 faz o Getfy tentar de novo, e o registro com
		// status "erro" permite reprocessar na nova entrega.
		console.error("Falha ao processar webhook do Getfy", error);
		return c.json(
			{ ok: false, erro: "Erro interno ao processar o evento" },
			500,
		);
	}
});

/**
 * Instagram (login do Instagram / Graph API). Ver docs/INSTAGRAM.md.
 * - GET /api/instagram/oauth/start?tenantId=... (logado, dono da organização)
 * - GET /api/instagram/oauth/callback (redirect URI cadastrada na Meta)
 * - GET/POST /api/instagram/webhook (verificação + eventos de comentário/DM)
 * O POST responde rápido: registra o evento (idempotência) e enfileira o
 * processamento na fila de jobs do Postgres.
 */
function instagramRedirectUri() {
	return (
		env.INSTAGRAM_REDIRECT_URI ??
		`${env.AUTH_URL.replace(/\/$/, "")}/api/instagram/oauth/callback`
	);
}

app.get("/api/instagram/oauth/start", async (c) => {
	const tenantId = c.req.query("tenantId");
	if (!tenantId) return c.text("tenantId é obrigatório", 400);
	const authResult = await requireActiveSession(c);
	if (authResult.response) return authResult.response;
	const { db, session } = authResult;
	const membership = await getActiveOrganizationMembership(
		db,
		tenantId,
		session.user.id,
	);
	if (!membership) return c.text("Organização não encontrada", 404);
	if (membership.role !== "owner") {
		return c.text("Só o dono da organização pode conectar o Instagram", 403);
	}
	if (!membership.organization.slug) {
		return c.text("Organização sem slug configurado", 500);
	}
	try {
		const state = createInstagramOAuthState(
			{
				tenantId,
				userId: session.user.id,
				organizationSlug: membership.organization.slug,
			},
			env.AUTH_SECRET,
		);
		const url = createInstagramClientFromEnv().buildAuthorizeUrl({
			redirectUri: instagramRedirectUri(),
			state,
		});
		return c.redirect(url);
	} catch (error) {
		return c.text(
			error instanceof Error ? error.message : "Instagram não configurado",
			503,
		);
	}
});

app.get("/api/instagram/oauth/callback", async (c) => {
	const state = parseInstagramOAuthState(c.req.query("state"), env.AUTH_SECRET);
	const webBase = (env.PUBLIC_BASE_URL ?? env.CORS_ORIGIN).replace(/\/$/, "");
	const backTo = (params: string) =>
		state
			? `${webBase}/dashboard/${state.organizationSlug}/instagram?${params}`
			: `${webBase}/dashboard?${params}`;
	const oauthError = c.req.query("error_description") ?? c.req.query("error");
	if (oauthError) {
		return c.redirect(
			backTo(`instagram=erro&mensagem=${encodeURIComponent(oauthError)}`),
		);
	}
	const code = c.req.query("code");
	// Se há sessão no navegador, ela precisa ser a de quem iniciou a
	// conexão (state assinado). Sem sessão (cookie não veio no redirect),
	// o state assinado de 10min continua sendo a prova.
	if (state) {
		const session = await auth.api
			.getSession({ headers: c.req.raw.headers })
			.catch(() => null);
		if (session && session.user.id !== state.userId) {
			return c.redirect(
				backTo(
					`instagram=erro&mensagem=${encodeURIComponent("A sessão atual é de outro usuário; entre com a conta que iniciou a conexão e tente de novo")}`,
				),
			);
		}
	}
	if (!state || !code) {
		return c.redirect(
			backTo(
				`instagram=erro&mensagem=${encodeURIComponent("Retorno do Instagram inválido ou expirado; tente conectar de novo")}`,
			),
		);
	}
	try {
		await completeInstagramOAuth({
			store: createInstagramStore(createDb()),
			client: createInstagramClientFromEnv(),
			code,
			redirectUri: instagramRedirectUri(),
			tenantId: state.tenantId,
			userId: state.userId,
		});
		return c.redirect(backTo("instagram=conectado"));
	} catch (error) {
		const message =
			error instanceof Error
				? error.message
				: "Erro desconhecido ao conectar o Instagram";
		console.error("Falha no callback OAuth do Instagram", message);
		return c.redirect(
			backTo(`instagram=erro&mensagem=${encodeURIComponent(message)}`),
		);
	}
});

/**
 * Descadastro de campanhas de e-mail (público, token assinado).
 * GET mostra a confirmação; POST confirma (formulário ou one-click
 * RFC 8058 do cabeçalho List-Unsubscribe-Post).
 */
app.get("/api/campanhas/descadastrar", (c) => {
	const result = renderUnsubscribeConfirmation(c.req.query("token") ?? "");
	return c.html(result.html, result.status);
});

app.post("/api/campanhas/descadastrar", async (c) => {
	let token = c.req.query("token") ?? "";
	if (!token) {
		const form = await c.req.formData().catch(() => null);
		const value = form?.get("token");
		if (typeof value === "string") token = value;
	}
	const result = await confirmUnsubscribe(createDb(), token);
	return c.html(result.html, result.status);
});

app.get("/api/instagram/webhook", (c) => {
	const challenge = verifyInstagramChallenge({
		mode: c.req.query("hub.mode"),
		verifyToken: c.req.query("hub.verify_token"),
		challenge: c.req.query("hub.challenge"),
		configuredToken: env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN,
	});
	return challenge ? c.text(challenge) : c.text("Proibido", 403);
});

app.post("/api/instagram/webhook", async (c) => {
	const rawBody = await c.req.text();
	if (
		!verifyInstagramSignature({
			rawBody,
			signature: c.req.header("x-hub-signature-256"),
			appSecret: env.INSTAGRAM_APP_SECRET,
		})
	) {
		return c.json({ ok: false, erro: "Assinatura inválida" }, 401);
	}
	let body: unknown;
	try {
		body = JSON.parse(rawBody);
	} catch {
		return c.json({ ok: false, erro: "JSON inválido" }, 400);
	}
	try {
		const events = parseInstagramWebhook(body);
		const { newEventIds, duplicates } = await registerInstagramEvents({
			store: createInstagramStore(createDb()),
			events,
		});
		for (const eventId of newEventIds) {
			await enqueueJob({
				kind: "instagram.event",
				payload: { eventId },
				idempotencyKey: instagramEventJobIdempotencyKey(eventId),
			});
		}
		return c.json({
			ok: true,
			recebidos: events.length,
			novos: newEventIds.length,
			duplicados: duplicates,
		});
	} catch (error) {
		console.error("Falha ao registrar webhook do Instagram", error);
		return c.json({ ok: false, erro: "Erro interno" }, 500);
	}
});

async function processInstagramEventJob(eventId: string) {
	const store = createInstagramStore(db);
	await processInstagramEvent({
		store,
		eventId,
		client: createInstagramClientFromEnv(),
		recordInboundMessage: async ({ account, event, contactId, username }) => {
			if (!event.igsid) return;
			await recordInstagramInbound(db, {
				deviceId: account.deviceId,
				igsid: event.igsid,
				contactId,
				username,
				eventType: event.eventType,
				text: event.text,
				providerMessageId: event.messageId,
			});
		},
		sendSystemDm: async ({ account, igsid, contactId, text }) => {
			const accessToken = decryptInstagramToken(account);
			if (!accessToken) return;
			await createGuardedInstagramClient({
				db,
				base: createInstagramClientFromEnv(),
				accountId: account.id,
				deviceId: account.deviceId,
				igsid,
				contactId,
				kind: "sistema",
			}).sendDirectMessage({
				igUserId: account.igUserId,
				recipientId: igsid,
				accessToken,
				text,
			});
		},
		runFlow: async ({ flowRow, event, variables }) => {
			const execution = await executeFlow(flowRow, null, event.text, {
				triggerSource: "instagram",
				replyJid: event.igsid ? instagramContactJid(event.igsid) : undefined,
				contactKey: event.igsid
					? `jid:${instagramContactJid(event.igsid)}`
					: undefined,
				variables,
			});
			return {
				status: execution.status,
				logId: execution.logId,
				error: execution.error,
			};
		},
		resumeSession: async ({ account, event }) => {
			if (!event.igsid) return false;
			const result = await resumeWaitingSession(
				account.deviceId,
				"",
				event.payload ?? event.text,
				instagramContactJid(event.igsid),
				undefined,
				undefined,
				event.messageId,
			);
			return result !== null;
		},
	});
}

/** Renova tokens de longa duração que vencem em até 10 dias. */
async function refreshInstagramTokens() {
	const store = createInstagramStore(db);
	const accounts = await store.listAccountsNeedingTokenRefresh(
		new Date(Date.now() + 10 * 24 * 3600 * 1000),
	);
	for (const account of accounts) {
		try {
			await refreshInstagramAccountToken({
				store,
				client: createInstagramClientFromEnv(),
				account,
			});
		} catch (error) {
			console.error(
				`Falha ao renovar token do Instagram @${account.username}`,
				error instanceof Error ? error.message : error,
			);
		}
	}
}

// SSE endpoint: real-time device events (QR code + status)
app.get("/api/devices/:deviceId/events", async (c) => {
	const deviceId = c.req.param("deviceId");
	const tenantId = c.req.query("tenantId");
	if (!tenantId) return c.text("tenantId is required", 400);

	// Verify active session (SSE carries cookies)
	const authResult = await requireActiveSession(c);
	if (authResult.response) return authResult.response;

	const { db, session } = authResult;
	const membership = await getActiveOrganizationMembership(
		db,
		tenantId,
		session.user.id,
	);
	if (!membership) return c.text("Not Found", 404);

	const [owned] = await db
		.select({ id: device.id })
		.from(device)
		.where(and(eq(device.id, deviceId), eq(device.tenantId, tenantId)))
		.limit(1);
	if (!owned) return c.text("Not Found", 404);

	return streamSSE(c, async (stream) => {
		const startedAt = Date.now();
		const onQr = (ev: { deviceId: string; qr: string }) => {
			if (ev.deviceId === deviceId) {
				stream.writeSSE({ data: JSON.stringify({ type: "qr", qr: ev.qr }) });
			}
		};

		const onStatus = (ev: {
			deviceId: string;
			status: string;
			phoneNumber?: string;
		}) => {
			if (ev.deviceId === deviceId) {
				stream.writeSSE({
					data: JSON.stringify({
						type: "status",
						status: ev.status,
						phoneNumber: ev.phoneNumber,
					}),
				});
			}
		};

		connectionManager.on("device:qr", onQr);
		connectionManager.on("device:status", onStatus);

		// Send current state immediately
		const conn = connectionManager.getConnection(deviceId);
		if (conn?.qrCode) {
			stream.writeSSE({
				data: JSON.stringify({ type: "qr", qr: conn.qrCode }),
			});
		}
		stream.writeSSE({
			data: JSON.stringify({
				type: "status",
				status: conn?.status ?? "disconnected",
			}),
		});

		const ping = setInterval(() => {
			stream.writeSSE({ data: JSON.stringify({ type: "ping" }) });
		}, 30_000);

		stream.onAbort(() => {
			connectionManager.off("device:qr", onQr);
			connectionManager.off("device:status", onStatus);
			clearInterval(ping);
			apiLogger.info("sse.device_stream.aborted", {
				deviceId,
				durationMs: Date.now() - startedAt,
			});
		});

		// Wait indefinitely until client disconnects
		await new Promise<void>((resolve) => {
			stream.onAbort(() => resolve());
		});
	});
});

async function isTenantFlowLogEvent(
	db: ReturnType<typeof createDb>,
	tenantId: string,
	event: { logId: string; flowId: string; deviceId: string },
) {
	const [record] = await db
		.select({ id: flowExecutionLog.id })
		.from(flowExecutionLog)
		.innerJoin(flow, eq(flowExecutionLog.flowId, flow.id))
		.innerJoin(device, eq(flowExecutionLog.deviceId, device.id))
		.where(
			and(
				eq(flowExecutionLog.id, event.logId),
				eq(flowExecutionLog.flowId, event.flowId),
				eq(flowExecutionLog.deviceId, event.deviceId),
				eq(flow.tenantId, tenantId),
				eq(device.tenantId, tenantId),
			),
		)
		.limit(1);
	return Boolean(record);
}

async function isTenantFlowSessionEvent(
	db: ReturnType<typeof createDb>,
	tenantId: string,
	event: {
		sessionId: string;
		flowId: string;
		deviceId: string;
		executionLogId: string;
	},
) {
	const [record] = await db
		.select({ id: flowSession.id })
		.from(flowSession)
		.innerJoin(
			flowExecutionLog,
			eq(flowSession.executionLogId, flowExecutionLog.id),
		)
		.innerJoin(flow, eq(flowSession.flowId, flow.id))
		.innerJoin(device, eq(flowSession.deviceId, device.id))
		.where(
			and(
				eq(flowSession.id, event.sessionId),
				eq(flowSession.flowId, event.flowId),
				eq(flowSession.deviceId, event.deviceId),
				eq(flowSession.executionLogId, event.executionLogId),
				eq(flowExecutionLog.flowId, event.flowId),
				eq(flowExecutionLog.deviceId, event.deviceId),
				eq(flow.tenantId, tenantId),
				eq(device.tenantId, tenantId),
			),
		)
		.limit(1);
	return Boolean(record);
}

// Global SSE endpoint: all device events for an active organization
app.get("/api/events", async (c) => {
	const tenantId = c.req.query("tenantId");
	if (!tenantId) return c.text("tenantId is required", 400);

	const authResult = await requireActiveSession(c);
	if (authResult.response) return authResult.response;

	const { db, session } = authResult;
	const membership = await getActiveOrganizationMembership(
		db,
		tenantId,
		session.user.id,
	);
	if (!membership) return c.text("Not Found", 404);

	const userDevices = await db
		.select({ id: device.id })
		.from(device)
		.where(eq(device.tenantId, tenantId));

	const deviceIds = new Set(userDevices.map((d) => d.id));

	return streamSSE(c, async (stream) => {
		const onQr = (ev: { deviceId: string; qr: string }) => {
			if (deviceIds.has(ev.deviceId)) {
				stream.writeSSE({
					data: JSON.stringify({
						type: "qr",
						deviceId: ev.deviceId,
						qr: ev.qr,
					}),
				});
			}
		};

		const onStatus = (ev: {
			deviceId: string;
			status: string;
			phoneNumber?: string;
		}) => {
			if (deviceIds.has(ev.deviceId)) {
				stream.writeSSE({
					data: JSON.stringify({
						type: "status",
						deviceId: ev.deviceId,
						status: ev.status,
						phoneNumber: ev.phoneNumber,
					}),
				});
			}
		};

		const onInboxUpdated = (ev: { deviceId: string; threadId?: string }) => {
			if (deviceIds.has(ev.deviceId)) {
				stream.writeSSE({
					data: JSON.stringify({
						type: "inbox:message",
						deviceId: ev.deviceId,
						threadId: ev.threadId,
					}),
				});
			}
		};

		const onFlowLogUpdated = (ev: {
			logId: string;
			flowId: string;
			deviceId: string;
		}) => {
			void isTenantFlowLogEvent(db, tenantId, ev)
				.then((isAuthorized) => {
					if (!isAuthorized) return;
					stream.writeSSE({
						data: JSON.stringify({
							type: "flow:log:updated",
							logId: ev.logId,
							flowId: ev.flowId,
							deviceId: ev.deviceId,
						}),
					});
				})
				.catch(() => undefined);
		};

		const onFlowSessionUpdated = (ev: {
			sessionId: string;
			flowId: string;
			deviceId: string;
			executionLogId: string;
			contactNumber: string | null;
			contactKey: string;
			status: string;
		}) => {
			void isTenantFlowSessionEvent(db, tenantId, ev)
				.then((isAuthorized) => {
					if (!isAuthorized) return;
					stream.writeSSE({
						data: JSON.stringify({
							type: "flow:session:updated",
							sessionId: ev.sessionId,
							flowId: ev.flowId,
							deviceId: ev.deviceId,
							executionLogId: ev.executionLogId,
							contactNumber: ev.contactNumber,
							contactKey: ev.contactKey,
							status: ev.status,
						}),
					});
				})
				.catch(() => undefined);
		};

		connectionManager.on("device:qr", onQr);
		connectionManager.on("device:status", onStatus);
		connectionManager.on("inbox:updated", onInboxUpdated);
		connectionManager.on("flow:log:updated", onFlowLogUpdated);
		connectionManager.on("flow:session:updated", onFlowSessionUpdated);

		const ping = setInterval(() => {
			stream.writeSSE({ data: JSON.stringify({ type: "ping" }) });
		}, 30_000);

		stream.onAbort(() => {
			connectionManager.off("device:qr", onQr);
			connectionManager.off("device:status", onStatus);
			connectionManager.off("inbox:updated", onInboxUpdated);
			connectionManager.off("flow:log:updated", onFlowLogUpdated);
			connectionManager.off("flow:session:updated", onFlowSessionUpdated);
			clearInterval(ping);
		});

		await new Promise<void>((resolve) => {
			stream.onAbort(() => resolve());
		});
	});
});

app.get("/metrics", (c) => {
	if (env.NODE_ENV === "production") {
		if (!env.METRICS_TOKEN)
			return c.text("Metrics token is not configured", 503);
		const authorization = c.req.header("authorization") ?? "";
		const token = authorization.startsWith("Bearer ")
			? authorization.slice("Bearer ".length)
			: "";
		if (!safeEqual(token, env.METRICS_TOKEN))
			return c.text("Unauthorized", 401);
	}

	return c.text(renderMetrics(), 200, {
		"content-type": "text/plain; version=0.0.4; charset=utf-8",
	});
});

/**
 * Páginas públicas de privacidade e exclusão de dados (URLs exigidas
 * pela Meta para o app). Aceitam o id ou o slug da organização; nome e
 * contato são configuráveis na tela do Instagram.
 */
async function publicPageInfo(orgRef: string) {
	const db = createDb();
	const [org] = await db
		.select({ id: tenant.id, name: tenant.name })
		.from(tenant)
		.where(or(eq(tenant.id, orgRef), eq(tenant.slug, orgRef)))
		.limit(1);
	if (!org) return null;
	const [settings] = await db
		.select()
		.from(instagramPublicPageSettings)
		.where(eq(instagramPublicPageSettings.tenantId, org.id))
		.limit(1);
	return {
		displayName: settings?.displayName?.trim() || org.name,
		contactEmail: settings?.contactEmail ?? null,
		privacyExtra: settings?.privacyExtra ?? null,
	};
}

app.get("/privacidade/:org", async (c) => {
	const info = await publicPageInfo(c.req.param("org"));
	if (!info) return c.text("Organização não encontrada", 404);
	return c.html(renderPrivacyPage(info));
});

app.get("/exclusao-de-dados/:org", async (c) => {
	const info = await publicPageInfo(c.req.param("org"));
	if (!info) return c.text("Organização não encontrada", 404);
	return c.html(renderDataDeletionPage(info));
});

app.get("/", (c) => {
	return c.text("OK");
});

const db = createDb();
void seedRbac(db).catch((error) => {
	console.error("Failed to seed RBAC", error);
});

// Persist incoming WhatsApp messages to contacts/groups + inbox
connectionManager.on("device:message", async (ev) => {
	try {
		const { deviceId, contact, message } = ev;
		if (
			contact.jid === "status@broadcast" ||
			message.messageKey?.remoteJid === "status@broadcast"
		) {
			return;
		}

		if (message.inboxReservation) {
			const { messageId, threadId } = message.inboxReservation;
			const mediaResult = await enrichInboundMedia({
				inboxMessageId: messageId,
				deviceId,
				provider: ev.provider ?? "baileys",
				providerMessageId: message.providerMessageId,
				messageType: message.type,
				raw: message.raw,
			});
			const raw = mediaResult.raw ?? message.raw;
			await db
				.update(inboxMessage)
				.set({ raw, updatedAt: new Date() })
				.where(
					and(
						eq(inboxMessage.id, messageId),
						eq(inboxMessage.threadId, threadId),
					),
				);
			connectionManager.emit("inbox:updated", { deviceId, threadId });
			connectionManager.emit("device:message-persisted", {
				...ev,
				message: { ...message, raw },
				inboxMessageId: messageId,
				threadId,
			});
			return;
		}

		let chatType: "private" | "group" | "channel" | "broadcast" = "private";
		if (contact.jid.endsWith("@g.us")) {
			chatType = "group";
		} else if (contact.jid.endsWith("@newsletter")) {
			chatType = "channel";
		} else if (contact.jid.endsWith("@broadcast")) {
			chatType = "broadcast";
		}
		const now = new Date();
		let contactId: string | null = null;
		let contactIdentityKey: string | null = null;
		let contactNumber: string | null = null;
		let contactName: string | null = contact.name ?? null;
		let groupId: string | null = null;
		let channelId: string | null = null;

		if (chatType === "private") {
			const savedContact = await upsertPrivateContact(db, {
				deviceId,
				jid: contact.jid,
				number: contact.number,
				lid: contact.lid,
				username: contact.username,
				identityKey: contact.identityKey,
				name: contact.name,
				pushName: contact.name,
				providerContactId: contact.providerContactId,
				source: "message",
			});
			contactId = savedContact?.id ?? null;
			contactIdentityKey = savedContact?.identityKey ?? null;
			contactNumber = savedContact?.phoneNumber ?? null;
			contactName = savedContact?.name ?? contact.name ?? null;
			if (savedContact) {
				await mergePrivateThreadsForContact(db, {
					deviceId,
					contactId: savedContact.id,
					identityKey: savedContact.identityKey,
					jid: contact.jid,
					phoneNumber: savedContact.phoneNumber,
					lid: savedContact.lid,
					name: savedContact.name,
					now,
				});
			}
		} else if (chatType === "group") {
			const groupSubject = ev.group?.name ?? contact.jid;
			const [savedGroup] = await db
				.insert(chatGroup)
				.values({
					id: crypto.randomUUID(),
					deviceId,
					jid: contact.jid,
					subject: groupSubject,
					source: "sync",
				})
				.onConflictDoUpdate({
					target: [chatGroup.deviceId, chatGroup.jid],
					set: {
						subject: groupSubject === contact.jid ? undefined : groupSubject,
						updatedAt: now,
					},
				})
				.returning({ id: chatGroup.id });
			groupId = savedGroup?.id ?? null;
		} else if (chatType === "channel") {
			const [savedChannel] = await db
				.insert(channel)
				.values({
					id: crypto.randomUUID(),
					deviceId,
					jid: contact.jid,
					name: contact.name ?? contact.jid,
					source: "sync",
				})
				.onConflictDoUpdate({
					target: [channel.deviceId, channel.jid],
					set: {
						name: contact.name ?? contact.jid,
						updatedAt: now,
					},
				})
				.returning({ id: channel.id });
			channelId = savedChannel?.id ?? null;
		}

		if (chatType === "group" && groupId) {
			await upsertGroupParticipantSender(
				groupId,
				ev.sender?.jid ?? message.messageKey?.participant,
				now,
			);
		}

		const threadKey = deriveThreadKey({
			chatType,
			chatJid: contact.jid,
			contactIdentityKey,
			groupJid: chatType === "group" ? contact.jid : null,
			channelJid: chatType === "channel" ? contact.jid : null,
		});

		const [savedThread] = await db
			.insert(inboxThread)
			.values({
				id: crypto.randomUUID(),
				deviceId,
				chatType,
				threadKey,
				chatJid: contact.jid,
				contactId,
				groupId,
				channelId,
				groupJid: chatType === "group" ? contact.jid : null,
				channelJid: chatType === "channel" ? contact.jid : null,
				contactNumber: chatType === "private" ? contactNumber : null,
				contactName,
				lastMessageText: message.text ?? `[${message.type}]`,
				lastMessageAt: now,
				unreadCount: 0,
			})
			.onConflictDoUpdate({
				target: [inboxThread.deviceId, inboxThread.threadKey],
				set: {
					chatType,
					chatJid: contact.jid,
					contactId,
					groupId,
					channelId,
					groupJid: chatType === "group" ? contact.jid : null,
					channelJid: chatType === "channel" ? contact.jid : null,
					contactNumber: chatType === "private" ? contactNumber : null,
					contactName,
				},
			})
			.returning({ id: inboxThread.id });

		const threadId = savedThread?.id;

		if (!threadId) return;

		const [insertedMessage] = await db
			.insert(inboxMessage)
			.values({
				id: crypto.randomUUID(),
				threadId,
				direction: "inbound",
				origin: "contato",
				messageType: message.type,
				text: message.text ?? null,
				providerMessageId: message.providerMessageId ?? null,
				deliveryStatus: "received",
				// Frente B: quem escreveu no grupo (participante), para a
				// conversa do grupo identificar o remetente de cada mensagem.
				...(chatType === "group"
					? (() => {
							const sender = extractGroupSender(ev);
							return {
								groupSenderJid: sender.jid,
								groupSenderName: sender.name,
								groupSenderPhone: sender.phone,
							};
						})()
					: {}),
				raw: message.raw,
			})
			.onConflictDoNothing()
			.returning({ id: inboxMessage.id });

		if (!insertedMessage) {
			console.info("Duplicate inbound WhatsApp message ignored", {
				deviceId,
				threadId,
				providerMessageId: message.providerMessageId,
			});
			return;
		}

		await db
			.update(inboxThread)
			.set({
				lastMessageText: message.text ?? `[${message.type}]`,
				lastMessageAt: now,
				unreadCount: sql`${inboxThread.unreadCount} + 1`,
				updatedAt: now,
			})
			.where(eq(inboxThread.id, threadId));

		const mediaResult = await enrichInboundMedia({
			inboxMessageId: insertedMessage.id,
			deviceId,
			provider: ev.provider ?? "baileys",
			providerMessageId: message.providerMessageId,
			messageType: message.type,
			raw: message.raw,
		});
		const raw = mediaResult.raw ?? message.raw;
		await db
			.update(inboxMessage)
			.set({ raw, updatedAt: new Date() })
			.where(eq(inboxMessage.id, insertedMessage.id));
		connectionManager.emit("inbox:updated", { deviceId, threadId });
		connectionManager.emit("device:message-persisted", {
			...ev,
			message: { ...message, raw },
			inboxMessageId: insertedMessage.id,
			threadId,
		});
	} catch (err) {
		console.error("Failed to persist inbox message", err);
	}
});

connectionManager.on("device:contacts", async (ev) => {
	try {
		await persistSyncedContacts(ev);
	} catch (err) {
		console.error("Failed to persist contacts sync", err);
	}
});

connectionManager.on("device:groups", async (ev) => {
	try {
		await persistSyncedGroups(ev);
	} catch (err) {
		console.error("Failed to persist groups sync", err);
	}
	// Comunidades/subgrupos/metadados também ao conectar (só QR/Baileys);
	// falha isolada: a sincronização manual continua disponível na tela.
	try {
		await sincronizarGruposEComunidadesAoConectar(db, ev.deviceId);
	} catch (err) {
		console.error("Failed to sync communities on connect", err);
	}
});

connectionManager.on("device:channels", async (ev) => {
	try {
		await persistSyncedNewsletters({
			deviceId: ev.deviceId,
			newsletters: ev.channels,
		});
	} catch (err) {
		console.error("Failed to persist channels sync", err);
	}
});

async function reconnectDevices() {
	const reconnectable = await db
		.select({ id: device.id })
		.from(device)
		.where(
			and(
				eq(device.provider, "baileys"),
				or(eq(device.status, "connected"), isNotNull(device.sessionData)),
			),
		);

	for (const d of reconnectable) {
		void connectionManager.connect(d.id);
	}
}

function normalizeWebhookContact(body: unknown) {
	if (!body || typeof body !== "object") return "";
	const value =
		"contactNumber" in body
			? body.contactNumber
			: "phoneNumber" in body
				? body.phoneNumber
				: "number" in body
					? body.number
					: null;
	return typeof value === "string" ? value.replace(/[^\d]/g, "") : "";
}

function stringifyWebhookText(body: unknown) {
	if (!body || typeof body !== "object") return "";
	if ("text" in body && typeof body.text === "string") return body.text;
	if ("message" in body && typeof body.message === "string")
		return body.message;
	return JSON.stringify(body);
}

function safeEqual(value: string, expected: string) {
	const valueBuffer = Buffer.from(value);
	const expectedBuffer = Buffer.from(expected);
	if (valueBuffer.length !== expectedBuffer.length) return false;
	return timingSafeEqual(valueBuffer, expectedBuffer);
}

function isValidWebhookToken(tokenHash: string, token: string) {
	if (!tokenHash || !token) return false;
	return safeEqual(createHash("sha256").update(token).digest("hex"), tokenHash);
}

async function startBackgroundServices() {
	await releaseExpiredLeases(db);
	await reconcileFlowSessions({ db });
	startFlowDispatcher();
	startCampaignOptOutListener(db);
	startScheduleDispatcher();
	startWebhookDispatcher();
	startFlowSessionReconciler({ db });
	startJobWorker({
		db,
		handlers: {
			"device.resource_sync": (job) =>
				processDeviceResourceSyncJob(
					job,
					{
						persistContacts: persistSyncedContacts,
						persistGroups: persistSyncedGroups,
						persistNewsletters: persistSyncedNewsletters,
					},
					db,
				),
			"flow.continue": (job) => processFlowContinueJob(job.payload),
			"flow.execute": (job) => processFlowExecuteJob(job.payload),
			"flow.resume": (job) => processFlowResumeJob(job),
			"flow.poll_resume": (job) => processFlowPollResumeJob(job),
			"flow.wait_timeout": (job) => processFlowWaitTimeoutJob(job.payload),
			"flow.wait_warning": (job) => processFlowWaitWarningJob(job.payload),
			"webhook.deliver": (job) => processWebhookDeliveryJob(job.payload),
			"instagram.event": (job) => processInstagramEventJob(job.payload.eventId),
			"instagram.publication": async (job) => {
				await processInstagramPublication({
					db,
					publicationId: job.payload.publicationId,
					client: createInstagramClientFromEnv(),
					decryptToken: decryptInstagramToken,
				});
			},
			"campaign.dispatch": (job) =>
				processCampaignDispatchJob(db, job.payload.campaignId).then(
					() => undefined,
				),
			"group.broadcast": async (job) => {
				await processGroupBroadcast(db, job.payload.broadcastId);
			},
			"group_schedule.dispatch": (job) =>
				processGroupScheduleDispatchJob(db, job.payload.scheduleId).then(
					() => undefined,
				),
		},
	});
	void refreshInstagramTokens().catch(() => undefined);
	setInterval(
		() => void refreshInstagramTokens().catch(() => undefined),
		12 * 3600 * 1000,
	).unref?.();
	// Varredura de segurança das publicações agendadas (o caminho normal
	// é o job instagram.publication enfileirado para o horário).
	const sweepPublications = async () => {
		for (const publicationId of await listDuePublicationIds(db)) {
			await processInstagramPublication({
				db,
				publicationId,
				client: createInstagramClientFromEnv(),
				decryptToken: decryptInstagramToken,
			});
		}
	};
	void sweepPublications().catch(() => undefined);
	setInterval(
		() => void sweepPublications().catch(() => undefined),
		5 * 60 * 1000,
	).unref?.();
	// Varredura de segurança dos agendamentos de grupo vencidos (o caminho
	// normal é o job group_schedule.dispatch enfileirado para o horário;
	// a chave de idempotência por horário evita execução duplicada).
	const sweepGroupSchedules = async () => {
		await sweepDueGroupSchedules(db);
	};
	void sweepGroupSchedules().catch(() => undefined);
	setInterval(
		() => void sweepGroupSchedules().catch(() => undefined),
		60 * 1000,
	).unref?.();
	// Varredura de campanhas travadas (cadeia de jobs quebrada).
	const sweepCampaigns = async () => {
		await sweepStuckCampaigns(db);
	};
	void sweepCampaigns().catch(() => undefined);
	setInterval(
		() => void sweepCampaigns().catch(() => undefined),
		60 * 1000,
	).unref?.();
	await reconnectDevices();
}

void startBackgroundServices().catch((error) => {
	console.error("Failed to start background services", error);
});

export default app;
