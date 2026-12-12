import { describe, expect, test } from "bun:test";
import type {
	FlowRow,
	InstagramAccountRow,
	InstagramEventRow,
	InstagramStore,
} from "./service";
import type { ParsedInstagramEvent } from "./webhook";

process.env.DATABASE_URL ??= "postgres://user:pass@localhost:5432/test";
process.env.AUTH_SECRET ??= "x".repeat(32);
process.env.AUTH_URL ??= "http://localhost:3000";
process.env.CORS_ORIGIN ??= "http://localhost:3001";
process.env.NODE_ENV = "test";
process.env.SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const {
	completeInstagramOAuth,
	createInstagramOAuthState,
	parseInstagramOAuthState,
	processInstagramEvent,
	registerInstagramEvents,
} = await import("./service");
const { parseInstagramWebhook } = await import("./webhook");

const account = {
	id: "conta-1",
	tenantId: "org-1",
	userId: "user-1",
	deviceId: "device-ig-1",
	igUserId: "999",
	username: "loja.exemplo",
	name: "Loja Exemplo",
	profilePictureUrl: null,
	accessTokenEncrypted: "cifrado",
	tokenExpiresAt: new Date("2027-01-01"),
	lastTokenRefreshAt: null,
	webhookSubscribedAt: new Date(),
	status: "conectada",
	lastError: null,
	isActive: true,
	createdAt: new Date(),
	updatedAt: new Date(),
} as InstagramAccountRow;

function flowRow(overrides: Partial<FlowRow> = {}): FlowRow {
	return {
		id: "fluxo-1",
		userId: "user-1",
		tenantId: "org-1",
		deviceId: "device-ig-1",
		name: "Comentário → DM com link",
		description: null,
		nodes: [],
		edges: [],
		status: "active",
		triggerType: "instagram",
		triggerConfig: {
			triggerKind: "instagram_comment",
			keywords: ["eu quero"],
			matchType: "contains",
			postId: null,
		},
		createdAt: new Date(),
		updatedAt: new Date(),
		...overrides,
	} as FlowRow;
}

function fakeStore(
	input: { flows?: FlowRow[]; optOut?: boolean; tagNames?: string[] } = {},
) {
	const events = new Map<string, InstagramEventRow>();
	const byDedupe = new Map<string, string>();
	let sequence = 0;
	const store: InstagramStore = {
		async findAccountByIgUserId(igUserId) {
			return igUserId === account.igUserId ? account : null;
		},
		async findAccountById(id) {
			return id === account.id ? account : null;
		},
		async insertEventIfNew({ accountId, event }) {
			const existingId = byDedupe.get(event.dedupeKey);
			if (existingId) {
				const existing = events.get(existingId);
				if (existing) existing.attempts += 1;
				return { id: existingId, isNew: false };
			}
			sequence += 1;
			const id = `evento-${sequence}`;
			byDedupe.set(event.dedupeKey, id);
			events.set(id, {
				id,
				accountId,
				eventType: event.eventType,
				dedupeKey: event.dedupeKey,
				igsid: event.igsid,
				username: event.username,
				commentId: event.commentId,
				mediaId: event.mediaId,
				text: event.text,
				payload: event as unknown as Record<string, unknown>,
				status: "recebido",
				resultDetail: null,
				flowId: null,
				executionLogId: null,
				attempts: 1,
				createdAt: new Date(),
				updatedAt: new Date(),
			});
			return { id, isNew: true };
		},
		async getEvent(id) {
			return events.get(id) ?? null;
		},
		async updateEvent(id, patch) {
			const row = events.get(id);
			if (row) Object.assign(row, patch);
		},
		async upsertContact() {
			return {
				instagramContactId: "ig-contato-1",
				contactId: "contato-1",
				optOut: input.optOut ?? false,
			};
		},
		async setOptOut() {},
		async listActiveInstagramFlows() {
			return input.flows ?? [flowRow()];
		},
		async listContactTagNames() {
			return input.tagNames ?? [];
		},
		async saveConnectedAccount(saveInput) {
			return {
				...account,
				tenantId: saveInput.tenantId,
				userId: saveInput.userId,
				igUserId: saveInput.profile.userId,
				username: saveInput.profile.username,
				accessTokenEncrypted: saveInput.accessTokenEncrypted,
				tokenExpiresAt: saveInput.tokenExpiresAt,
				webhookSubscribedAt: saveInput.webhookSubscribedAt,
			};
		},
		async disconnectAccount() {},
		async updateAccountToken() {},
		async listAccountsNeedingTokenRefresh() {
			return [];
		},
		async linkUnifiedContact() {
			return null;
		},
	};
	return { store, events };
}

function commentEvent(text: string): ParsedInstagramEvent {
	const [event] = parseInstagramWebhook({
		object: "instagram",
		entry: [
			{
				id: "999",
				changes: [
					{
						field: "comments",
						value: {
							id: `comentario-${text}`,
							text,
							from: { id: "111", username: "maria.silva" },
							media: { id: "post-1" },
						},
					},
				],
			},
		],
	});
	if (!event) throw new Error("fixture inválida");
	return event;
}

function dmEvent(text: string, mid = "mid.1"): ParsedInstagramEvent {
	const [event] = parseInstagramWebhook({
		object: "instagram",
		entry: [
			{
				id: "999",
				messaging: [
					{
						sender: { id: "111" },
						timestamp: 1,
						message: { mid, text },
					},
				],
			},
		],
	});
	if (!event) throw new Error("fixture inválida");
	return event;
}

describe("processamento de eventos do Instagram", () => {
	test("comentário com palavra-chave dispara o fluxo com variáveis", async () => {
		const { store } = fakeStore();
		const { newEventIds } = await registerInstagramEvents({
			store,
			events: [commentEvent("Eu quero o link!")],
		});
		const runs: Array<{ flowId: string; variables: Record<string, string> }> =
			[];
		const result = await processInstagramEvent({
			store,
			eventId: newEventIds[0] as string,
			runFlow: async ({ flowRow: flow, variables }) => {
				runs.push({ flowId: flow.id, variables });
				return { status: "completed", logId: "log-1" };
			},
			resumeSession: async () => false,
		});
		expect(result.status).toBe("processado");
		expect(runs).toHaveLength(1);
		expect(runs[0]?.variables.username).toBe("maria.silva");
		expect(runs[0]?.variables.comentario).toBe("Eu quero o link!");
		expect(runs[0]?.variables._ig_comment_id).toBe(
			"comentario-Eu quero o link!",
		);
		expect(runs[0]?.variables.canal).toBe("instagram");
	});

	test("comentário sem match não dispara nada", async () => {
		const { store } = fakeStore();
		const { newEventIds } = await registerInstagramEvents({
			store,
			events: [commentEvent("vídeo muito bom")],
		});
		let ran = false;
		const result = await processInstagramEvent({
			store,
			eventId: newEventIds[0] as string,
			runFlow: async () => {
				ran = true;
				return { status: "completed" };
			},
			resumeSession: async () => false,
		});
		expect(result.status).toBe("sem_match");
		expect(ran).toBe(false);
	});

	test("evento repetido é idempotente (não reprocessa)", async () => {
		const { store, events } = fakeStore();
		const event = commentEvent("eu quero");
		const first = await registerInstagramEvents({ store, events: [event] });
		const second = await registerInstagramEvents({ store, events: [event] });
		expect(first.newEventIds).toHaveLength(1);
		expect(second.newEventIds).toHaveLength(0);
		expect(second.duplicates).toBe(1);
		expect([...events.values()][0]?.attempts).toBe(2);

		let runs = 0;
		const runFlow = async () => {
			runs += 1;
			return { status: "completed" };
		};
		await processInstagramEvent({
			store,
			eventId: first.newEventIds[0] as string,
			runFlow,
			resumeSession: async () => false,
		});
		const again = await processInstagramEvent({
			store,
			eventId: first.newEventIds[0] as string,
			runFlow,
			resumeSession: async () => false,
		});
		expect(runs).toBe(1);
		expect(again.detail).toBe("Já processado");
	});

	test("claim perdido (retry concorrente) não reprocessa nem duplica DM", async () => {
		const { store } = fakeStore();
		const { newEventIds } = await registerInstagramEvents({
			store,
			events: [commentEvent("eu quero")],
		});
		store.claimEvent = async () => false;
		let ran = false;
		const result = await processInstagramEvent({
			store,
			eventId: newEventIds[0] as string,
			runFlow: async () => {
				ran = true;
				return { status: "completed" };
			},
			resumeSession: async () => false,
		});
		expect(result.status).toBe("processando");
		expect(ran).toBe(false);
	});

	test("DM retoma sessão em espera antes da palavra-chave", async () => {
		const { store } = fakeStore({
			flows: [
				flowRow({
					triggerConfig: {
						triggerKind: "instagram_dm",
						keywords: ["quero"],
						matchType: "contains",
						postId: null,
					},
				}),
			],
		});
		const { newEventIds } = await registerInstagramEvents({
			store,
			events: [dmEvent("quero receber")],
		});
		let ran = false;
		const result = await processInstagramEvent({
			store,
			eventId: newEventIds[0] as string,
			runFlow: async () => {
				ran = true;
				return { status: "completed" };
			},
			resumeSession: async () => true,
		});
		expect(result.status).toBe("sessao_retomada");
		expect(ran).toBe(false);
	});

	test("DM 'parar' vira opt-out e não dispara fluxo", async () => {
		const { store } = fakeStore();
		const { newEventIds } = await registerInstagramEvents({
			store,
			events: [dmEvent("parar", "mid.parar")],
		});
		const result = await processInstagramEvent({
			store,
			eventId: newEventIds[0] as string,
			runFlow: async () => ({ status: "completed" }),
			resumeSession: async () => false,
		});
		expect(result.status).toBe("opt_out");
	});

	test("gatilho por tag só dispara para contato com a tag", async () => {
		const flowComTag = flowRow({
			triggerConfig: {
				triggerKind: "instagram_comment",
				keywords: ["eu quero"],
				matchType: "contains",
				postId: null,
				postIds: [],
				tagNames: ["quente"],
			},
		});
		for (const [tagNames, esperado] of [
			[[], "sem_match"],
			[["Quente"], "processado"],
		] as const) {
			const { store } = fakeStore({
				flows: [flowComTag],
				tagNames: [...tagNames],
			});
			const { newEventIds } = await registerInstagramEvents({
				store,
				events: [commentEvent("eu quero")],
			});
			let runs = 0;
			const result = await processInstagramEvent({
				store,
				eventId: newEventIds[0] as string,
				runFlow: async () => {
					runs += 1;
					return { status: "completed" };
				},
				resumeSession: async () => false,
			});
			expect(result.status).toBe(esperado);
			expect(runs).toBe(esperado === "processado" ? 1 : 0);
		}
	});

	test("conta não conectada registra sem_conta", async () => {
		const { store } = fakeStore();
		const event = { ...commentEvent("eu quero"), igUserId: "outra-conta" };
		const { newEventIds } = await registerInstagramEvents({
			store,
			events: [event],
		});
		const result = await processInstagramEvent({
			store,
			eventId: newEventIds[0] as string,
			runFlow: async () => ({ status: "completed" }),
			resumeSession: async () => false,
		});
		expect(result.status).toBe("sem_conta");
	});
});

describe("OAuth (mock)", () => {
	test("state assinado valida, adulterado/expirado não", () => {
		const state = createInstagramOAuthState(
			{ tenantId: "org-1", userId: "user-1", organizationSlug: "loja" },
			"segredo",
			1000,
		);
		expect(parseInstagramOAuthState(state, "segredo", 2000)?.tenantId).toBe(
			"org-1",
		);
		expect(parseInstagramOAuthState(state, "outro", 2000)).toBeNull();
		expect(
			parseInstagramOAuthState(state, "segredo", 1000 + 11 * 60 * 1000),
		).toBeNull();
	});

	test("callback troca código, assina webhook e salva token cifrado", async () => {
		const { store } = fakeStore();
		const client = {
			buildAuthorizeUrl: () => "",
			exchangeCodeForLongToken: async () => ({
				accessToken: "token-longo-secreto",
				expiresIn: 5184000,
				shortLived: false,
			}),
			refreshLongLivedToken: async () => ({
				accessToken: "x",
				expiresIn: 1,
				shortLived: false,
			}),
			getProfile: async () => ({
				userId: "999",
				username: "loja.exemplo",
				name: "Loja Exemplo",
				profilePictureUrl: null,
			}),
			getUserProfile: async () => {
				throw new Error("não usado");
			},
			subscribeWebhooks: async () => true,
			sendDirectMessage: async () => ({ messageId: null }),
			sendPrivateReply: async () => ({ messageId: null }),
			sendDirectMediaMessage: async () => ({ messageId: null }),
			sendPublicCommentReply: async () => ({ id: null }),
			sendReaction: async () => ({ messageId: null }),
			listMedia: async () => [],
		} as unknown as import("./client").InstagramClient;
		const { account: saved } = await completeInstagramOAuth({
			store,
			client,
			code: "codigo",
			redirectUri: "https://crm.exemplo/api/instagram/oauth/callback",
			tenantId: "org-1",
			userId: "user-1",
		});
		expect(saved.username).toBe("loja.exemplo");
		expect(saved.webhookSubscribedAt).not.toBeNull();
		// Token nunca em texto puro no banco.
		expect(saved.accessTokenEncrypted).not.toContain("token-longo-secreto");
		expect(saved.accessTokenEncrypted.startsWith("v1:")).toBe(true);
	});
});
