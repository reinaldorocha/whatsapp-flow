import { describe, expect, mock, test } from "bun:test";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { makeCurrentUser, makeSession } from "../test/helpers";

process.env.DATABASE_URL ??= "postgres://user:pass@localhost:5432/test";
process.env.AUTH_SECRET ??= "x".repeat(32);
process.env.AUTH_URL ??= "http://localhost:3000";
process.env.CORS_ORIGIN ??= "http://localhost:3001";
process.env.META_WEBHOOK_VERIFY_TOKEN ??= "verify-token";
process.env.NODE_ENV = "test";

mock.module("@whatsapp-flow/whatsapp", () => ({
	connectionManager: {
		emit: mock(() => undefined),
		getConnection: mock(() => null),
	},
	derivePrivateIdentityKey: ({
		jid,
		number,
		lid,
	}: {
		jid?: string | null;
		number?: string | null;
		lid?: string | null;
	}) => {
		if (number) return `phone:${number}`;
		if (lid) return `lid:${lid}`;
		return `jid:${jid ?? "unknown"}`;
	},
	deriveThreadKey: ({
		chatType,
		chatJid,
		contactIdentityKey,
	}: {
		chatType: string;
		chatJid?: string | null;
		contactIdentityKey?: string | null;
	}) =>
		chatType === "private"
			? (contactIdentityKey ?? `jid:${chatJid ?? "unknown"}`)
			: `${chatType}:${chatJid ?? "unknown"}`,
	phoneNumberFromJid: (jid?: string | null) =>
		jid?.endsWith("@s.whatsapp.net") ? jid.split("@")[0] : null,
	sendDeviceMessage: mock(() => Promise.resolve({ provider: "baileys" })),
}));

mock.module("../engine/flow-node-secrets", () => ({
	getFlowNodeSecret: mock(() => Promise.resolve(null)),
	deleteFlowNodeSecret: mock(() => Promise.resolve()),
	deleteFlowNodeSecretsForMissingNodes: mock(() => Promise.resolve()),
	hasFlowNodeSecret: mock(() => Promise.resolve(false)),
	upsertFlowNodeSecret: mock(() => Promise.resolve()),
	WEBHOOK_AUTH_SECRET_KEY: "webhook_auth",
}));

const {
	flowRouter,
	getTriggerPayload,
	getTriggerTagIds,
	sanitizeTriggerConfigForStorage,
	validateFlowGraph,
	validateFlowGraphDiagnostics,
} = await import("./flow");

const organizationMembership = {
	tenantId: "tenant-1",
	userId: "user-1",
	role: "member",
	organization: {
		id: "tenant-1",
		name: "Organization",
		slug: "organization",
		status: "active",
	},
};

type Selection = Record<string, unknown> | undefined;

function createMockDb(selects: unknown[][]) {
	const selections: Selection[] = [];

	function query(selection?: Selection) {
		selections.push(selection);
		return {
			from() {
				return this;
			},
			innerJoin() {
				return this;
			},
			leftJoin() {
				return this;
			},
			where() {
				return this;
			},
			limit() {
				return Promise.resolve(selects.shift() ?? []);
			},
			orderBy() {
				return Promise.resolve(selects.shift() ?? []);
			},
		};
	}

	return { db: { select: query }, selections };
}

function createCaller(selects: unknown[][]) {
	const mockDb = createMockDb([
		selects[0] ?? [],
		[organizationMembership],
		[organizationMembership],
		[{ key: "organization.flows.read" }],
		...selects.slice(1),
	]);
	return {
		caller: flowRouter.createCaller({
			auth: null,
			session: makeSession(),
			db: mockDb.db,
			requestIp: "127.0.0.1",
			requestUserAgent: "bun-test",
		} as never),
		selections: mockDb.selections,
	};
}

function triggerNode() {
	return {
		id: "trigger",
		type: "trigger",
		data: { triggerKind: "any_message" },
	};
}

describe("flow ownership provenance", () => {
	test("casts the grant capability to text before coalescing with 'owner'", async () => {
		// Regression: 'owner' is not a flow_access_capability enum value, so
		// coalesce(capability, 'owner') made Postgres reject flow.list (500).
		const { caller, selections } = createCaller([[makeCurrentUser()], []]);

		await caller.list({ tenantId: "tenant-1" });

		const accessCapability = selections[4]?.accessCapability as SQL;
		const { sql } = new PgDialect().sqlToQuery(accessCapability);
		expect(sql).toBe(
			`coalesce("flow_access_grant"."capability"::text, 'owner')`,
		);
	});

	test("includes only owner display metadata in accessible flow listings", async () => {
		const { caller, selections } = createCaller([
			[makeCurrentUser()],
			[
				{
					id: "flow-1",
					name: "Support",
					ownerName: "Flow Owner",
					ownerEmail: "owner@example.com",
					accessCapability: "owner",
				},
			],
		]);

		const flows = await caller.list({ tenantId: "tenant-1" });
		expect(
			flows.map(({ id, name, accessCapability, owner }) => ({
				id,
				name,
				accessCapability,
				owner,
			})),
		).toEqual([
			{
				id: "flow-1",
				name: "Support",
				accessCapability: "owner",
				owner: { name: "Flow Owner", email: "owner@example.com" },
			},
		]);
		expect(Object.keys(selections[4] ?? {}).sort()).toEqual([
			"accessCapability",
			"createdAt",
			"description",
			"deviceId",
			"deviceName",
			"id",
			"name",
			"ownerEmail",
			"ownerName",
			"status",
			"triggerType",
			"updatedAt",
		]);
	});

	test("includes owner metadata only after verifying flow access", async () => {
		const { caller, selections } = createCaller([
			[makeCurrentUser()],
			[
				{
					id: "flow-1",
					userId: "owner-1",
					tenantId: "tenant-1",
					nodes: [],
					edges: [],
				},
			],
			[{ name: "Flow Owner", email: "owner@example.com" }],
		]);

		await expect(
			caller.getById({ tenantId: "tenant-1", id: "flow-1" }),
		).resolves.toMatchObject({
			id: "flow-1",
			accessCapability: "owner",
			owner: { name: "Flow Owner", email: "owner@example.com" },
		});
		expect(Object.keys(selections[5] ?? {}).sort()).toEqual(["email", "name"]);
	});
});

describe("flow webhook token storage", () => {
	test("removes plaintext webhook tokens from trigger config", () => {
		expect(
			sanitizeTriggerConfigForStorage("webhook", {
				webhookToken: "plaintext-token",
				path: "/incoming",
			}),
		).toEqual({ path: "/incoming" });
	});

	test("preserves non-webhook trigger config unchanged", () => {
		const triggerConfig = { webhookToken: "not-a-webhook-secret" };
		expect(sanitizeTriggerConfigForStorage("keyword", triggerConfig)).toBe(
			triggerConfig,
		);
	});
});

describe("flow trigger tag ownership inputs", () => {
	test("collects unique sender and group tag IDs from a create payload", () => {
		expect(
			getTriggerTagIds({
				groupTagIds: ["group-tag", "group-tag", 1],
				senderTagIds: ["sender-tag", "group-tag", ""],
			}),
		).toEqual(["group-tag", "sender-tag"]);
	});

	test("ignores non-object trigger configs", () => {
		expect(getTriggerTagIds(null)).toEqual([]);
		expect(getTriggerTagIds(["foreign-tag"])).toEqual([]);
	});
});

describe("validateFlowGraph interactive branches", () => {
	test("accepts an interactive option branch with a matching handle", () => {
		const nodes = [
			triggerNode(),
			{
				id: "buttons",
				type: "send-button",
				data: { buttons: [{ id: "sales", text: "Sales" }] },
			},
			{ id: "next", type: "send-text", data: { text: "ok" } },
		];
		const edges = [
			{ source: "trigger", target: "buttons" },
			{ source: "buttons", target: "next", sourceHandle: "option:sales" },
		];

		expect(validateFlowGraph(nodes, edges)).toBeNull();
	});

	test("rejects stale option handles from interactive nodes", () => {
		const nodes = [
			triggerNode(),
			{
				id: "buttons",
				type: "send-button",
				data: { buttons: [{ id: "sales", text: "Sales" }] },
			},
			{ id: "next", type: "send-text", data: { text: "ok" } },
		];
		const edges = [
			{ source: "trigger", target: "buttons" },
			{ source: "buttons", target: "next", sourceHandle: "option:old" },
		];

		expect(validateFlowGraph(nodes, edges)).toBe(
			"O bloco send-button tem uma saída de opção desatualizada",
		);
	});

	test("rejects generic outgoing edges from interactive nodes", () => {
		const nodes = [
			triggerNode(),
			{
				id: "buttons",
				type: "send-button",
				data: { buttons: [{ id: "sales", text: "Sales" }] },
			},
			{ id: "next", type: "send-text", data: { text: "ok" } },
		];
		const edges = [
			{ source: "trigger", target: "buttons" },
			{ source: "buttons", target: "next" },
		];

		expect(validateFlowGraph(nodes, edges)).toBe(
			"As saídas do bloco send-button devem usar as saídas das opções",
		);
	});

	test("reports the exact generic catalog edge without rejecting valid option branches", () => {
		const nodes = [
			triggerNode(),
			{
				id: "catalog",
				type: "send-button",
				data: {
					buttons: [
						{ id: "books", text: "Books" },
						{ id: "music", text: "Music" },
					],
				},
			},
			{ id: "books", type: "send-text", data: { text: "books" } },
			{ id: "music", type: "send-text", data: { text: "music" } },
		];
		const edges = [
			{ source: "trigger", target: "catalog" },
			{
				id: "catalog-books",
				source: "catalog",
				target: "books",
				sourceHandle: "option:books",
			},
			{
				id: "catalog-music",
				source: "catalog",
				target: "music",
				sourceHandle: "option:music",
			},
			{ id: "catalog-generic", source: "catalog", target: "books" },
		];

		expect(validateFlowGraphDiagnostics(nodes, edges)).toEqual([
			{
				issueCode: "interactive_missing_handle",
				message:
					"As saídas do bloco send-button devem usar as saídas das opções",
				nodeId: "catalog",
				edgeId: "catalog-generic",
				expectedHandles: ["option:books", "option:music"],
			},
		]);
	});

	test("reports csat generic and missing option branches separately", () => {
		const nodes = [
			triggerNode(),
			{
				id: "csat",
				type: "send-quick-reply",
				data: {
					buttons: [
						{ id: "good", text: "Good" },
						{ id: "bad", text: "Bad" },
					],
				},
			},
			{ id: "next", type: "send-text", data: { text: "thanks" } },
		];
		const edges = [
			{ source: "trigger", target: "csat" },
			{ id: "csat-generic", source: "csat", target: "next" },
			{
				id: "csat-good",
				source: "csat",
				target: "next",
				sourceHandle: "option:good",
			},
		];

		expect(validateFlowGraphDiagnostics(nodes, edges)).toEqual([
			{
				issueCode: "interactive_missing_handle",
				message:
					"As saídas do bloco send-quick-reply devem usar as saídas das opções",
				nodeId: "csat",
				edgeId: "csat-generic",
				expectedHandles: ["option:good", "option:bad"],
			},
			{
				issueCode: "interactive_missing_branch",
				message:
					"O bloco send-quick-reply precisa de uma saída conectada para option:bad",
				nodeId: "csat",
				expectedHandles: ["option:good", "option:bad"],
				missingHandles: ["option:bad"],
			},
		]);
	});

	test("accepts a fully branched list menu", () => {
		const nodes = [
			triggerNode(),
			{
				id: "menu",
				type: "send-list",
				data: {
					sections: [
						{
							rows: [
								{ id: "sales", title: "Sales" },
								{ id: "support", title: "Support" },
							],
						},
					],
				},
			},
			{ id: "next", type: "send-text", data: { text: "ok" } },
		];
		const edges = [
			{ source: "trigger", target: "menu" },
			{ source: "menu", target: "next", sourceHandle: "option:sales" },
			{ source: "menu", target: "next", sourceHandle: "option:support" },
		];

		expect(validateFlowGraphDiagnostics(nodes, edges)).toEqual([]);
		expect(validateFlowGraph(nodes, edges)).toBeNull();
	});

	test("validates poll configuration and requires every poll option branch", () => {
		const nodes = [
			triggerNode(),
			{
				id: "poll",
				type: "send-poll",
				data: {
					question: " ",
					options: [
						{ id: "yes", text: "Same" },
						{ id: "yes", text: "Same" },
					],
					timeoutMinutes: 0,
					replyWarnings: [{ afterMinutes: 1, message: "Reminder" }],
				},
			},
			{ id: "next", type: "send-text", data: { text: "ok" } },
		];
		const edges = [
			{ source: "trigger", target: "poll" },
			{
				id: "poll-yes",
				source: "poll",
				target: "next",
				sourceHandle: "option:yes",
			},
		];

		const diagnostics = validateFlowGraphDiagnostics(nodes, edges);
		expect(diagnostics.map((diagnostic) => diagnostic.issueCode)).toEqual([
			"poll_invalid_question",
			"poll_duplicate_option_id",
			"poll_duplicate_option_label",
			"poll_invalid_timeout",
		]);
		expect(validateFlowGraph(nodes, edges)).toBe(
			"O bloco Enquete precisa de uma pergunta não vazia de até 255 caracteres",
		);
	});

	test("rejects poll option IDs with surrounding whitespace", () => {
		const nodes = [
			triggerNode(),
			{
				id: "poll",
				type: "send-poll",
				data: {
					question: "Choose one",
					options: [
						{ id: " yes ", text: "Yes" },
						{ id: "no", text: "No" },
					],
				},
			},
			{ id: "next", type: "send-text", data: { text: "ok" } },
		];
		const edges = [
			{ source: "trigger", target: "poll" },
			{
				source: "poll",
				target: "next",
				sourceHandle: "option: yes ",
			},
			{
				source: "poll",
				target: "next",
				sourceHandle: "option:no",
			},
		];

		expect(
			validateFlowGraphDiagnostics(nodes, edges).map(
				(diagnostic) => diagnostic.issueCode,
			),
		).toEqual(["poll_invalid_option"]);
	});

	test("accepts a valid poll and validates warnings before its timeout", () => {
		const nodes = [
			triggerNode(),
			{
				id: "poll",
				type: "send-poll",
				data: {
					question: "How was your experience?",
					options: [
						{ id: "good", text: "Good" },
						{ id: "bad", text: "Bad" },
					],
					timeoutMinutes: 10,
					replyWarnings: [{ afterMinutes: 10, message: "Reminder" }],
				},
			},
			{ id: "next", type: "send-text", data: { text: "ok" } },
		];
		const edges = [
			{ source: "trigger", target: "poll" },
			{ source: "poll", target: "next", sourceHandle: "option:good" },
			{ source: "poll", target: "next", sourceHandle: "option:bad" },
		];

		expect(validateFlowGraphDiagnostics(nodes, edges)).toEqual([
			{
				issueCode: "poll_invalid_warning",
				message:
					"Os avisos do bloco Enquete devem ser válidos e anteriores ao tempo limite",
				nodeId: "poll",
			},
		]);
	});

	test("accepts a valid, fully branched poll", () => {
		const nodes = [
			triggerNode(),
			{
				id: "poll",
				type: "send-poll",
				data: {
					question: "How was your experience?",
					options: [
						{ id: "good", text: "Good" },
						{ id: "bad", text: "Bad" },
					],
					timeoutMinutes: 10,
					replyWarnings: [{ afterMinutes: 5, message: "Reminder" }],
				},
			},
			{ id: "next", type: "send-text", data: { text: "ok" } },
		];
		const edges = [
			{ source: "trigger", target: "poll" },
			{ source: "poll", target: "next", sourceHandle: "option:good" },
			{ source: "poll", target: "next", sourceHandle: "option:bad" },
		];

		expect(validateFlowGraphDiagnostics(nodes, edges)).toEqual([]);
		expect(validateFlowGraph(nodes, edges)).toBeNull();
	});

	test("keeps condition true and false branch validation", () => {
		const nodes = [
			triggerNode(),
			{
				id: "condition",
				type: "condition",
				data: { field: "message.text", value: "yes" },
			},
			{ id: "yes", type: "send-text", data: { text: "yes" } },
			{ id: "no", type: "send-text", data: { text: "no" } },
		];
		const edges = [
			{ source: "trigger", target: "condition" },
			{ source: "condition", target: "yes", sourceHandle: "true" },
			{ source: "condition", target: "no", sourceHandle: "false" },
		];

		expect(validateFlowGraph(nodes, edges)).toBeNull();
	});
});

describe("validateFlowGraph blocos de tag e e-mail", () => {
	const endNode = { id: "end", type: "end", data: {} };

	test("aceita add-tag, remove-tag, tag-condition e send-email válidos", () => {
		const nodes = [
			triggerNode(),
			{ id: "add", type: "add-tag", data: { tagName: "vip" } },
			{ id: "cond", type: "tag-condition", data: { tagName: "vip" } },
			{
				id: "mail",
				type: "send-email",
				data: { emailSubject: "Oi", emailBody: "Corpo" },
			},
			{ id: "rm", type: "remove-tag", data: { tagName: "vip" } },
			endNode,
		];
		const edges = [
			{ source: "trigger", target: "add" },
			{ source: "add", target: "cond" },
			{ source: "cond", target: "mail", sourceHandle: "true" },
			{ source: "cond", target: "rm", sourceHandle: "false" },
			{ source: "mail", target: "end" },
			{ source: "rm", target: "end" },
		];
		expect(validateFlowGraph(nodes, edges)).toBeNull();
	});

	test("exige nome da tag nos blocos de tag", () => {
		for (const type of ["add-tag", "remove-tag", "tag-condition"]) {
			const nodes = [
				triggerNode(),
				{ id: "n", type, data: { tagName: " " } },
				endNode,
			];
			const edges = [
				{ source: "trigger", target: "n" },
				{ source: "n", target: "end", sourceHandle: "true" },
				{ source: "n", target: "end", sourceHandle: "false" },
			];
			expect(validateFlowGraph(nodes, edges)).toContain("nome da tag");
		}
	});

	test("exige saídas true/false na condição por tag", () => {
		const nodes = [
			triggerNode(),
			{ id: "cond", type: "tag-condition", data: { tagName: "vip" } },
			endNode,
		];
		const edges = [
			{ source: "trigger", target: "cond" },
			{ source: "cond", target: "end", sourceHandle: "true" },
		];
		expect(validateFlowGraph(nodes, edges)).toBe(
			"O bloco Condição por tag precisa de uma saída falsa (false)",
		);
	});

	test("exige assunto e corpo no bloco Enviar e-mail", () => {
		const base = [triggerNode(), endNode];
		const edges = [
			{ source: "trigger", target: "mail" },
			{ source: "mail", target: "end" },
		];
		expect(
			validateFlowGraph(
				[...base, { id: "mail", type: "send-email", data: { emailBody: "x" } }],
				edges,
			),
		).toContain("assunto");
		expect(
			validateFlowGraph(
				[
					...base,
					{ id: "mail", type: "send-email", data: { emailSubject: "x" } },
				],
				edges,
			),
		).toContain("corpo");
	});
});

describe("validateFlowGraph Instagram", () => {
	const igTrigger = {
		id: "trigger",
		type: "trigger",
		data: {
			triggerKind: "instagram_comment",
			keywords: ["eu quero"],
			matchType: "contains",
		},
	};
	const endNode = { id: "end", type: "end", data: {} };

	test("aceita gatilho de comentário + blocos do Instagram válidos", () => {
		const nodes = [
			igTrigger,
			{
				id: "resp",
				type: "ig-reply-comment",
				data: { igText: "Te chamei na DM!" },
			},
			{ id: "cond", type: "ig-follower-condition", data: {} },
			{
				id: "dm",
				type: "ig-send-dm",
				data: {
					igText: "Aqui está o link",
					igButtonLabel: "Abrir",
					igButtonUrl: "https://exemplo",
				},
			},
			{
				id: "pedir",
				type: "ig-send-dm",
				data: { igText: "Segue o perfil e comenta de novo" },
			},
			endNode,
		];
		const edges = [
			{ source: "trigger", target: "resp" },
			{ source: "resp", target: "cond" },
			{ source: "cond", target: "dm", sourceHandle: "true" },
			{ source: "cond", target: "pedir", sourceHandle: "false" },
			{ source: "dm", target: "end" },
			{ source: "pedir", target: "end" },
		];
		expect(validateFlowGraph(nodes, edges)).toBeNull();
	});

	test("exige palavra-chave no gatilho do Instagram (exceto qualquer texto)", () => {
		const nodes = [
			{ ...igTrigger, data: { triggerKind: "instagram_dm", keywords: [] } },
			{ id: "dm", type: "ig-send-dm", data: { igText: "oi" } },
			endNode,
		];
		const edges = [
			{ source: "trigger", target: "dm" },
			{ source: "dm", target: "end" },
		];
		expect(validateFlowGraph(nodes, edges)).toContain("palavra-chave");
		const anyNodes = [
			{
				...igTrigger,
				data: { triggerKind: "instagram_dm", keywords: [], matchType: "any" },
			},
			{ id: "dm", type: "ig-send-dm", data: { igText: "oi" } },
			endNode,
		];
		expect(validateFlowGraph(anyNodes, edges)).toBeNull();
	});

	test("exige texto nos blocos de DM/resposta e saídas na condição de seguidor", () => {
		const edges = [
			{ source: "trigger", target: "n" },
			{ source: "n", target: "end" },
		];
		expect(
			validateFlowGraph(
				[igTrigger, { id: "n", type: "ig-send-dm", data: {} }, endNode],
				edges,
			),
		).toContain("Enviar DM");
		expect(
			validateFlowGraph(
				[igTrigger, { id: "n", type: "ig-reply-comment", data: {} }, endNode],
				edges,
			),
		).toContain("Responder comentário");
		expect(
			validateFlowGraph(
				[
					igTrigger,
					{ id: "n", type: "ig-follower-condition", data: {} },
					endNode,
				],
				[
					{ source: "trigger", target: "n" },
					{ source: "n", target: "end", sourceHandle: "true" },
				],
			),
		).toContain("saída falsa");
	});
});

describe("validação dos blocos novos do Instagram", () => {
	const igTrigger = {
		id: "trigger",
		type: "trigger",
		data: {
			triggerKind: "instagram_comment",
			keywords: ["eu quero"],
			matchType: "contains",
		},
	};
	const endNode = { id: "end", type: "end", data: {} };

	test("aceita fluxo completo com os blocos importados", () => {
		const nodes = [
			igTrigger,
			{
				id: "pub",
				type: "ig-public-reply",
				data: { igPublicReplies: ["Te chamei na DM!", "Olha o privado"] },
			},
			{ id: "priv", type: "ig-private-reply", data: { igText: "Oi!" } },
			{
				id: "qr",
				type: "ig-quick-replies",
				data: {
					igText: "Quer?",
					igQuickReplies: [
						{ id: "1", title: "Sim", payload: "sim" },
						{ id: "2", title: "Não", payload: "nao" },
					],
				},
			},
			{
				id: "link",
				type: "ig-link",
				data: {
					igText: "Aqui",
					igButtonLabel: "Abrir",
					igButtonUrl: "https://exemplo",
				},
			},
			{
				id: "esperar",
				type: "delay",
				data: { delayMode: "random", delayMin: 5, delayMax: 15 },
			},
			endNode,
		];
		const edges = [
			{ source: "trigger", target: "pub" },
			{ source: "pub", target: "priv" },
			{ source: "priv", target: "qr" },
			{ source: "qr", target: "link", sourceHandle: "option:sim" },
			{ source: "qr", target: "esperar", sourceHandle: "option:nao" },
			{ source: "link", target: "end" },
			{ source: "esperar", target: "end" },
		];
		expect(validateFlowGraph(nodes, edges)).toBeNull();
	});

	test("exige saída conectada para cada payload/resposta rápida", () => {
		const nodes = [
			igTrigger,
			{
				id: "btn",
				type: "ig-button-message",
				data: {
					igText: "Escolha",
					igButtons: [
						{ id: "1", title: "Quero", kind: "postback", payload: "quero" },
					],
				},
			},
			endNode,
		];
		const semSaida = validateFlowGraph(nodes, [
			{ source: "trigger", target: "btn" },
		]);
		expect(semSaida).toContain("saída conectada");
		// Botão só de link não precisa de saída de opção.
		const soLink = [
			igTrigger,
			{
				id: "btn",
				type: "ig-button-message",
				data: {
					igText: "Oi",
					igButtons: [
						{ id: "1", title: "Abrir", kind: "web_url", url: "https://x" },
					],
				},
			},
			endNode,
		];
		expect(
			validateFlowGraph(soLink, [
				{ source: "trigger", target: "btn" },
				{ source: "btn", target: "end" },
			]),
		).toBeNull();
	});

	test("valida payloads únicos, destino do conectar e delay aleatório", () => {
		const edges = [
			{ source: "trigger", target: "n" },
			{ source: "n", target: "end" },
		];
		expect(
			validateFlowGraph(
				[
					igTrigger,
					{
						id: "n",
						type: "ig-quick-replies",
						data: {
							igText: "Quer?",
							igQuickReplies: [
								{ id: "1", title: "Sim", payload: "x" },
								{ id: "2", title: "Não", payload: "x" },
							],
						},
					},
					endNode,
				],
				[
					{ source: "trigger", target: "n" },
					{ source: "n", target: "end", sourceHandle: "option:x" },
				],
			),
		).toContain("únicos");
		expect(
			validateFlowGraph(
				[igTrigger, { id: "n", type: "ig-connect-flow", data: {} }, endNode],
				edges,
			),
		).toContain("fluxo de destino");
		expect(
			validateFlowGraph(
				[
					igTrigger,
					{
						id: "n",
						type: "delay",
						data: { delayMode: "random", delayMin: 20, delayMax: 5 },
					},
					endNode,
				],
				edges,
			),
		).toContain("Aguardar aleatório");
	});
});

describe("validateFlowGraph blocos do ZapRei (itens 14–16)", () => {
	const endNode = { id: "end", type: "end", data: {} };
	const edges = [
		{ source: "trigger", target: "n" },
		{ source: "n", target: "end" },
	];

	test("aceita botões copiar/link, figurinha, contato, link e grupo válidos", () => {
		const validos = [
			{
				id: "n",
				type: "send-cta-buttons",
				data: {
					bodyText: "Oi",
					ctaButtons: [
						{
							id: "b1",
							kind: "copiar",
							label: "Copiar código PIX",
							value: "{{pix_copia_e_cola}}",
						},
						{
							id: "b2",
							kind: "link",
							label: "Acessar",
							value: "{{link_acesso}}",
						},
					],
				},
			},
			{
				id: "n",
				type: "send-sticker",
				data: { mediaUrl: "https://exemplo.com/f.webp" },
			},
			{
				id: "n",
				type: "send-contact-card",
				data: { contactName: "Suporte", contactPhone: "5586999990000" },
			},
			{
				id: "n",
				type: "send-link-preview",
				data: { linkUrl: "{{link_acesso}}", text: "Acesse:" },
			},
			{
				id: "n",
				type: "send-text",
				data: {
					text: "Nova venda!",
					recipientType: "grupo",
					groupJid: "120207123456789012@g.us",
					groupName: "Vendas",
				},
			},
		];
		for (const node of validos) {
			expect(
				validateFlowGraph([triggerNode(), node, endNode], edges),
			).toBeNull();
		}
	});

	test("rejeita configuração inválida dos blocos novos", () => {
		const invalidos: [Record<string, unknown>, string][] = [
			[
				{ id: "n", type: "send-cta-buttons", data: { ctaButtons: [] } },
				"pelo menos um botão",
			],
			[
				{
					id: "n",
					type: "send-cta-buttons",
					data: {
						ctaButtons: [
							{ id: "b", kind: "link", label: "X", value: "sem-https" },
						],
					},
				},
				"URL https",
			],
			[{ id: "n", type: "send-sticker", data: { mediaUrl: "" } }, "figurinha"],
			[
				{
					id: "n",
					type: "send-contact-card",
					data: { contactName: "Suporte", contactPhone: "123" },
				},
				"telefone válido",
			],
			[
				{ id: "n", type: "send-link-preview", data: { linkUrl: "exemplo" } },
				"URL válida",
			],
			[
				{
					id: "n",
					type: "send-text",
					data: { text: "Oi", recipientType: "grupo", groupJid: "" },
				},
				"grupo válido",
			],
		];
		for (const [node, trecho] of invalidos) {
			expect(
				validateFlowGraph([triggerNode(), node as never, endNode], edges),
			).toContain(trecho);
		}
	});
});

describe("gatilho de grupo do WhatsApp", () => {
	const groupTrigger = (data: Record<string, unknown>) => ({
		id: "trigger",
		type: "trigger",
		data: { nodeType: "trigger", ...data },
	});
	const sendText = {
		id: "n1",
		type: "send-text",
		data: {
			text: "Oi {{participante_nome}}!",
			recipientType: "grupo_do_gatilho",
		},
	};
	const edges = [{ id: "e1", source: "trigger", target: "n1" }];

	test("payload do gatilho de mensagem em grupo", () => {
		const payload = getTriggerPayload([
			groupTrigger({
				triggerKind: "group_message",
				keywords: ["preço"],
				matchType: "contains",
				groupJid: "120207000000000000@g.us",
				groupName: "Clientes VIP",
				senderFilter: "numeros",
				senderNumbers: ["+55 86 99999-0000"],
			}) as never,
		]);
		expect(payload?.triggerType).toBe("group");
		expect(payload?.triggerConfig).toMatchObject({
			triggerKind: "group_message",
			groupJid: "120207000000000000@g.us",
			senderFilter: "numeros",
			senderNumbers: ["5586999990000"],
		});
	});

	test("payload de entrada/saída de participante", () => {
		for (const triggerKind of ["group_member_joined", "group_member_left"]) {
			const payload = getTriggerPayload([
				groupTrigger({ triggerKind }) as never,
			]);
			expect(payload?.triggerType).toBe("group");
			expect(payload?.triggerConfig).toMatchObject({
				triggerKind,
				groupJid: null,
			});
		}
	});

	test("validação: palavra-chave obrigatória e destinatário grupo do gatilho válido", () => {
		expect(
			validateFlowGraph(
				[
					groupTrigger({ triggerKind: "group_message", keywords: [] }) as never,
					sendText as never,
				],
				edges as never,
			),
		).toContain("palavra-chave");
		expect(
			validateFlowGraph(
				[
					groupTrigger({
						triggerKind: "group_message",
						keywords: ["preço"],
					}) as never,
					sendText as never,
				],
				edges as never,
			),
		).toBeNull();
		expect(
			validateFlowGraph(
				[
					groupTrigger({ triggerKind: "group_member_joined" }) as never,
					sendText as never,
				],
				edges as never,
			),
		).toBeNull();
	});
});
