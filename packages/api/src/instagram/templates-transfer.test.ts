import { describe, expect, test } from "bun:test";

process.env.DATABASE_URL ??= "postgres://user:pass@localhost:5432/test";
process.env.AUTH_SECRET ??= "x".repeat(32);
process.env.AUTH_URL ??= "http://localhost:3000";
process.env.CORS_ORIGIN ??= "http://localhost:3001";
process.env.NODE_ENV = "test";

const { validateFlowGraph } = await import("../routers/flow");

import { buildFlowExport, parseFlowImport } from "./flow-transfer";
import { renderDataDeletionPage, renderPrivacyPage } from "./public-pages";
import {
	buildInstagramTemplate,
	INSTAGRAM_TEMPLATES,
	listInstagramTemplates,
} from "./templates";

describe("modelos prontos de automação", () => {
	test("galeria lista os modelos do UaiFlow montados", () => {
		const templates = listInstagramTemplates();
		expect(templates.length).toBeGreaterThanOrEqual(6);
		expect(templates.map((item) => item.id)).toContain(
			"comentario-seguidor-link",
		);
		expect(templates.map((item) => item.id)).toContain("boas-vindas-padrao");
	});

	test("todo modelo monta um fluxo válido no canvas", () => {
		for (const template of INSTAGRAM_TEMPLATES) {
			const built = buildInstagramTemplate(template.id);
			expect(built).not.toBeNull();
			if (!built) continue;
			const error = validateFlowGraph(
				built.nodes as never,
				built.edges as never,
			);
			expect(error).toBeNull();
			expect(built.triggerConfig.triggerKind).toMatch(/^instagram_/);
		}
		expect(buildInstagramTemplate("nao-existe")).toBeNull();
	});
});

describe("exportar/importar fluxo em JSON", () => {
	const flowRow = {
		name: "Comentário → DM",
		description: "teste",
		triggerType: "instagram",
		triggerConfig: { triggerKind: "instagram_comment", keywords: ["quero"] },
		nodes: [
			{
				id: "trigger",
				type: "trigger",
				position: { x: 0, y: 0 },
				data: {
					triggerKind: "instagram_comment",
					keywords: ["quero"],
					matchType: "contains",
					webhookToken: "segredo-nao-sai",
				},
			},
			{
				id: "dm",
				type: "ig-send-dm",
				position: { x: 300, y: 0 },
				data: { igText: "Oi!" },
			},
			{
				id: "hook",
				type: "webhook-call",
				position: { x: 600, y: 0 },
				data: {
					webhookUrl: "https://exemplo.com/hook",
					webhookMethod: "POST",
					webhookAuth: { type: "bearer", secretValue: "token-secreto" },
				},
			},
		],
		edges: [
			{ id: "e1", source: "trigger", target: "dm" },
			{ id: "e2", source: "dm", target: "hook" },
		],
	};

	test("exportação não vaza segredos e importação faz roundtrip", () => {
		const exported = buildFlowExport(flowRow);
		const json = JSON.stringify(exported);
		expect(json).not.toContain("segredo-nao-sai");
		expect(json).not.toContain("token-secreto");
		const parsed = parseFlowImport(json, (nodes, edges) =>
			validateFlowGraph(nodes as never, edges as never),
		);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.nome).toBe("Comentário → DM");
			expect(parsed.triggerType).toBe("instagram");
			expect(parsed.nodes).toHaveLength(3);
			expect(parsed.avisos.join(" ")).toContain("Segredos");
		}
	});

	test("importação recusa formato, versão, bloco e ligação inválidos", () => {
		expect(parseFlowImport("{quebrado").ok).toBe(false);
		expect(
			parseFlowImport(JSON.stringify({ formato: "outro", versao: 1 })).ok,
		).toBe(false);
		const exported = buildFlowExport(flowRow);
		const wrongVersion = { ...exported, versao: 99 };
		expect(parseFlowImport(JSON.stringify(wrongVersion)).ok).toBe(false);
		const unknownNode = buildFlowExport({
			...flowRow,
			nodes: [
				...flowRow.nodes,
				{
					id: "x",
					type: "bloco-inventado",
					position: { x: 0, y: 0 },
					data: {},
				},
			],
		});
		const parsedUnknown = parseFlowImport(JSON.stringify(unknownNode));
		expect(parsedUnknown.ok).toBe(false);
		if (!parsedUnknown.ok) {
			expect(parsedUnknown.erro).toContain("desconhecido");
		}
		const brokenEdge = buildFlowExport({
			...flowRow,
			edges: [{ id: "e", source: "trigger", target: "sumiu" }],
		});
		expect(parseFlowImport(JSON.stringify(brokenEdge)).ok).toBe(false);
	});
});

describe("páginas públicas de privacidade e exclusão", () => {
	test("renderiza em pt-BR com nome/contato e escapa HTML", () => {
		const info = {
			displayName: "Loja <script>alert(1)</script>",
			contactEmail: "privacidade@exemplo.com",
			privacyExtra: "Texto extra da empresa.",
		};
		const privacy = renderPrivacyPage(info);
		expect(privacy).toContain("Política de Privacidade");
		expect(privacy).toContain("privacidade@exemplo.com");
		expect(privacy).toContain("Texto extra da empresa.");
		expect(privacy).not.toContain("<script>alert(1)</script>");
		expect(privacy).toContain("parar");
		const deletion = renderDataDeletionPage(info);
		expect(deletion).toContain("Exclusão de dados");
		expect(deletion).toContain("15 dias");
	});

	test("sem e-mail configurado, orienta responder na conversa", () => {
		const page = renderPrivacyPage({
			displayName: "Loja Exemplo",
			contactEmail: null,
		});
		expect(page).toContain("responda na conversa");
	});
});
