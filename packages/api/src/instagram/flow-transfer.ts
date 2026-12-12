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

import type { InstagramTriggerKind } from "./webhook";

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
	// JSON do UaiFlow antigo (uaiflow/v1 ou automação crua): converte.
	if (isUaiFlowImport(payload)) {
		const auto =
			payload.schema === "uaiflow/v1" && isRecord(payload.automation)
				? payload.automation
				: payload;
		return convertUaiFlowAutomation(auto, validateGraph);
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

/**
 * Importação do JSON do UaiFlow antigo (`uaiflow/v1`, exportado pela tela
 * Fluxos dele, ou o objeto da automação cru). Converte gatilhos (inclusive
 * vários ao mesmo tempo), palavras-chave, post, respostas públicas, portão
 * de seguidor, DM de boas-vindas, respostas rápidas, link, lembrete com
 * atraso fixo/aleatório e os blocos do editor antigo (kind) para os blocos
 * do CRM. O que não tem equivalente fiel vira aviso, nunca silêncio:
 * bloco vazio é descartado, Conectar automação mantém o id da origem e a
 * saudação aleatória de confirmação vira a primeira da lista.
 */

const UAIFLOW_LABELS: Record<string, string> = {
	trigger: "Gatilho",
	"ig-send-dm": "Enviar DM (Instagram)",
	"ig-private-reply": "Responder no privado (Instagram)",
	"ig-reply-comment": "Responder comentário (Instagram)",
	"ig-public-reply": "Resposta pública (Instagram)",
	"ig-button-message": "Botão/link/payload (Instagram)",
	"ig-quick-replies": "Respostas rápidas (Instagram)",
	"ig-link": "Link (Instagram)",
	"ig-send-media": "Enviar mídia (Instagram)",
	"ig-send-reaction": "Enviar reação (Instagram)",
	"ig-follower-condition": "Segue o perfil? (Instagram)",
	"ig-connect-flow": "Conectar automação (Instagram)",
	"add-tag": "Adicionar tag",
	delay: "Aguardar (delay)",
	end: "Fim",
};

type ConvertedNode = {
	id: string;
	type: string;
	position: { x: number; y: number };
	deletable?: boolean;
	data: Record<string, unknown>;
};
type ConvertedEdge = {
	id: string;
	source: string;
	target: string;
	sourceHandle?: string;
};

function uaiflowNode(
	id: string,
	type: string,
	x: number,
	y: number,
	data: Record<string, unknown> = {},
): ConvertedNode {
	return {
		id,
		type,
		position: { x, y },
		...(type === "trigger" ? { deletable: false } : {}),
		data: {
			id,
			nodeType: type,
			label: UAIFLOW_LABELS[type] ?? type,
			category:
				type === "trigger"
					? "trigger"
					: type === "delay" || type === "ig-follower-condition"
						? "logic"
						: "action",
			...data,
		},
	};
}

function uaiflowEdge(
	source: string,
	target: string,
	sourceHandle?: string,
): ConvertedEdge {
	return {
		id: `e-${source}-${sourceHandle ?? "out"}-${target}`,
		source,
		target,
		...(sourceHandle ? { sourceHandle } : {}),
	};
}

function str(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}
function strList(value: unknown): string[] {
	return Array.isArray(value)
		? value.map((item) => String(item ?? "").trim()).filter(Boolean)
		: [];
}
function num(value: unknown): number {
	const parsed = Number(value ?? 0);
	return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function delayData(
	mode: unknown,
	fixedSeconds: number,
	minSeconds: number,
	maxSeconds: number,
): Record<string, unknown> | null {
	if (mode === "random" && (minSeconds > 0 || maxSeconds > 0)) {
		const min = Math.min(
			minSeconds || fixedSeconds,
			maxSeconds || fixedSeconds,
		);
		const max = Math.max(
			minSeconds || fixedSeconds,
			maxSeconds || fixedSeconds,
		);
		if (max <= 0) return null;
		return {
			delayMode: "random",
			delayValue: fixedSeconds,
			delayMin: min,
			delayMax: max,
			delayUnit: "seconds",
		};
	}
	if (fixedSeconds <= 0) return null;
	return {
		delayMode: "fixed",
		delayValue: fixedSeconds,
		delayMin: fixedSeconds,
		delayMax: fixedSeconds,
		delayUnit: "seconds",
	};
}

export function isUaiFlowImport(payload: Record<string, unknown>): boolean {
	if (payload.schema === "uaiflow/v1" && isRecord(payload.automation)) {
		return true;
	}
	// Objeto da automação cru (o importador antigo também aceitava).
	return (
		Array.isArray(payload.triggers) ||
		typeof payload.welcome_dm === "string" ||
		Array.isArray(payload.flow_nodes)
	);
}

export function convertUaiFlowAutomation(
	auto: Record<string, unknown>,
	validateGraph?: (
		nodes: Array<Record<string, unknown>>,
		edges: Array<Record<string, unknown>>,
	) => string | null,
): FlowImportResult {
	const avisos: string[] = [
		"Fluxo importado do UaiFlow: confira gatilho, textos e links antes de ativar (nasce em rascunho, sem conta).",
	];
	const nome = (str(auto.name) || "Fluxo importado do UaiFlow").slice(0, 200);
	const triggerKinds = [
		...new Set(
			strList(auto.triggers)
				.map((trigger) =>
					trigger === "comments"
						? "instagram_comment"
						: trigger === "story"
							? "instagram_story"
							: trigger === "dm"
								? "instagram_dm"
								: null,
				)
				.filter((kind): kind is InstagramTriggerKind => Boolean(kind)),
		),
	];
	if (!triggerKinds.length) triggerKinds.push("instagram_comment");
	if (triggerKinds.length > 1) {
		avisos.push(
			"A automação tinha mais de um gatilho (comentário/DM/story); todos foram mantidos no motor, mas o editor mostra só o primeiro — salvar pelo editor pode reduzir para um.",
		);
	}
	const keywords = strList(auto.keywords);
	const matchType =
		auto.match_type === "exact" || auto.match_type === "any"
			? auto.match_type
			: "contains";
	const postIds = [
		...new Set(
			str(auto.post_id)
				.split(/[\r\n,]+/)
				.map((item) => item.trim())
				.filter(Boolean),
		),
	];
	const triggerConfig = {
		triggerKind: triggerKinds[0],
		triggerKinds,
		keywords,
		matchType,
		postId: postIds[0] ?? null,
		postIds,
		tagNames: [] as string[],
	};
	const trigger = uaiflowNode("trigger", "trigger", 40, 160, {
		...triggerConfig,
		keyword: keywords[0] ?? "",
	});

	const publicReplies = strList(auto.public_replies);
	const publicReplyMode =
		auto.public_reply_mode === "fixed" ? "fixed" : "random";
	const welcomeDm = str(auto.welcome_dm);
	const quickReplyLabel = str(auto.quick_reply_label);
	const quickReplies = (
		Array.isArray(auto.quick_replies) ? auto.quick_replies : []
	)
		.filter(isRecord)
		.map((reply, index) => ({
			id: `qr_${index + 1}`,
			title: str(reply.title).slice(0, 20),
			payload: str(reply.payload) || str(reply.title),
		}))
		.filter((reply) => reply.title && reply.payload)
		.slice(0, 13);
	const linkText = str(auto.link_text);
	const linkButtonLabel = str(auto.link_button_label) || "Abrir link";
	const linkUrl = str(auto.link_url);
	const requireFollower = auto.require_follower === true;
	const gateData = {
		igGateText: requireFollower ? str(auto.non_follower_dm) : "",
		igGateFollowLabel: str(auto.non_follower_button_label) || "🔗 Seguir Agora",
		igGateConfirmLabel: "✅ Já Segui",
		igGateFollowUrl: "",
	};
	const replyDelay = delayData(
		auto.reply_delay_mode,
		num(auto.reply_delay_seconds),
		num(auto.reply_delay_min_seconds),
		num(auto.reply_delay_max_seconds),
	);
	const reminderSeconds =
		num(auto.reminder_delay_seconds) || num(auto.reminder_delay_minutes) * 60;
	const reminderDelay = delayData(
		auto.reminder_delay_mode,
		reminderSeconds,
		num(auto.reminder_delay_min_seconds) || reminderSeconds,
		num(auto.reminder_delay_max_seconds) || reminderSeconds,
	);
	const reminderText = str(auto.reminder_text);

	const nodes: ConvertedNode[] = [trigger];
	const edges: ConvertedEdge[] = [];
	const addEdge = (source: string, target: string, handle?: string) => {
		if (source === target) return;
		if (
			edges.some(
				(edge) =>
					edge.source === source &&
					edge.target === target &&
					edge.sourceHandle === handle,
			)
		) {
			return;
		}
		edges.push(uaiflowEdge(source, target, handle));
	};

	const rawNodes = (
		Array.isArray(auto.flow_nodes) ? auto.flow_nodes : []
	).filter(isRecord);
	const rawEdges = (
		Array.isArray(auto.flow_edges) ? auto.flow_edges : []
	).filter(isRecord);
	const hasGraph = rawNodes.some((node) =>
		[
			"publicReply",
			"commentReply",
			"privateReply",
			"dm",
			"buttonMessage",
			"mediaMessage",
			"link",
			"reminder",
			"tagAction",
			"automationLink",
			"reaction",
			"condition",
		].includes(str(node.kind)),
	);

	if (hasGraph) {
		// ── Grafo do editor antigo ──────────────────────────────────────
		const dropped = new Set<string>();
		const converted = new Map<string, ConvertedNode>();
		const extraBefore = new Map<string, ConvertedNode>();
		let column = 0;
		for (const raw of rawNodes) {
			const id = str(raw.id);
			const kind = str(raw.kind);
			if (!id || converted.has(id) || dropped.has(id)) continue;
			const config = isRecord(raw.config) ? raw.config : {};
			const position = isRecord(raw.position) ? raw.position : {};
			const x = Number(position.x) || 320 + column * 280;
			const y = Number(position.y) || 160;
			column += 1;
			const drop = (reason?: string) => {
				dropped.add(id);
				if (reason) avisos.push(reason);
			};
			switch (kind) {
				case "trigger":
				case "keywords":
					drop();
					break;
				case "quickReplies": {
					// Anexava as respostas à DM anterior: funde nela quando dá.
					const incoming = rawEdges
						.filter((edge) => str(edge.target) === id)
						.map((edge) => converted.get(str(edge.source)))
						.find(
							(node) =>
								node &&
								(node.type === "ig-send-dm" ||
									node.type === "ig-private-reply"),
						);
					const replies = quickReplies.length
						? quickReplies
						: quickReplyLabel
							? [
									{
										id: "qr_1",
										title: quickReplyLabel.slice(0, 20),
										payload: quickReplyLabel,
									},
								]
							: [];
					if (incoming && replies.length) {
						incoming.type = "ig-quick-replies";
						incoming.data = {
							...incoming.data,
							nodeType: "ig-quick-replies",
							label: UAIFLOW_LABELS["ig-quick-replies"],
							igQuickReplies: replies,
						};
						delete incoming.data.igQuickReplyLabel;
						drop();
					} else if (replies.length) {
						converted.set(
							id,
							uaiflowNode(id, "ig-quick-replies", x, y, {
								igText: str(config.text) || "Toque em uma opção:",
								igQuickReplies: replies,
								timeoutMinutes: 1440,
								replyWarnings: [],
							}),
						);
					} else {
						drop("Bloco Respostas rápidas sem respostas foi descartado.");
					}
					break;
				}
				case "publicReply":
					if (!publicReplies.length) {
						drop("Bloco Resposta pública sem textos foi descartado.");
						break;
					}
					converted.set(
						id,
						uaiflowNode(id, "ig-public-reply", x, y, {
							igPublicReplies: publicReplies,
							igPublicReplyMode: publicReplyMode,
						}),
					);
					break;
				case "commentReply":
					if (!str(config.text)) {
						drop("Bloco Responder comentário sem texto foi descartado.");
						break;
					}
					converted.set(
						id,
						uaiflowNode(id, "ig-reply-comment", x, y, {
							igText: str(config.text),
						}),
					);
					break;
				case "privateReply":
					if (!str(config.text)) {
						drop("Bloco Responder no privado sem texto foi descartado.");
						break;
					}
					converted.set(
						id,
						uaiflowNode(id, "ig-private-reply", x, y, {
							igText: str(config.text),
						}),
					);
					break;
				case "dm":
					if (!welcomeDm) {
						drop(
							"Bloco Enviar mensagem sem texto de boas-vindas foi descartado.",
						);
						break;
					}
					converted.set(
						id,
						uaiflowNode(id, "ig-send-dm", x, y, {
							igText: welcomeDm,
							...(quickReplyLabel && !quickReplies.length
								? { igQuickReplyLabel: quickReplyLabel }
								: {}),
						}),
					);
					break;
				case "buttonMessage": {
					const title = str(config.buttonLabel).slice(0, 20);
					const url = str(config.url);
					const payload = str(config.payload);
					if (!str(config.text) || !title || (!url && !payload)) {
						drop("Bloco Botão/link/payload incompleto foi descartado.");
						break;
					}
					converted.set(
						id,
						uaiflowNode(id, "ig-button-message", x, y, {
							igText: str(config.text),
							igButtons: [
								{
									id: "btn_1",
									title,
									kind: url ? "web_url" : "postback",
									url,
									payload,
								},
							],
							timeoutMinutes: 1440,
							replyWarnings: [],
						}),
					);
					break;
				}
				case "mediaMessage":
					if (!str(config.mediaUrl)) {
						drop("Bloco Enviar mídia sem URL foi descartado.");
						break;
					}
					converted.set(
						id,
						uaiflowNode(id, "ig-send-media", x, y, {
							igText: str(config.text),
							igMediaUrl: str(config.mediaUrl),
							igMediaType:
								config.mediaType === "audio" ||
								config.mediaType === "video" ||
								config.mediaType === "gif"
									? config.mediaType
									: "image",
						}),
					);
					break;
				case "reaction":
					converted.set(
						id,
						uaiflowNode(id, "ig-send-reaction", x, y, {
							igReactionEmoji:
								str(config.reactionEmoji) === "<3"
									? "❤️"
									: str(config.reactionEmoji) || "❤️",
						}),
					);
					avisos.push(
						"O bloco Enviar reação não executava no UaiFlow; no CRM ele reage à última DM recebida — confira a posição dele no fluxo.",
					);
					break;
				case "link":
					if (!linkUrl) {
						drop("Bloco Link sem URL foi descartado.");
						break;
					}
					converted.set(
						id,
						uaiflowNode(id, "ig-link", x, y, {
							igText: linkText || "Aqui está o link que você pediu:",
							igButtonLabel: linkButtonLabel,
							igButtonUrl: linkUrl,
						}),
					);
					break;
				case "reminder": {
					if (!reminderText) {
						drop("Bloco Esperar/lembrete sem texto foi descartado.");
						break;
					}
					const delayId = `${id}-espera`;
					converted.set(
						delayId,
						uaiflowNode(
							delayId,
							"delay",
							x,
							y,
							reminderDelay ?? {
								delayMode: "fixed",
								delayValue: 0,
								delayUnit: "seconds",
							},
						),
					);
					converted.set(
						id,
						uaiflowNode(id, "ig-send-dm", x + 240, y, {
							igText: reminderText,
						}),
					);
					addEdge(delayId, id);
					// Quem apontava para o lembrete passa pela espera antes.
					extraBefore.set(id, converted.get(delayId) as ConvertedNode);
					break;
				}
				case "condition":
					converted.set(
						id,
						uaiflowNode(id, "ig-follower-condition", x, y, gateData),
					);
					break;
				case "tagAction":
					if (!str(config.tagName)) {
						drop("Bloco Adicionar etiqueta sem nome foi descartado.");
						break;
					}
					converted.set(
						id,
						uaiflowNode(id, "add-tag", x, y, { tagName: str(config.tagName) }),
					);
					break;
				case "automationLink":
					if (!str(config.automationId)) {
						drop("Bloco Conectar automação sem destino foi descartado.");
						break;
					}
					converted.set(
						id,
						uaiflowNode(id, "ig-connect-flow", x, y, {
							igTargetFlowId: str(config.automationId),
						}),
					);
					avisos.push(
						"O bloco Conectar automação aponta para o id do UaiFlow; troque pelo fluxo correspondente neste CRM.",
					);
					break;
				case "end":
					converted.set(id, uaiflowNode(id, "end", x, y));
					break;
				default:
					drop(`Bloco desconhecido do UaiFlow ("${kind}") foi descartado.`);
			}
			// Atraso próprio do bloco (commentReply/privateReply no editor).
			const ownDelay = delayData(
				config.delayMode,
				num(config.delayValue) *
					(config.delayUnit === "hours"
						? 3600
						: config.delayUnit === "minutes"
							? 60
							: 1),
				num(config.delayMin) *
					(config.delayUnit === "hours"
						? 3600
						: config.delayUnit === "minutes"
							? 60
							: 1),
				num(config.delayMax) *
					(config.delayUnit === "hours"
						? 3600
						: config.delayUnit === "minutes"
							? 60
							: 1),
			);
			if (ownDelay && converted.has(id) && !extraBefore.has(id)) {
				const delayId = `${id}-espera`;
				const delayNode = uaiflowNode(delayId, "delay", x - 240, y, ownDelay);
				converted.set(delayId, delayNode);
				extraBefore.set(id, delayNode);
				addEdge(delayId, id);
			}
		}
		for (const node of converted.values()) nodes.push(node);

		const resolveTargets = (id: string, seen = new Set<string>()): string[] => {
			if (converted.has(id)) return [extraBefore.get(id)?.id ?? id];
			if (seen.has(id)) return [];
			seen.add(id);
			return rawEdges
				.filter((edge) => str(edge.source) === id)
				.flatMap((edge) => resolveTargets(str(edge.target), seen));
		};
		for (const rawEdge of rawEdges) {
			const source = str(rawEdge.source);
			const target = str(rawEdge.target);
			const handle = str(rawEdge.sourceHandle);
			const targets = resolveTargets(target);
			if (!targets.length) continue;
			if (dropped.has(source) || !converted.has(source)) {
				// Saída de bloco descartado (gatilho/palavra-chave/respostas
				// rápidas): quem entrava nele segue para os alvos dele; a
				// entrada do grafo é o gatilho do CRM.
				const sources = rawEdges
					.filter((edge) => str(edge.target) === source)
					.map((edge) => str(edge.source))
					.filter((id) => converted.has(id));
				if (!sources.length) {
					for (const resolved of targets) addEdge("trigger", resolved);
				}
				continue;
			}
			const sourceNode = converted.get(source) as ConvertedNode;
			for (const resolved of targets) {
				if (sourceNode.type === "ig-follower-condition") {
					addEdge(
						source,
						resolved,
						handle === "no" || handle === "false" ? "false" : "true",
					);
				} else if (sourceNode.type === "ig-quick-replies") {
					const replies = Array.isArray(sourceNode.data.igQuickReplies)
						? (sourceNode.data.igQuickReplies as Array<Record<string, unknown>>)
						: [];
					for (const reply of replies) {
						addEdge(source, resolved, `option:${String(reply.payload)}`);
					}
					if (!replies.length) addEdge(source, resolved);
				} else if (sourceNode.type === "ig-button-message") {
					const buttons = Array.isArray(sourceNode.data.igButtons)
						? (sourceNode.data.igButtons as Array<Record<string, unknown>>)
						: [];
					const postbacks = buttons.filter(
						(button) => button.kind === "postback",
					);
					if (postbacks.length) {
						for (const button of postbacks) {
							addEdge(source, resolved, `option:${String(button.payload)}`);
						}
					} else {
						addEdge(source, resolved);
					}
				} else {
					addEdge(source, resolved);
				}
			}
		}
		if (!edges.some((edge) => edge.source === "trigger")) {
			const first = [...converted.values()].find(
				(node) => !edges.some((edge) => edge.target === node.id),
			);
			if (first) addEdge("trigger", first.id);
		}
	} else {
		// ── Automação clássica (sem grafo): monta o fluxo equivalente ──
		let x = 320;
		let previous = "trigger";
		let previousHandle: string | undefined;
		const chain = (node: ConvertedNode) => {
			nodes.push(node);
			addEdge(previous, node.id, previousHandle);
			previous = node.id;
			previousHandle = undefined;
			x += 280;
		};
		if (replyDelay) {
			chain(uaiflowNode("espera-inicial", "delay", x, 160, replyDelay));
			avisos.push(
				"O atraso de resposta virou um bloco Aguardar no início; no UaiFlow ele atrasava cada envio a partir do evento.",
			);
		}
		if (publicReplies.length && triggerKinds.includes("instagram_comment")) {
			chain(
				uaiflowNode("resposta-publica", "ig-public-reply", x, 160, {
					igPublicReplies: publicReplies,
					igPublicReplyMode: publicReplyMode,
				}),
			);
		}
		if (requireFollower) {
			const gate = uaiflowNode(
				"seguidor",
				"ig-follower-condition",
				x,
				160,
				gateData,
			);
			nodes.push(gate);
			addEdge(previous, gate.id, previousHandle);
			const end = uaiflowNode("fim-nao-segue", "end", x, 340);
			nodes.push(end);
			addEdge(gate.id, end.id, "false");
			previous = gate.id;
			previousHandle = "true";
			x += 280;
			const greetings = strList(auto.follower_confirmation_greetings);
			const confirmation = str(auto.follower_confirmation_text);
			if (confirmation && triggerKinds.includes("instagram_comment")) {
				chain(
					uaiflowNode("confirmacao", "ig-send-dm", x, 160, {
						igText: `${greetings[0] ?? "Oii"} ${confirmation}`.trim(),
					}),
				);
				if (greetings.length > 1) {
					avisos.push(
						"As saudações aleatórias de confirmação viraram a primeira da lista no bloco de confirmação.",
					);
				}
			}
		}
		if (welcomeDm) {
			if (quickReplies.length) {
				const node = uaiflowNode("boas-vindas", "ig-quick-replies", x, 160, {
					igText: welcomeDm,
					igQuickReplies: quickReplies,
					timeoutMinutes: 1440,
					replyWarnings: [],
				});
				nodes.push(node);
				addEdge(previous, node.id, previousHandle);
				previous = node.id;
				previousHandle = undefined;
				x += 280;
				// Cada toque segue para o próximo passo (link/lembrete/fim);
				// payload URL/automation:<id> também é tratado no webhook.
				const nextId = linkUrl
					? "link"
					: reminderText
						? "espera-lembrete"
						: "fim";
				for (const reply of quickReplies) {
					addEdge(node.id, nextId, `option:${reply.payload}`);
				}
				previous = "__quick__";
			} else {
				chain(
					uaiflowNode("boas-vindas", "ig-send-dm", x, 160, {
						igText: welcomeDm,
						...(quickReplyLabel ? { igQuickReplyLabel: quickReplyLabel } : {}),
					}),
				);
			}
		}
		if (linkUrl) {
			const node = uaiflowNode("link", "ig-link", x, 160, {
				igText: linkText || "Aqui está o link que você pediu:",
				igButtonLabel: linkButtonLabel,
				igButtonUrl: linkUrl,
			});
			nodes.push(node);
			if (previous !== "__quick__") addEdge(previous, node.id, previousHandle);
			previous = node.id;
			previousHandle = undefined;
			x += 280;
		}
		if (reminderText) {
			const wait = uaiflowNode(
				"espera-lembrete",
				"delay",
				x,
				160,
				reminderDelay ?? {
					delayMode: "fixed",
					delayValue: 0,
					delayUnit: "seconds",
				},
			);
			nodes.push(wait);
			if (previous !== "__quick__") addEdge(previous, wait.id, previousHandle);
			x += 280;
			const node = uaiflowNode("lembrete", "ig-send-dm", x, 160, {
				igText: reminderText,
			});
			nodes.push(node);
			addEdge(wait.id, node.id);
			previous = node.id;
			previousHandle = undefined;
			x += 280;
		}
		if (previous === "__quick__" && !linkUrl && !reminderText) {
			nodes.push(uaiflowNode("fim", "end", x, 160));
		}
		if (nodes.length === 1) {
			return {
				ok: false,
				erro: "A automação do UaiFlow não tem textos/blocos para importar",
			};
		}
	}

	// Portão de seguidor precisa das duas saídas no CRM.
	for (const node of nodes.filter(
		(item) => item.type === "ig-follower-condition",
	)) {
		for (const handle of ["true", "false"] as const) {
			if (
				!edges.some(
					(edge) => edge.source === node.id && edge.sourceHandle === handle,
				)
			) {
				const endId = `fim-${node.id}-${handle}`;
				if (!nodes.some((item) => item.id === endId)) {
					nodes.push(
						uaiflowNode(
							endId,
							"end",
							node.position.x + 280,
							node.position.y + 180,
						),
					);
				}
				addEdge(node.id, endId, handle);
			}
		}
	}

	const nodeRecords = nodes as unknown as Array<Record<string, unknown>>;
	const edgeRecords = edges as unknown as Array<Record<string, unknown>>;
	if (validateGraph) {
		const graphError = validateGraph(nodeRecords, edgeRecords);
		if (graphError) {
			return {
				ok: false,
				erro: `Fluxo do UaiFlow inválido após converter: ${graphError}`,
			};
		}
	}
	return {
		ok: true,
		nome,
		descricao: "Importado do UaiFlow (uaiflow/v1).",
		triggerType: "instagram",
		triggerConfig,
		nodes: nodeRecords,
		edges: edgeRecords,
		avisos,
	};
}
