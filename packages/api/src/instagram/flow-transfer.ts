/**
 * Exportar/importar fluxo em JSON (frente Instagram, item 9).
 *
 * Formato do CRM: { formato, versao, exportadoEm, fluxo: { nome,
 * descricao, triggerType, triggerConfig, nodes, edges } }. Segredos
 * nunca saem na exportação (token do gatilho webhook e segredo do bloco
 * Chamar webhook são removidos) e a importação valida estrutura, tipos
 * de bloco conhecidos e o grafo (via validateFlowGraph injetado pelo
 * router, para não criar ciclo de import). O fluxo importado nasce em
 * rascunho, sem dispositivo — publicar/ativar é passo manual.
 */

export const FLOW_EXPORT_FORMAT = "crm-unico-fluxo";
export const FLOW_EXPORT_VERSION = 1;
export const FLOW_IMPORT_MAX_BYTES = 1_000_000;

export const KNOWN_NODE_TYPES = new Set([
	"trigger",
	"send-text",
	"send-template",
	"send-image",
	"send-video",
	"send-audio",
	"send-document",
	"send-location",
	"send-reaction",
	"send-button",
	"send-list",
	"send-quick-reply",
	"send-poll",
	"condition",
	"tag-condition",
	"delay",
	"set-variable",
	"wait-for-reply",
	"random",
	"forward",
	"webhook-call",
	"end",
	"add-tag",
	"remove-tag",
	"send-email",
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
	"ig-connect-flow",
]);

export type FlowExport = {
	formato: typeof FLOW_EXPORT_FORMAT;
	versao: number;
	exportadoEm: string;
	fluxo: {
		nome: string;
		descricao: string | null;
		triggerType: string;
		triggerConfig: unknown;
		nodes: unknown[];
		edges: unknown[];
	};
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeNodeForExport(node: unknown): unknown {
	if (!isRecord(node)) return node;
	const data = isRecord(node.data) ? { ...node.data } : node.data;
	if (isRecord(data)) {
		delete data.webhookToken;
		if (isRecord(data.webhookAuth)) {
			const { secretValue: _secret, ...auth } = data.webhookAuth;
			data.webhookAuth = { ...auth, hasSecret: false };
		}
	}
	return { ...node, data };
}

export function buildFlowExport(flowRow: {
	name: string;
	description: string | null;
	triggerType: string;
	triggerConfig: unknown;
	nodes: unknown;
	edges: unknown;
}): FlowExport {
	const triggerConfig = isRecord(flowRow.triggerConfig)
		? { ...flowRow.triggerConfig }
		: flowRow.triggerConfig;
	if (isRecord(triggerConfig)) delete triggerConfig.webhookToken;
	return {
		formato: FLOW_EXPORT_FORMAT,
		versao: FLOW_EXPORT_VERSION,
		exportadoEm: new Date().toISOString(),
		fluxo: {
			nome: flowRow.name,
			descricao: flowRow.description,
			triggerType: flowRow.triggerType,
			triggerConfig: triggerConfig ?? null,
			nodes: Array.isArray(flowRow.nodes)
				? flowRow.nodes.map(sanitizeNodeForExport)
				: [],
			edges: Array.isArray(flowRow.edges) ? flowRow.edges : [],
		},
	};
}

export type FlowImportResult =
	| {
			ok: true;
			nome: string;
			descricao: string | null;
			triggerType: string;
			triggerConfig: unknown;
			nodes: Array<Record<string, unknown>>;
			edges: Array<Record<string, unknown>>;
			avisos: string[];
	  }
	| { ok: false; erro: string };

/**
 * Valida o JSON importado. `validateGraph` (validateFlowGraph do router
 * de fluxos) é opcional para testes puros; em produção o router passa.
 */
export function parseFlowImport(
	raw: unknown,
	validateGraph?: (
		nodes: Array<Record<string, unknown>>,
		edges: Array<Record<string, unknown>>,
	) => string | null,
): FlowImportResult {
	let payload: unknown = raw;
	if (typeof raw === "string") {
		if (raw.length > FLOW_IMPORT_MAX_BYTES) {
			return { ok: false, erro: "Arquivo muito grande (máximo 1 MB)" };
		}
		try {
			payload = JSON.parse(raw);
		} catch {
			return { ok: false, erro: "JSON inválido: confira o arquivo exportado" };
		}
	}
	if (!isRecord(payload)) {
		return { ok: false, erro: "Formato inválido: esperado um objeto JSON" };
	}
	if (payload.formato !== FLOW_EXPORT_FORMAT) {
		return {
			ok: false,
			erro: `Formato não reconhecido: esperado "${FLOW_EXPORT_FORMAT}" (exporte o fluxo por este CRM)`,
		};
	}
	if (payload.versao !== FLOW_EXPORT_VERSION) {
		return {
			ok: false,
			erro: `Versão ${String(payload.versao)} do arquivo não suportada (suportada: ${FLOW_EXPORT_VERSION})`,
		};
	}
	const fluxo = payload.fluxo;
	if (!isRecord(fluxo)) {
		return { ok: false, erro: 'Arquivo sem o campo "fluxo"' };
	}
	const nome = String(fluxo.nome ?? "")
		.trim()
		.slice(0, 200);
	if (!nome) return { ok: false, erro: "O fluxo importado precisa de um nome" };
	if (!Array.isArray(fluxo.nodes) || !fluxo.nodes.length) {
		return { ok: false, erro: "O fluxo importado não tem blocos" };
	}
	if (!Array.isArray(fluxo.edges)) {
		return { ok: false, erro: "O fluxo importado não tem ligações (edges)" };
	}
	if (fluxo.nodes.length > 500 || fluxo.edges.length > 1000) {
		return { ok: false, erro: "Fluxo grande demais para importar" };
	}

	const avisos: string[] = [];
	const nodes: Array<Record<string, unknown>> = [];
	const nodeIds = new Set<string>();
	for (const rawNode of fluxo.nodes) {
		if (!isRecord(rawNode) || typeof rawNode.id !== "string" || !rawNode.id) {
			return { ok: false, erro: "Há um bloco sem id no arquivo" };
		}
		if (nodeIds.has(rawNode.id)) {
			return { ok: false, erro: `Bloco com id duplicado: ${rawNode.id}` };
		}
		nodeIds.add(rawNode.id);
		const type = String(rawNode.type ?? "");
		if (!KNOWN_NODE_TYPES.has(type)) {
			return {
				ok: false,
				erro: `Tipo de bloco desconhecido neste CRM: "${type || "(vazio)"}"`,
			};
		}
		nodes.push(sanitizeNodeForExport(rawNode) as Record<string, unknown>);
	}
	const edges: Array<Record<string, unknown>> = [];
	for (const rawEdge of fluxo.edges) {
		if (
			!isRecord(rawEdge) ||
			typeof rawEdge.source !== "string" ||
			typeof rawEdge.target !== "string"
		) {
			return { ok: false, erro: "Há uma ligação inválida no arquivo" };
		}
		if (!nodeIds.has(rawEdge.source) || !nodeIds.has(rawEdge.target)) {
			return {
				ok: false,
				erro: "Há uma ligação apontando para bloco inexistente",
			};
		}
		edges.push({
			id:
				typeof rawEdge.id === "string" && rawEdge.id
					? rawEdge.id
					: `e-${rawEdge.source}-${rawEdge.target}`,
			source: rawEdge.source,
			target: rawEdge.target,
			...(typeof rawEdge.sourceHandle === "string"
				? { sourceHandle: rawEdge.sourceHandle }
				: {}),
		});
	}
	const trigger = nodes.find((node) => node.type === "trigger");
	if (!trigger) {
		return {
			ok: false,
			erro: "O fluxo importado precisa de um bloco de gatilho",
		};
	}
	const triggerData = isRecord(trigger.data) ? trigger.data : {};
	const triggerKind = String(triggerData.triggerKind ?? "");
	const triggerType = triggerKind.startsWith("instagram_")
		? "instagram"
		: ["keyword", "any_message", "webhook", "schedule"].includes(triggerKind)
			? triggerKind
			: String(fluxo.triggerType ?? "keyword");
	if (nodes.some((node) => node.type === "ig-connect-flow")) {
		avisos.push(
			"O bloco Conectar automação aponta para um fluxo da origem; confira o destino antes de ativar.",
		);
	}
	if (
		nodes.some(
			(node) =>
				node.type === "webhook-call" &&
				isRecord(node.data) &&
				isRecord(node.data.webhookAuth) &&
				node.data.webhookAuth.type !== "none",
		)
	) {
		avisos.push(
			"Segredos do bloco Chamar webhook não viajam na exportação; cadastre de novo.",
		);
	}
	if (validateGraph) {
		const graphError = validateGraph(nodes, edges);
		if (graphError) {
			// Segredo do Chamar webhook não viaja na exportação: o fluxo
			// entra em rascunho com aviso, e a ativação continua exigindo
			// o segredo recadastrado (validateFlowGraph no toggleStatus).
			const webhookSecretMissing =
				graphError.includes("Chamar webhook") &&
				graphError.includes("obrigatóri");
			if (!webhookSecretMissing) {
				return { ok: false, erro: `Fluxo inválido: ${graphError}` };
			}
			avisos.push(
				"Recadastre o segredo do bloco Chamar webhook antes de ativar o fluxo.",
			);
		}
	}
	return {
		ok: true,
		nome,
		descricao:
			typeof fluxo.descricao === "string" && fluxo.descricao.trim()
				? fluxo.descricao.trim().slice(0, 1000)
				: null,
		triggerType,
		triggerConfig: isRecord(fluxo.triggerConfig) ? fluxo.triggerConfig : null,
		nodes,
		edges,
		avisos,
	};
}
