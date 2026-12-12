import { describe, expect, test } from "bun:test";
import type { ContactPause } from "./pause";
import type {
	FlowRow,
	InstagramAccountRow,
	InstagramEventRow,
	InstagramStore,
} from "./service";
import {
	defaultInstagramSettings,
	type InstagramAccountSettings,
} from "./settings";
import type { ParsedInstagramEvent } from "./webhook";

process.env.DATABASE_URL ??= "postgres://user:pass@localhost:5432/test";
process.env.AUTH_SECRET ??= "x".repeat(32);
process.env.AUTH_URL ??= "http://localhost:3000";
process.env.CORS_ORIGIN ??= "http://localhost:3001";
process.env.NODE_ENV = "test";
process.env.SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const { processInstagramEvent, registerInstagramEvents } = await import(
	"./service"
);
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
		name: "Fluxo",
		description: null,
		nodes: [],
		edges: [],
		status: "active",
		triggerType: "instagram",
		triggerConfig: {
			triggerKind: "instagram_dm",
			keywords: ["preço"],
			matchType: "contains",
			postId: null,
		},
		createdAt: new Date(),
		updatedAt: new Date(),
		...overrides,
	} as FlowRow;
}

function fakeStore(
	input: {
		flows?: FlowRow[];
		settings?: InstagramAccountSettings | null;
		pause?: ContactPause | null;
		optOut?: boolean;
	} = {},
) {
	const events = new Map<string, InstagramEventRow>();
	const byDedupe = new Map<string, string>();
	let sequence = 0;
	const state = { optOut: input.optOut ?? false };
	const store: InstagramStore = {
		async findAccountByIgUserId(igUserId) {
			return igUserId === account.igUserId ? account : null;
		},
		async findAccountById(id) {
			return id === account.id ? account : null;
		},
		async insertEventIfNew({ accountId, event }) {
			const existingId = byDedupe.get(event.dedupeKey);
			if (existingId) return { id: existingId, isNew: false };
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
				optOut: state.optOut,
			};
		},
		async setOptOut({ optOut }) {
			state.optOut = optOut;
		},
		async listActiveInstagramFlows() {
			return input.flows ?? [flowRow()];
		},
		async listContactTagNames() {
			return [];
		},
		async saveConnectedAccount() {
			return account;
		},
		async disconnectAccount() {},
		async updateAccountToken() {},
		async listAccountsNeedingTokenRefresh() {
			return [];
		},
		async linkUnifiedContact() {
			return null;
		},
		async getAccountSettings() {
			return input.settings ?? null;
		},
		async getActivePause() {
			return input.pause ?? null;
		},
	};
	return { store, events, state };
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

async function run(
	store: InstagramStore,
	event: ParsedInstagramEvent,
	extra: Partial<Parameters<typeof processInstagramEvent>[0]> = {},
) {
	const { newEventIds } = await registerInstagramEvents({
		store,
		events: [event],
	});
	const runs: string[] = [];
	const result = await processInstagramEvent({
		store,
		eventId: newEventIds[0] as string,
		runFlow: async ({ flowRow: flow }) => {
			runs.push(flow.id);
			return { status: "completed", logId: "log-1" };
		},
		resumeSession: async () => false,
		...extra,
	});
	return { result, runs };
}

describe("fluxo padrão, opt configurável e pausa no serviço", () => {
	test("DM sem palavra-chave cai no fluxo padrão ligado", async () => {
		const settings = {
			...defaultInstagramSettings(account.id),
			defaultFlowId: "fluxo-padrao",
			defaultFlowEnabled: true,
		};
		const { store } = fakeStore({
			settings,
			flows: [
				flowRow(),
				flowRow({
					id: "fluxo-padrao",
					name: "Boas-vindas",
					triggerConfig: {
						triggerKind: "instagram_dm",
						keywords: [],
						matchType: "any",
						postId: null,
					},
				}),
			],
		});
		// "oi" não casa com "preço"; o padrão (any) também casaria no match
		// normal — para provar o caminho do padrão, o gatilho dele é de
		// comentário e mesmo assim ele é o escolhido para a DM.
		const { store: store2 } = fakeStore({
			settings,
			flows: [
				flowRow(),
				flowRow({
					id: "fluxo-padrao",
					name: "Boas-vindas",
					triggerConfig: {
						triggerKind: "instagram_comment",
						keywords: ["zzz"],
						matchType: "contains",
						postId: null,
					},
				}),
			],
		});
		void store;
		const { result, runs } = await run(store2, dmEvent("oi, tudo bem?"));
		expect(result.status).toBe("processado");
		expect(runs).toEqual(["fluxo-padrao"]);
		expect(result.detail).toBeUndefined();
	});

	test("fluxo padrão desligado mantém sem_match", async () => {
		const settings = {
			...defaultInstagramSettings(account.id),
			defaultFlowId: "fluxo-padrao",
			defaultFlowEnabled: false,
		};
		const { store } = fakeStore({
			settings,
			flows: [flowRow(), flowRow({ id: "fluxo-padrao" })],
		});
		const { result, runs } = await run(store, dmEvent("oi"));
		expect(result.status).toBe("sem_match");
		expect(runs).toEqual([]);
	});

	test("opt-out com palavra própria envia confirmação configurada", async () => {
		const settings = {
			...defaultInstagramSettings(account.id),
			optOutWords: ["não quero mais"],
			optOutReply: "Tudo bem, não mando mais nada. Para voltar: começar",
		};
		const { store, state } = fakeStore({ settings });
		const sent: string[] = [];
		const { result, runs } = await run(store, dmEvent("Não quero mais"), {
			sendSystemDm: async ({ text }) => {
				sent.push(text);
			},
		});
		expect(result.status).toBe("opt_out");
		expect(state.optOut).toBe(true);
		expect(sent).toEqual([
			"Tudo bem, não mando mais nada. Para voltar: começar",
		]);
		expect(runs).toEqual([]);
	});

	test("pausa humana bloqueia fluxo e retomada, mas registra a conversa", async () => {
		const pause: ContactPause = {
			contactId: "contato-1",
			tenantId: "org-1",
			pausedUntil: new Date(Date.now() + 3600_000),
			reason: "Atendimento humano",
			source: "instagram-inbox",
			pausedByUserId: "user-1",
			createdAt: new Date(),
			updatedAt: new Date(),
		};
		const { store } = fakeStore({ pause });
		const recorded: string[] = [];
		let resumeCalled = false;
		const { result, runs } = await run(store, dmEvent("qual o preço?"), {
			resumeSession: async () => {
				resumeCalled = true;
				return true;
			},
			recordInboundMessage: async ({ event }) => {
				recorded.push(event.text);
			},
		});
		expect(result.status).toBe("pausado");
		expect(runs).toEqual([]);
		expect(resumeCalled).toBe(false);
		expect(recorded).toEqual(["qual o preço?"]);
	});

	test("opt-out funciona mesmo com pausa ativa", async () => {
		const pause: ContactPause = {
			contactId: "contato-1",
			tenantId: "org-1",
			pausedUntil: null,
			reason: null,
			source: "manual",
			pausedByUserId: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		};
		const { store, state } = fakeStore({ pause });
		const { result } = await run(store, dmEvent("parar"));
		expect(result.status).toBe("opt_out");
		expect(state.optOut).toBe(true);
	});

	test("canal desligado não dispara automação, mas opt-out continua", async () => {
		const settings = {
			...defaultInstagramSettings(account.id),
			channelActive: false,
		};
		const { store } = fakeStore({ settings, flows: [flowRow()] });
		const { result, runs } = await run(store, dmEvent("qual o preço?"));
		expect(result.status).toBe("ignorado");
		expect(result.detail).toContain("Canal do Instagram desligado");
		expect(runs).toEqual([]);
		const { store: store2, state } = fakeStore({ settings });
		const opt = await run(store2, dmEvent("parar"));
		expect(opt.result.status).toBe("opt_out");
		expect(state.optOut).toBe(true);
	});
});
