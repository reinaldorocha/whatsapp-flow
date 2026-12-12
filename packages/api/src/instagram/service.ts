import { createHmac, timingSafeEqual } from "node:crypto";
import { decryptSecret, encryptSecret } from "@whatsapp-flow/auth/crypto";
import type { createDb } from "@whatsapp-flow/db";
import { contact, contactTag, tag } from "@whatsapp-flow/db/schema/contact";
import { device, flow } from "@whatsapp-flow/db/schema/device";
import {
	instagramAccount,
	instagramContact,
	instagramEvent,
} from "@whatsapp-flow/db/schema/instagram";
import { env } from "@whatsapp-flow/env/server";
import { and, desc, eq, inArray, lt, ne, or, sql } from "drizzle-orm";
import {
	createInstagramClient,
	type InstagramClient,
	type InstagramProfile,
	type InstagramToken,
} from "./client";
import type { ContactPause } from "./pause";
import { getActiveContactPause, isPauseActive } from "./pause";
import {
	type InstagramAccountSettings,
	loadInstagramSettings,
	matchOptWord,
} from "./settings";
import {
	matchesInstagramTrigger,
	type ParsedInstagramEvent,
	parseInstagramTriggerConfig,
} from "./webhook";

/**
 * Serviço do módulo Instagram: contas conectadas, contatos, eventos e o
 * disparo dos fluxos. A lógica de processamento recebe dependências
 * injetáveis (store, cliente Graph, executar fluxo, retomar sessão) para
 * testar sem banco nem rede; `createInstagramStore` é a implementação
 * Drizzle/Postgres puro (sem Supabase).
 */

export type InstagramAccountRow = typeof instagramAccount.$inferSelect;
export type InstagramEventRow = typeof instagramEvent.$inferSelect;
export type FlowRow = typeof flow.$inferSelect;

export type InstagramContactResult = {
	instagramContactId: string;
	contactId: string;
	optOut: boolean;
	/** Último fluxo disparado p/ este contato (re-disparo estilo UaiFlow). */
	lastFlowId?: string | null;
	/** Segue a conta, quando já conferido alguma vez. */
	isFollower?: boolean | null;
};

export interface InstagramStore {
	findAccountByIgUserId(igUserId: string): Promise<InstagramAccountRow | null>;
	findAccountById(id: string): Promise<InstagramAccountRow | null>;
	/** Insere o evento se a chave de idempotência for nova. */
	insertEventIfNew(input: {
		accountId: string | null;
		event: ParsedInstagramEvent;
	}): Promise<{ id: string; isNew: boolean }>;
	getEvent(id: string): Promise<InstagramEventRow | null>;
	/**
	 * Reserva o evento para processamento (recebido -> processando) de
	 * forma atômica; false = outro worker/retry já pegou. Opcional para
	 * fakes antigos; a implementação Drizzle sempre fornece. Sem claim,
	 * retry do job após falha no meio reprocessava e duplicava a DM.
	 */
	claimEvent?(id: string): Promise<boolean>;
	updateEvent(
		id: string,
		patch: Partial<{
			status: string;
			resultDetail: string | null;
			flowId: string | null;
			executionLogId: string | null;
			accountId: string | null;
		}>,
	): Promise<void>;
	upsertContact(input: {
		account: InstagramAccountRow;
		igsid: string;
		username: string | null;
		name?: string | null;
		profilePictureUrl?: string | null;
		isFollower?: boolean | null;
		lastFlowId?: string | null;
	}): Promise<InstagramContactResult>;
	setOptOut(input: {
		accountId: string;
		igsid: string;
		optOut: boolean;
	}): Promise<void>;
	listActiveInstagramFlows(deviceId: string): Promise<FlowRow[]>;
	/** Nomes das tags do contato IG (filtro "gatilho por tag"). */
	listContactTagNames(input: {
		deviceId: string;
		igsid: string;
	}): Promise<string[]>;
	saveConnectedAccount(input: {
		tenantId: string;
		userId: string;
		profile: InstagramProfile;
		accessTokenEncrypted: string;
		tokenExpiresAt: Date;
		webhookSubscribedAt: Date | null;
	}): Promise<InstagramAccountRow>;
	disconnectAccount(accountId: string): Promise<void>;
	updateAccountToken(input: {
		accountId: string;
		accessTokenEncrypted: string;
		tokenExpiresAt: Date;
	}): Promise<void>;
	listAccountsNeedingTokenRefresh(before: Date): Promise<InstagramAccountRow[]>;
	/**
	 * Vincula o contato IG a um contato de outro canal da mesma organização
	 * (por e-mail ou telefone) e funde as tags dos dois lados.
	 */
	linkUnifiedContact(input: {
		instagramContactId: string;
		tenantId: string;
		email?: string | null;
		phone?: string | null;
	}): Promise<{ unifiedContactId: string } | null>;
	/**
	 * Configurações da conta (fluxo padrão, opt-in/opt-out, menu).
	 * Opcional para fakes antigos; a implementação Drizzle fornece.
	 */
	getAccountSettings?(
		accountId: string,
	): Promise<InstagramAccountSettings | null>;
	/** Pausa humana ativa do contato unificado, se houver. */
	getActivePause?(contactId: string): Promise<ContactPause | null>;
}

export function instagramContactJid(igsid: string) {
	return `${igsid}@instagram`;
}
export function instagramContactKey(igsid: string) {
	return `jid:${instagramContactJid(igsid)}`;
}

export function createInstagramClientFromEnv(): InstagramClient {
	return createInstagramClient({
		appId: env.INSTAGRAM_APP_ID,
		appSecret: env.INSTAGRAM_APP_SECRET,
		apiVersion: env.INSTAGRAM_GRAPH_API_VERSION,
	});
}

export function decryptInstagramToken(
	account: Pick<InstagramAccountRow, "accessTokenEncrypted">,
): string | null {
	try {
		return decryptSecret(account.accessTokenEncrypted);
	} catch {
		return null;
	}
}

// ── OAuth: state assinado (tenant + usuário + retorno) ───────────────────

export type InstagramOAuthState = {
	tenantId: string;
	userId: string;
	organizationSlug: string;
	expiresAt: number;
};

export function createInstagramOAuthState(
	state: Omit<InstagramOAuthState, "expiresAt">,
	secret: string,
	now = Date.now(),
): string {
	const payload: InstagramOAuthState = {
		...state,
		expiresAt: now + 10 * 60 * 1000,
	};
	const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
	const signature = createHmac("sha256", secret)
		.update(encoded)
		.digest("base64url");
	return `${encoded}.${signature}`;
}

export function parseInstagramOAuthState(
	value: string | null | undefined,
	secret: string,
	now = Date.now(),
): InstagramOAuthState | null {
	if (!value) return null;
	const [encoded, signature] = value.split(".");
	if (!encoded || !signature) return null;
	const expected = createHmac("sha256", secret)
		.update(encoded)
		.digest("base64url");
	const actualBuffer = Buffer.from(signature);
	const expectedBuffer = Buffer.from(expected);
	if (
		actualBuffer.length !== expectedBuffer.length ||
		!timingSafeEqual(actualBuffer, expectedBuffer)
	) {
		return null;
	}
	try {
		const payload = JSON.parse(
			Buffer.from(encoded, "base64url").toString("utf8"),
		) as InstagramOAuthState;
		if (!payload.tenantId || !payload.userId || payload.expiresAt < now) {
			return null;
		}
		return payload;
	} catch {
		return null;
	}
}

/** Callback do OAuth: troca o código, busca o perfil, assina webhooks e salva. */
export async function completeInstagramOAuth(input: {
	store: InstagramStore;
	client: InstagramClient;
	code: string;
	redirectUri: string;
	tenantId: string;
	userId: string;
}): Promise<{ account: InstagramAccountRow; token: InstagramToken }> {
	const token = await input.client.exchangeCodeForLongToken({
		code: input.code,
		redirectUri: input.redirectUri,
	});
	const profile = await input.client.getProfile(token.accessToken);
	let webhookSubscribedAt: Date | null = null;
	try {
		if (
			await input.client.subscribeWebhooks(profile.userId, token.accessToken)
		) {
			webhookSubscribedAt = new Date();
		}
	} catch {
		// Assinatura pode ser refeita; não impede conectar a conta.
		webhookSubscribedAt = null;
	}
	const account = await input.store.saveConnectedAccount({
		tenantId: input.tenantId,
		userId: input.userId,
		profile,
		accessTokenEncrypted: encryptSecret(token.accessToken),
		tokenExpiresAt: new Date(Date.now() + token.expiresIn * 1000),
		webhookSubscribedAt,
	});
	return { account, token };
}

export async function refreshInstagramAccountToken(input: {
	store: InstagramStore;
	client: InstagramClient;
	account: InstagramAccountRow;
}): Promise<boolean> {
	const current = decryptInstagramToken(input.account);
	if (!current) return false;
	const refreshed = await input.client.refreshLongLivedToken(current);
	await input.store.updateAccountToken({
		accountId: input.account.id,
		accessTokenEncrypted: encryptSecret(refreshed.accessToken),
		tokenExpiresAt: new Date(Date.now() + refreshed.expiresIn * 1000),
	});
	return true;
}

// ── Recebimento e processamento de eventos ───────────────────────────────

export type RunInstagramFlowFn = (input: {
	flowRow: FlowRow;
	account: InstagramAccountRow;
	event: ParsedInstagramEvent;
	variables: Record<string, string>;
}) => Promise<{ status: string; logId?: string; error?: string }>;

export type ResumeInstagramSessionFn = (input: {
	account: InstagramAccountRow;
	event: ParsedInstagramEvent;
}) => Promise<boolean>;

export type ProcessInstagramEventResult = {
	status: string;
	detail?: string;
	flowIds: string[];
};

/**
 * Registra os eventos do payload (idempotência) e devolve os ids novos para
 * enfileirar. Evento repetido só incrementa `attempts`, não reprocessa.
 */
export async function registerInstagramEvents(input: {
	store: InstagramStore;
	events: ParsedInstagramEvent[];
}): Promise<{ newEventIds: string[]; duplicates: number }> {
	const newEventIds: string[] = [];
	let duplicates = 0;
	for (const event of input.events) {
		const account = event.igUserId
			? await input.store.findAccountByIgUserId(event.igUserId)
			: null;
		const inserted = await input.store.insertEventIfNew({
			accountId: account?.id ?? null,
			event,
		});
		if (inserted.isNew) newEventIds.push(inserted.id);
		else duplicates += 1;
	}
	return { newEventIds, duplicates };
}

export async function processInstagramEvent(input: {
	store: InstagramStore;
	eventId: string;
	runFlow: RunInstagramFlowFn;
	resumeSession: ResumeInstagramSessionFn;
	/** Cliente Graph p/ enriquecer o contato (best effort); opcional. */
	client?: InstagramClient;
	/**
	 * Registra a mensagem recebida na caixa de entrada do Instagram
	 * (best effort). Sem isto, a conversa não aparece na caixa de entrada
	 * e a janela de 24h não tem âncora — o servidor sempre injeta.
	 */
	recordInboundMessage?: (args: {
		account: InstagramAccountRow;
		event: ParsedInstagramEvent;
		contactId: string;
		username: string | null;
	}) => Promise<void>;
	/**
	 * Envia a confirmação de opt-in/opt-out configurada (kind "sistema"
	 * nas proteções de envio). Best effort: falha não muda o opt.
	 */
	sendSystemDm?: (args: {
		account: InstagramAccountRow;
		igsid: string;
		contactId: string;
		text: string;
	}) => Promise<void>;
}): Promise<ProcessInstagramEventResult> {
	const row = await input.store.getEvent(input.eventId);
	if (!row)
		return { status: "erro", detail: "Evento não encontrado", flowIds: [] };
	if (row.status !== "recebido" && row.status !== "processando") {
		return { status: row.status, detail: "Já processado", flowIds: [] };
	}
	if (input.store.claimEvent && !(await input.store.claimEvent(row.id))) {
		return {
			status: "processando",
			detail: "Já em processamento",
			flowIds: [],
		};
	}
	const event = row.payload as unknown as ParsedInstagramEvent;
	const account = row.accountId
		? await input.store.findAccountById(row.accountId)
		: event.igUserId
			? await input.store.findAccountByIgUserId(event.igUserId)
			: null;

	const finish = async (
		status: string,
		detail?: string,
		extra?: { flowId?: string; executionLogId?: string },
	): Promise<ProcessInstagramEventResult> => {
		await input.store.updateEvent(row.id, {
			status,
			resultDetail: detail ?? null,
			accountId: account?.id ?? row.accountId,
			flowId: extra?.flowId ?? null,
			executionLogId: extra?.executionLogId ?? null,
		});
		return { status, detail, flowIds: extra?.flowId ? [extra.flowId] : [] };
	};

	if (!account) return finish("sem_conta", "Conta do Instagram não conectada");
	if (!account.isActive || account.status === "desconectada") {
		return finish("ignorado", "Conta do Instagram desconectada");
	}
	if (event.ignored || !event.igsid) {
		return finish("ignorado", "Evento ignorado (eco, leitura ou entrega)");
	}

	// Enriquece username/nome/seguidor quando dá (não bloqueia o fluxo).
	let profileName: string | null = null;
	let profilePictureUrl: string | null = null;
	let isFollower: boolean | null = null;
	let username = event.username;
	if (input.client && event.eventType === "comentario") {
		const token = decryptInstagramToken(account);
		if (token) {
			try {
				const profile = await input.client.getUserProfile(event.igsid, token);
				username = profile.username ?? username;
				profileName = profile.name;
				profilePictureUrl = profile.profilePictureUrl;
				isFollower = profile.isFollower;
			} catch {
				// segue sem enriquecer
			}
		}
	}

	const contactResult = await input.store.upsertContact({
		account,
		igsid: event.igsid,
		username,
		name: profileName,
		profilePictureUrl,
		isFollower,
	});

	// Caixa de entrada do Instagram + âncora da janela de 24h (best effort).
	if (input.recordInboundMessage && event.eventType !== "reacao") {
		try {
			await input.recordInboundMessage({
				account,
				event,
				contactId: contactResult.contactId,
				username,
			});
		} catch {
			// registrar a conversa não pode travar a automação
		}
	}

	const settings = input.store.getAccountSettings
		? await input.store.getAccountSettings(account.id)
		: null;

	const buildVariables = (flowRow: FlowRow): Record<string, string> => ({
		canal: "instagram",
		username: username ?? "",
		nome: profileName ?? username ?? "",
		primeiro_nome: (profileName ?? username ?? "").split(" ")[0] ?? "",
		igsid: event.igsid as string,
		instagram_user_id: event.igsid as string,
		comentario: event.eventType === "comentario" ? event.text : "",
		mensagem: event.text,
		comment_id: event.commentId ?? "",
		media_id: event.mediaId ?? "",
		profile_url: username ? `https://www.instagram.com/${username}` : "",
		automation_name: flowRow.name,
		// Variável do UaiFlow ({{is_follower}}): sim/nao/desconhecido.
		is_follower:
			(isFollower ?? contactResult.isFollower) === true
				? "sim"
				: (isFollower ?? contactResult.isFollower) === false
					? "nao"
					: "desconhecido",
		// Aliases do UaiFlow e perfil da conta conectada (portão de seguidor).
		name: profileName ?? username ?? "",
		first_name: (profileName ?? username ?? "").split(" ")[0] ?? "",
		conta_username: account.username,
		perfil_conta_url: `https://www.instagram.com/${account.username}`,
		// Contexto interno do canal (persiste em sessão/delay).
		_ig_account_id: account.id,
		_ig_user_id: account.igUserId,
		_ig_igsid: event.igsid as string,
		_ig_comment_id: event.commentId ?? "",
		_ig_message_id: event.messageId ?? "",
		_ig_private_reply_used: "0",
	});

	const runOneFlow = async (flowRow: FlowRow) => {
		const execution = await input.runFlow({
			flowRow,
			account,
			event,
			variables: buildVariables(flowRow),
		});
		await input.store.upsertContact({
			account,
			igsid: event.igsid as string,
			username,
			lastFlowId: flowRow.id,
		});
		return execution;
	};

	if (event.eventType === "reacao") {
		return finish("processado", "Reação registrada, sem fluxo");
	}

	// Opt-in/opt-out configuráveis por conta (palavras padrão + próprias).
	// Vale mesmo com pausa humana ativa: pedir para parar sempre funciona.
	const opt =
		event.eventType === "dm" ? matchOptWord(event.text, settings) : null;
	if (opt === "opt_out" || opt === "opt_in") {
		const isOut = opt === "opt_out";
		await input.store.setOptOut({
			accountId: account.id,
			igsid: event.igsid,
			optOut: isOut,
		});
		const reply = isOut ? settings?.optOutReply : settings?.optInReply;
		if (reply?.trim() && input.sendSystemDm) {
			try {
				await input.sendSystemDm({
					account,
					igsid: event.igsid,
					contactId: contactResult.contactId,
					text: reply.trim(),
				});
			} catch {
				// confirmação é best effort; o opt já foi registrado
			}
		}
		const optFlowId = isOut ? settings?.optOutFlowId : settings?.optInFlowId;
		if (optFlowId) {
			const flows = await input.store.listActiveInstagramFlows(
				account.deviceId,
			);
			const optFlow = flows.find((flowRow) => flowRow.id === optFlowId);
			if (optFlow) {
				const execution = await runOneFlow(optFlow);
				return finish(
					opt,
					isOut
						? "Contato pediu para parar; fluxo de opt-out disparado"
						: "Contato voltou a aceitar mensagens; fluxo de opt-in disparado",
					{ flowId: optFlow.id, executionLogId: execution.logId },
				);
			}
		}
		return finish(
			opt,
			isOut
				? "Contato pediu para parar de receber mensagens"
				: "Contato voltou a aceitar mensagens",
		);
	}
	if (contactResult.optOut) {
		return finish("ignorado", "Contato em opt-out");
	}
	// Canal desligado (channel_active=false): registra na caixa e respeita
	// opt-out/opt-in acima, mas nenhuma automação dispara nem retoma sessão.
	if (settings && settings.channelActive === false) {
		return finish(
			"ignorado",
			"Canal do Instagram desligado nesta conta (automações pausadas)",
		);
	}

	// Pausa humana: automação não retoma nem dispara enquanto durar.
	// A mensagem já ficou registrada na caixa de entrada para o humano.
	if (input.store.getActivePause) {
		const pause = await input.store.getActivePause(contactResult.contactId);
		if (isPauseActive(pause)) {
			return finish(
				"pausado",
				pause?.reason
					? `Automação pausada para este contato: ${pause.reason}`
					: "Automação pausada para este contato (atendimento humano)",
			);
		}
	}

	// DM com sessão aguardando resposta retoma o fluxo antes da palavra-chave.
	if (
		event.eventType === "dm" ||
		event.eventType === "story" ||
		event.eventType === "postback"
	) {
		const resumed = await input.resumeSession({ account, event });
		if (resumed)
			return finish("sessao_retomada", "Resposta retomou o fluxo em espera");
	}

	const flows = await input.store.listActiveInstagramFlows(account.deviceId);

	// Payload "automation:<id>" (menu persistente/ice breaker/resposta
	// rápida do UaiFlow): dispara aquele fluxo direto, se ativo nesta conta.
	// No UaiFlow ele enfileirava os follow-ups (link + lembrete); aqui roda
	// o fluxo inteiro, que é onde link/lembrete moram no CRM.
	if (event.payload?.startsWith("automation:")) {
		const targetId = event.payload.slice("automation:".length).trim();
		const target = flows.find((flowRow) => flowRow.id === targetId);
		if (target) {
			const execution = await runOneFlow(target);
			return finish(
				execution.status === "failed" ? "erro" : "processado",
				"Fluxo disparado pelo payload automation:<id>",
				{ flowId: target.id, executionLogId: execution.logId },
			);
		}
		return finish(
			"sem_match",
			"Payload automation:<id> aponta para fluxo inativo ou de outra conta",
		);
	}

	// Payload que é uma URL (resposta rápida do UaiFlow com o link no
	// payload): devolve o link na DM. No UaiFlow ia como botão; aqui vai
	// como texto pelo canal de sistema (mesmas proteções de janela/teto).
	if (
		event.payload &&
		/^https?:\/\/\S+$/i.test(event.payload.trim()) &&
		input.sendSystemDm
	) {
		try {
			await input.sendSystemDm({
				account,
				igsid: event.igsid,
				contactId: contactResult.contactId,
				text: `Aqui está o link que você pediu: ${event.payload.trim()}`,
			});
			return finish("processado", "Link do payload enviado na DM");
		} catch {
			// segue para a palavra-chave se o envio do link falhar
		}
	}

	const candidates = flows
		.map((flowRow) => ({
			flowRow,
			config: parseInstagramTriggerConfig(flowRow.triggerConfig),
		}))
		.filter(
			(item) => item.config && matchesInstagramTrigger(item.config, event),
		);
	// Gatilho por tag: quem configurou tags só dispara para contato que
	// tenha pelo menos uma delas (comparação sem diferenciar maiúsculas).
	let contactTagNames: string[] | null = null;
	const matched: FlowRow[] = [];
	for (const { flowRow, config } of candidates) {
		if (!config) continue;
		if (config.tagNames.length) {
			contactTagNames ??= await input.store.listContactTagNames({
				deviceId: account.deviceId,
				igsid: event.igsid,
			});
			const owned = new Set(
				contactTagNames.map((name) => name.trim().toLowerCase()),
			);
			if (
				!config.tagNames.some((name) => owned.has(name.trim().toLowerCase()))
			) {
				continue;
			}
		}
		matched.push(flowRow);
	}
	// Re-disparo do último fluxo (UaiFlow): quem já estava numa automação
	// (ex.: comentou, recebeu a confirmação "digite a palavra") e manda a
	// palavra-chave na DM reentra nela, mesmo se o gatilho dela é de
	// comentário/story. Só a palavra-chave conta aqui, sem post/tag novos.
	if (!matched.length && event.eventType === "dm" && contactResult.lastFlowId) {
		const lastFlow = flows.find(
			(flowRow) => flowRow.id === contactResult.lastFlowId,
		);
		const lastConfig = lastFlow
			? parseInstagramTriggerConfig(lastFlow.triggerConfig)
			: null;
		if (
			lastFlow &&
			lastConfig &&
			matchesInstagramTrigger(
				{
					...lastConfig,
					triggerKind: "instagram_dm",
					triggerKinds: ["instagram_dm"],
					postId: null,
					postIds: [],
					tagNames: [],
				},
				event,
			)
		) {
			matched.push(lastFlow);
		}
	}

	// Fluxo padrão (boas-vindas): DM/toque em botão sem palavra-chave
	// correspondente cai nele, se estiver ligado e ativo nesta conta.
	let usedDefaultFlow = false;
	if (
		!matched.length &&
		(event.eventType === "dm" || event.eventType === "postback") &&
		settings?.defaultFlowEnabled &&
		settings.defaultFlowId
	) {
		const defaultFlow = flows.find(
			(flowRow) => flowRow.id === settings.defaultFlowId,
		);
		if (defaultFlow) {
			matched.push(defaultFlow);
			usedDefaultFlow = true;
		}
	}
	if (!matched.length) {
		return finish("sem_match", "Nenhum fluxo ativo combinou com o evento");
	}

	const flowIds: string[] = [];
	let firstLogId: string | undefined;
	let firstError: string | undefined;
	for (const flowRow of matched) {
		const execution = await runOneFlow(flowRow);
		flowIds.push(flowRow.id);
		firstLogId ??= execution.logId;
		if (execution.status === "failed") firstError ??= execution.error;
	}

	await input.store.updateEvent(row.id, {
		status: firstError && flowIds.length === 1 ? "erro" : "processado",
		resultDetail:
			firstError ??
			(usedDefaultFlow
				? "Fluxo padrão (boas-vindas) disparado: DM sem palavra-chave"
				: `${flowIds.length} fluxo(s) disparado(s)`),
		accountId: account.id,
		flowId: flowIds[0] ?? null,
		executionLogId: firstLogId ?? null,
	});
	return {
		status: firstError && flowIds.length === 1 ? "erro" : "processado",
		detail: firstError,
		flowIds,
	};
}

// ── Implementação Drizzle ────────────────────────────────────────────────

type Db = ReturnType<typeof createDb>;

export function createInstagramStore(db: Db): InstagramStore {
	return {
		async findAccountByIgUserId(igUserId) {
			const [row] = await db
				.select()
				.from(instagramAccount)
				.where(eq(instagramAccount.igUserId, igUserId))
				.limit(1);
			return row ?? null;
		},
		async findAccountById(id) {
			const [row] = await db
				.select()
				.from(instagramAccount)
				.where(eq(instagramAccount.id, id))
				.limit(1);
			return row ?? null;
		},
		async insertEventIfNew({ accountId, event }) {
			const id = crypto.randomUUID();
			const [inserted] = await db
				.insert(instagramEvent)
				.values({
					id,
					accountId,
					eventType: event.eventType,
					dedupeKey: event.dedupeKey,
					igsid: event.igsid,
					username: event.username,
					commentId: event.commentId,
					mediaId: event.mediaId,
					text: event.text || null,
					// Payload normalizado (sem dados além do evento da Meta).
					payload: event as unknown as Record<string, unknown>,
					status: "recebido",
				})
				.onConflictDoNothing({ target: instagramEvent.dedupeKey })
				.returning({ id: instagramEvent.id });
			if (inserted) return { id: inserted.id, isNew: true };
			const [existing] = await db
				.update(instagramEvent)
				.set({
					attempts: sql`${instagramEvent.attempts} + 1`,
					updatedAt: new Date(),
				})
				.where(eq(instagramEvent.dedupeKey, event.dedupeKey))
				.returning({ id: instagramEvent.id });
			return { id: existing?.id ?? id, isNew: false };
		},
		async getEvent(id) {
			const [row] = await db
				.select()
				.from(instagramEvent)
				.where(eq(instagramEvent.id, id))
				.limit(1);
			return row ?? null;
		},
		async claimEvent(id) {
			// recebido -> processando; processando parado há +15min (crash
			// no meio) pode ser retomado pelo retry do job.
			const staleBefore = new Date(Date.now() - 15 * 60_000);
			const [claimed] = await db
				.update(instagramEvent)
				.set({ status: "processando", updatedAt: new Date() })
				.where(
					and(
						eq(instagramEvent.id, id),
						or(
							eq(instagramEvent.status, "recebido"),
							and(
								eq(instagramEvent.status, "processando"),
								lt(instagramEvent.updatedAt, staleBefore),
							),
						),
					),
				)
				.returning({ id: instagramEvent.id });
			return Boolean(claimed);
		},
		async updateEvent(id, patch) {
			await db
				.update(instagramEvent)
				.set({ ...patch, updatedAt: new Date() })
				.where(eq(instagramEvent.id, id));
		},
		async upsertContact(input) {
			const jid = instagramContactJid(input.igsid);
			const [savedContact] = await db
				.insert(contact)
				.values({
					id: crypto.randomUUID(),
					deviceId: input.account.deviceId,
					jid,
					identityKey: instagramContactKey(input.igsid),
					name: input.name ?? input.username,
					pushName: input.username,
					avatarUrl: input.profilePictureUrl ?? null,
					isWaContact: false,
					source: "instagram",
				})
				.onConflictDoUpdate({
					target: [contact.deviceId, contact.identityKey],
					set: {
						name: input.name ?? input.username ?? undefined,
						pushName: input.username ?? undefined,
						avatarUrl: input.profilePictureUrl ?? undefined,
						updatedAt: new Date(),
					},
				})
				.returning({ id: contact.id });
			if (!savedContact) throw new Error("Não foi possível salvar o contato");
			const [saved] = await db
				.insert(instagramContact)
				.values({
					id: crypto.randomUUID(),
					accountId: input.account.id,
					contactId: savedContact.id,
					igsid: input.igsid,
					username: input.username,
					name: input.name ?? null,
					profilePictureUrl: input.profilePictureUrl ?? null,
					isFollower: input.isFollower ?? null,
					followerCheckedAt: input.isFollower != null ? new Date() : null,
					lastFlowId: input.lastFlowId ?? null,
					lastInteractionAt: new Date(),
				})
				.onConflictDoUpdate({
					target: [instagramContact.accountId, instagramContact.igsid],
					set: {
						username: input.username ?? undefined,
						name: input.name ?? undefined,
						profilePictureUrl: input.profilePictureUrl ?? undefined,
						isFollower: input.isFollower ?? undefined,
						followerCheckedAt:
							input.isFollower != null ? new Date() : undefined,
						lastFlowId: input.lastFlowId ?? undefined,
						lastInteractionAt: new Date(),
						updatedAt: new Date(),
					},
				})
				.returning({
					id: instagramContact.id,
					optOut: instagramContact.optOut,
					lastFlowId: instagramContact.lastFlowId,
					isFollower: instagramContact.isFollower,
				});
			if (!saved)
				throw new Error("Não foi possível salvar o contato do Instagram");
			return {
				instagramContactId: saved.id,
				contactId: savedContact.id,
				optOut: saved.optOut,
				lastFlowId: saved.lastFlowId,
				isFollower: saved.isFollower,
			};
		},
		async setOptOut({ accountId, igsid, optOut }) {
			await db
				.update(instagramContact)
				.set({ optOut, updatedAt: new Date() })
				.where(
					and(
						eq(instagramContact.accountId, accountId),
						eq(instagramContact.igsid, igsid),
					),
				);
		},
		async listActiveInstagramFlows(deviceId) {
			return db
				.select()
				.from(flow)
				.where(
					and(
						eq(flow.deviceId, deviceId),
						eq(flow.triggerType, "instagram"),
						eq(flow.status, "active"),
					),
				)
				.orderBy(desc(flow.updatedAt));
		},
		async listContactTagNames({ deviceId, igsid }) {
			const rows = await db
				.select({ name: tag.name })
				.from(contactTag)
				.innerJoin(tag, eq(contactTag.tagId, tag.id))
				.innerJoin(contact, eq(contactTag.contactId, contact.id))
				.where(
					and(
						eq(contact.deviceId, deviceId),
						eq(contact.identityKey, instagramContactKey(igsid)),
					),
				);
			return rows.map((row) => row.name);
		},
		async saveConnectedAccount(input) {
			const [existing] = await db
				.select()
				.from(instagramAccount)
				.where(eq(instagramAccount.igUserId, input.profile.userId))
				.limit(1);
			if (existing && existing.tenantId !== input.tenantId) {
				throw new Error(
					"Esta conta do Instagram já está conectada em outra organização",
				);
			}
			const deviceName = `Instagram @${input.profile.username}`;
			let deviceId = existing?.deviceId;
			if (!deviceId) {
				deviceId = crypto.randomUUID();
				await db.insert(device).values({
					id: deviceId,
					userId: input.userId,
					tenantId: input.tenantId,
					name: deviceName,
					provider: "instagram",
					externalId: input.profile.userId,
					status: "connected",
					lastConnectedAt: new Date(),
				});
			} else {
				await db
					.update(device)
					.set({
						name: deviceName,
						status: "connected",
						lastConnectedAt: new Date(),
						updatedAt: new Date(),
					})
					.where(eq(device.id, deviceId));
			}
			const values = {
				tenantId: input.tenantId,
				userId: input.userId,
				deviceId,
				igUserId: input.profile.userId,
				username: input.profile.username,
				name: input.profile.name,
				profilePictureUrl: input.profile.profilePictureUrl,
				accessTokenEncrypted: input.accessTokenEncrypted,
				tokenExpiresAt: input.tokenExpiresAt,
				webhookSubscribedAt: input.webhookSubscribedAt,
				status: "conectada",
				lastError: null,
				isActive: true,
			};
			const [saved] = await db
				.insert(instagramAccount)
				.values({ id: existing?.id ?? crypto.randomUUID(), ...values })
				.onConflictDoUpdate({
					target: instagramAccount.igUserId,
					set: { ...values, updatedAt: new Date() },
				})
				.returning();
			if (!saved)
				throw new Error("Não foi possível salvar a conta do Instagram");
			return saved;
		},
		async disconnectAccount(accountId) {
			const [account] = await db
				.update(instagramAccount)
				.set({ status: "desconectada", isActive: false, updatedAt: new Date() })
				.where(eq(instagramAccount.id, accountId))
				.returning({ deviceId: instagramAccount.deviceId });
			if (account) {
				await db
					.update(device)
					.set({ status: "disconnected", updatedAt: new Date() })
					.where(eq(device.id, account.deviceId));
			}
		},
		async updateAccountToken({
			accountId,
			accessTokenEncrypted,
			tokenExpiresAt,
		}) {
			await db
				.update(instagramAccount)
				.set({
					accessTokenEncrypted,
					tokenExpiresAt,
					lastTokenRefreshAt: new Date(),
					status: "conectada",
					lastError: null,
					updatedAt: new Date(),
				})
				.where(eq(instagramAccount.id, accountId));
		},
		async listAccountsNeedingTokenRefresh(before) {
			return db
				.select()
				.from(instagramAccount)
				.where(
					and(
						eq(instagramAccount.isActive, true),
						lt(instagramAccount.tokenExpiresAt, before),
					),
				);
		},
		async getAccountSettings(accountId) {
			return loadInstagramSettings(db, accountId);
		},
		async getActivePause(contactId) {
			return getActiveContactPause(db, contactId);
		},
		async linkUnifiedContact(input) {
			const [igContact] = await db
				.select()
				.from(instagramContact)
				.where(eq(instagramContact.id, input.instagramContactId))
				.limit(1);
			if (!igContact) return null;
			const conditions = [];
			if (input.email?.trim()) {
				conditions.push(
					sql`lower(${contact.email}) = lower(${input.email.trim()})`,
				);
			}
			const phoneDigits = input.phone?.replace(/\D/g, "");
			if (phoneDigits) conditions.push(eq(contact.phoneNumber, phoneDigits));
			if (!conditions.length) return null;
			const [candidate] = await db
				.select({ id: contact.id })
				.from(contact)
				.innerJoin(device, eq(contact.deviceId, device.id))
				.where(
					and(
						eq(device.tenantId, input.tenantId),
						ne(contact.id, igContact.contactId),
						or(...conditions),
					),
				)
				.limit(1);
			if (!candidate) return null;
			await db
				.update(instagramContact)
				.set({ unifiedContactId: candidate.id, updatedAt: new Date() })
				.where(eq(instagramContact.id, igContact.id));
			// Funde as tags: o que um canal tem, o outro passa a ter.
			const tagRows = await db
				.select({ contactId: contactTag.contactId, tagId: contactTag.tagId })
				.from(contactTag)
				.where(
					inArray(contactTag.contactId, [igContact.contactId, candidate.id]),
				);
			const tagIds = [...new Set(tagRows.map((row) => row.tagId))];
			if (tagIds.length) {
				await db
					.insert(contactTag)
					.values(
						[igContact.contactId, candidate.id].flatMap((contactId) =>
							tagIds.map((tagId) => ({ contactId, tagId })),
						),
					)
					.onConflictDoNothing();
			}
			// Guarda e-mail/telefone no contato IG para casamentos futuros.
			await db
				.update(contact)
				.set({
					email: input.email?.trim() || undefined,
					phoneNumber: phoneDigits || undefined,
					updatedAt: new Date(),
				})
				.where(eq(contact.id, igContact.contactId));
			return { unifiedContactId: candidate.id };
		},
	};
}
