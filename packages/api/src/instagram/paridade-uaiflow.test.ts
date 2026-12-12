import { describe, expect, test } from "bun:test";

process.env.DATABASE_URL ??=
	"postgres://usuario:senha@localhost:5432/banco_teste";
process.env.AUTH_SECRET ??= "x".repeat(32);
process.env.AUTH_URL ??= "http://localhost:3000";
process.env.CORS_ORIGIN ??= "http://localhost:3001";
process.env.NODE_ENV = "test";
process.env.SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const { validateFlowGraph } = await import("../routers/flow");
const { parseFlowImport } = await import("./flow-transfer");
const { buildClonedFlowValues, buildCopiedSettingsPatch, remapFlowPayload } =
	await import("./copy-profile");
const {
	defaultInstagramSettings,
	parseRemoteIceBreakers,
	parseRemotePersistentMenu,
} = await import("./settings");
const { matchesInstagramTrigger, parseInstagramTriggerConfig } = await import(
	"./webhook"
);
const { processInstagramEvent, registerInstagramEvents } = await import(
	"./service"
);
type InstagramStore = import("./service").InstagramStore;
type FlowRow = import("./service").FlowRow;
type InstagramAccountRow = import("./service").InstagramAccountRow;
type InstagramEventRow = import("./service").InstagramEventRow;

const validate = (
	nodes: Array<Record<string, unknown>>,
	edges: Array<Record<string, unknown>>,
) => validateFlowGraph(nodes as never, edges as never);

describe("importar JSON do UaiFlow (uaiflow/v1)", () => {
	test("automação clássica vira fluxo válido com portão, link e lembrete", () => {
		const result = parseFlowImport(
			JSON.stringify({
				schema: "uaiflow/v1",
				version: 1,
				exported_at: "2026-12-01T00:00:00.000Z",
				automation: {
					name: "Isca do comentário",
					active: true,
					triggers: ["comments", "dm"],
					keywords: ["eu quero"],
					match_type: "contains",
					post_id: "post-1,post-2",
					public_replies: ["Te chamei na DM!", "Olha sua DM"],
					public_reply_mode: "random",
					welcome_dm: "Oi, {{first_name}}! Toque para receber",
					quick_reply_label: "Quero receber",
					quick_replies: [
						{ title: "Quero receber", payload: "https://exemplo.com/isca" },
					],
					link_text: "Aqui está:",
					link_button_label: "Abrir",
					link_url: "https://exemplo.com/isca",
					reply_delay_seconds: 5,
					reply_delay_mode: "fixed",
					reminder_text: "Passando para lembrar",
					reminder_delay_seconds: 3600,
					reminder_delay_mode: "random",
					reminder_delay_min_seconds: 1800,
					reminder_delay_max_seconds: 7200,
					require_follower: true,
					non_follower_dm: "Segue o perfil primeiro",
					non_follower_button_label: "Seguir no Insta",
					follower_confirmation_text: "Digite EU QUERO",
					follower_confirmation_greetings: ["Oii", "Ola"],
					flow_nodes: [],
					flow_edges: [],
				},
			}),
			validate,
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.triggerType).toBe("instagram");
		expect(result.triggerConfig).toMatchObject({
			triggerKind: "instagram_comment",
			triggerKinds: ["instagram_comment", "instagram_dm"],
			postIds: ["post-1", "post-2"],
		});
		const types = result.nodes.map((node) => node.type);
		expect(types).toContain("ig-public-reply");
		expect(types).toContain("ig-follower-condition");
		expect(types).toContain("ig-quick-replies");
		expect(types).toContain("ig-link");
		expect(types).toContain("delay");
		expect(result.avisos.join(" ")).toContain("mais de um gatilho");
		expect(validate(result.nodes, result.edges)).toBeNull();
	});

	test("grafo do editor antigo converte kinds, handles e descarta vazio", () => {
		const result = parseFlowImport(
			{
				schema: "uaiflow/v1",
				version: 1,
				automation: {
					name: "Com grafo",
					triggers: ["comments"],
					keywords: ["quero"],
					match_type: "contains",
					public_replies: ["Te mandei!"],
					public_reply_mode: "fixed",
					welcome_dm: "Bem-vindo!",
					quick_reply_label: "Receber",
					quick_replies: [{ title: "Receber", payload: "receber" }],
					link_text: "Link:",
					link_button_label: "Abrir",
					link_url: "https://exemplo.com",
					require_follower: true,
					non_follower_dm: "Segue primeiro",
					flow_nodes: [
						{ id: "trigger", kind: "trigger", position: { x: 0, y: 0 } },
						{ id: "keywords", kind: "keywords", position: { x: 100, y: 0 } },
						{
							id: "publicReply",
							kind: "publicReply",
							position: { x: 200, y: 0 },
						},
						{ id: "condition", kind: "condition", position: { x: 300, y: 0 } },
						{ id: "dm", kind: "dm", position: { x: 400, y: 0 } },
						{
							id: "quickReplies",
							kind: "quickReplies",
							position: { x: 500, y: 0 },
						},
						{ id: "link", kind: "link", position: { x: 600, y: 0 } },
						{
							id: "tag1",
							kind: "tagAction",
							position: { x: 700, y: 0 },
							config: { tagName: "lead" },
						},
						{
							id: "reacao",
							kind: "reaction",
							position: { x: 800, y: 0 },
							config: { reactionEmoji: "<3" },
						},
						{
							id: "vazio",
							kind: "privateReply",
							position: { x: 900, y: 0 },
							config: { text: "" },
						},
						{ id: "end", kind: "end", position: { x: 1000, y: 0 } },
					],
					flow_edges: [
						{ id: "1", source: "trigger", target: "keywords" },
						{ id: "2", source: "keywords", target: "publicReply" },
						{ id: "3", source: "publicReply", target: "condition" },
						{ id: "4", source: "condition", target: "dm", sourceHandle: "yes" },
						{ id: "5", source: "condition", target: "end", sourceHandle: "no" },
						{ id: "6", source: "dm", target: "quickReplies" },
						{ id: "7", source: "quickReplies", target: "link" },
						{ id: "8", source: "link", target: "tag1" },
						{ id: "9", source: "tag1", target: "reacao" },
						{ id: "10", source: "reacao", target: "vazio" },
						{ id: "11", source: "vazio", target: "end" },
					],
				},
			},
			validate,
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const byId = new Map(result.nodes.map((node) => [node.id, node]));
		expect(byId.get("dm")?.type).toBe("ig-quick-replies");
		expect(byId.get("condition")?.type).toBe("ig-follower-condition");
		expect(byId.has("vazio")).toBe(false);
		expect(
			result.edges.some(
				(edge) => edge.source === "condition" && edge.sourceHandle === "true",
			),
		).toBe(true);
		expect(
			result.edges.some(
				(edge) =>
					edge.source === "dm" && edge.sourceHandle === "option:receber",
			),
		).toBe(true);
		expect(result.avisos.join(" ")).toContain("não executava no UaiFlow");
		expect(validate(result.nodes, result.edges)).toBeNull();
	});

	test("gatilho múltiplo casa comentário e DM no motor", () => {
		const config = parseInstagramTriggerConfig({
			triggerKind: "instagram_comment",
			triggerKinds: ["instagram_comment", "instagram_dm", "instagram_story"],
			keywords: ["quero"],
			matchType: "contains",
		});
		expect(config).not.toBeNull();
		if (!config) return;
		for (const eventType of [
			"comentario",
			"dm",
			"story",
			"postback",
		] as const) {
			expect(
				matchesInstagramTrigger(config, {
					eventType,
					text: "eu quero",
					mediaId: null,
				}),
			).toBe(true);
		}
	});
});

describe("copiar configuração entre contas", () => {
	test("remapeia fluxos de sistema, payloads e limpa publicação", () => {
		const source = {
			...defaultInstagramSettings("conta-origem"),
			defaultFlowId: "fluxo-a",
			defaultFlowEnabled: true,
			optOutFlowId: "fluxo-b",
			optOutWords: ["encerrar"],
			persistentMenu: [
				{
					title: "Catálogo",
					type: "postback" as const,
					payload: "automation:fluxo-a",
				},
				{ title: "Site", type: "web_url" as const, url: "https://exemplo.com" },
			],
			iceBreakers: [{ question: "Preço?", payload: "automation:fluxo-b" }],
			menuPublishedAt: new Date(),
		};
		const idMap = new Map([
			["fluxo-a", "copia-a"],
			["fluxo-b", "copia-b"],
		]);
		const patch = buildCopiedSettingsPatch(source, idMap);
		expect(patch.defaultFlowId).toBe("copia-a");
		expect(patch.defaultFlowEnabled).toBe(true);
		expect(patch.optOutFlowId).toBe("copia-b");
		expect(patch.persistentMenu?.[0]?.payload).toBe("automation:copia-a");
		expect(patch.iceBreakers?.[0]?.payload).toBe("automation:copia-b");
		expect(patch.menuPublishedAt).toBeNull();
		// Sem duplicar fluxos, os de sistema são limpos (como no antigo).
		const semFluxos = buildCopiedSettingsPatch(source, new Map());
		expect(semFluxos.defaultFlowId).toBeNull();
		expect(semFluxos.defaultFlowEnabled).toBe(false);
		expect(remapFlowPayload("automation:fluxo-a", idMap)).toBe(
			"automation:copia-a",
		);
	});

	test("fluxo duplicado nasce em rascunho e remapeia Conectar automação", () => {
		const values = buildClonedFlowValues({
			source: {
				id: "fluxo-a",
				name: "Boas-vindas",
				description: null,
				nodes: [
					{
						id: "conectar",
						type: "ig-connect-flow",
						data: { igTargetFlowId: "fluxo-b" },
					},
				],
				edges: [],
				triggerConfig: { triggerKind: "instagram_dm" },
			},
			newId: "copia-a",
			userId: "user-1",
			tenantId: "org-1",
			deviceId: "device-destino",
			idMap: new Map([
				["fluxo-a", "copia-a"],
				["fluxo-b", "copia-b"],
			]),
		});
		expect(values.name).toBe("Boas-vindas (cópia)");
		expect(values.status).toBe("draft");
		expect(values.deviceId).toBe("device-destino");
		const nodes = values.nodes as Array<Record<string, unknown>>;
		expect((nodes[0]?.data as Record<string, unknown>).igTargetFlowId).toBe(
			"copia-b",
		);
	});
});

describe("buscar menu/ice breakers atuais da Meta", () => {
	test("parseia messenger_profile publicado", () => {
		const menu = parseRemotePersistentMenu([
			{
				persistent_menu: [
					{
						locale: "default",
						call_to_actions: [
							{ type: "postback", title: "Catálogo", payload: "menu_catalogo" },
							{ type: "web_url", title: "Site", url: "https://exemplo.com" },
							{ type: "postback", title: "", payload: "x" },
						],
					},
				],
			},
		]);
		expect(menu).toEqual([
			{ title: "Catálogo", type: "postback", payload: "menu_catalogo" },
			{ title: "Site", type: "web_url", url: "https://exemplo.com" },
		]);
		const ice = parseRemoteIceBreakers({
			data: [
				{
					ice_breakers: [
						{
							call_to_actions: [
								{ question: "Qual o preço?", payload: "ice_preco" },
							],
						},
					],
				},
			],
		});
		expect(ice).toEqual([{ question: "Qual o preço?", payload: "ice_preco" }]);
		expect(parseRemotePersistentMenu([])).toEqual([]);
	});
});

// ── Serviço: payload automation:<id>, payload URL, último fluxo, variável ──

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
		id: "fluxo-comentario",
		userId: "user-1",
		tenantId: "org-1",
		deviceId: "device-ig-1",
		name: "Isca",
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

function fakeStore(input: { lastFlowId?: string | null } = {}) {
	const events = new Map<string, InstagramEventRow>();
	let sequence = 0;
	const store: InstagramStore = {
		async findAccountByIgUserId() {
			return account;
		},
		async findAccountById() {
			return account;
		},
		async insertEventIfNew({ accountId, event }) {
			sequence += 1;
			const id = `evento-${sequence}`;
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
				optOut: false,
				lastFlowId: input.lastFlowId ?? null,
				isFollower: true,
			};
		},
		async setOptOut() {},
		async listActiveInstagramFlows() {
			return [flowRow()];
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
	};
	return store;
}

async function runEvent(
	store: InstagramStore,
	event: Parameters<typeof registerInstagramEvents>[0]["events"][number],
	extra: Partial<Parameters<typeof processInstagramEvent>[0]> = {},
) {
	const { newEventIds } = await registerInstagramEvents({
		store,
		events: [event],
	});
	const runs: Array<{ flowId: string; variables: Record<string, string> }> = [];
	const result = await processInstagramEvent({
		store,
		eventId: newEventIds[0] as string,
		runFlow: async ({ flowRow: flow, variables }) => {
			runs.push({ flowId: flow.id, variables });
			return { status: "completed", logId: "log-1" };
		},
		resumeSession: async () => false,
		...extra,
	});
	return { result, runs };
}

function dmPayloadEvent(payload: string) {
	return {
		igUserId: "999",
		eventType: "postback" as const,
		dedupeKey: `postback:${payload}`,
		igsid: "111",
		username: "lead",
		commentId: null,
		mediaId: null,
		messageId: null,
		text: payload,
		payload,
		ignored: false,
		raw: {},
	};
}

describe("payloads e re-disparo do UaiFlow no serviço", () => {
	test("payload automation:<id> dispara o fluxo ativo da conta", async () => {
		const { result, runs } = await runEvent(
			fakeStore(),
			dmPayloadEvent("automation:fluxo-comentario"),
		);
		expect(result.status).toBe("processado");
		expect(runs.map((run) => run.flowId)).toEqual(["fluxo-comentario"]);
		expect(runs[0]?.variables.is_follower).toBe("sim");
	});

	test("payload automation:<id> desconhecido não dispara nada", async () => {
		const { result, runs } = await runEvent(
			fakeStore(),
			dmPayloadEvent("automation:nao-existe"),
		);
		expect(result.status).toBe("sem_match");
		expect(runs).toEqual([]);
	});

	test("payload URL devolve o link na DM pelo canal de sistema", async () => {
		const sent: string[] = [];
		const { result, runs } = await runEvent(
			fakeStore(),
			dmPayloadEvent("https://exemplo.com/isca"),
			{
				sendSystemDm: async ({ text }) => {
					sent.push(text);
				},
			},
		);
		expect(result.status).toBe("processado");
		expect(sent[0]).toContain("https://exemplo.com/isca");
		expect(runs).toEqual([]);
	});

	test("DM com a palavra reentra no último fluxo (gatilho de comentário)", async () => {
		const { result, runs } = await runEvent(
			fakeStore({ lastFlowId: "fluxo-comentario" }),
			{
				...dmPayloadEvent(""),
				eventType: "dm" as const,
				dedupeKey: "dm:mid-1",
				text: "eu quero",
				payload: null,
				messageId: "mid-1",
			},
		);
		expect(result.status).toBe("processado");
		expect(runs.map((run) => run.flowId)).toEqual(["fluxo-comentario"]);
	});
});
