import { createHash, randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { user } from "@whatsapp-flow/db/schema/auth";
import { tag } from "@whatsapp-flow/db/schema/contact";
import {
	device,
	flow,
	flowAccessGrant,
	flowTriggerSecret,
} from "@whatsapp-flow/db/schema/device";
import { connectionManager } from "@whatsapp-flow/whatsapp";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { requireOrganizationPermission } from "../authorization/organization";
import { validateCronExpression } from "../engine/cron";
import {
	deleteFlowNodeSecret,
	deleteFlowNodeSecretsForMissingNodes,
	hasFlowNodeSecret,
	upsertFlowNodeSecret,
	WEBHOOK_AUTH_SECRET_KEY,
} from "../engine/flow-node-secrets";
import {
	parseCtaButtons,
	resolveRecipientJid,
	validateContactCard,
	validateLinkPreview,
	validateStickerUrl,
} from "../engine/whatsapp-node-actions";
import { organizationPermissionProcedure, router } from "../index";
import { getInstagramBranchOptions } from "../instagram/node-actions";

const jsonSchema = z.unknown();

type FlowNode = {
	id: string;
	type?: string;
	data?: Record<string, unknown>;
};

export type FlowEdge = {
	id?: string;
	source: string;
	target: string;
	sourceHandle?: string | null;
};

export type FlowGraphDiagnostic = {
	issueCode: string;
	message: string;
	nodeId: string;
	edgeId?: string;
	expectedHandles?: string[];
	missingHandles?: string[];
};

function normalizeTagIds(value: unknown) {
	if (!Array.isArray(value)) return [];
	return [
		...new Set(
			value.filter(
				(item): item is string => typeof item === "string" && item.length > 0,
			),
		),
	];
}

export function getTriggerTagIds(triggerConfig: unknown) {
	if (
		!triggerConfig ||
		typeof triggerConfig !== "object" ||
		Array.isArray(triggerConfig)
	) {
		return [];
	}
	const config = triggerConfig as Record<string, unknown>;
	return [
		...new Set([
			...normalizeTagIds(config.groupTagIds),
			...normalizeTagIds(config.senderTagIds),
		]),
	];
}

function getMessageTriggerConfig(data: Record<string, unknown>) {
	const chatScope =
		data.chatScope === "private" || data.chatScope === "groups"
			? data.chatScope
			: "any";
	return {
		chatScope,
		groupTagIds: normalizeTagIds(data.groupTagIds),
		senderTagIds: normalizeTagIds(data.senderTagIds),
	};
}

async function requireTriggerTagOwnership(
	db: ReturnType<typeof import("@whatsapp-flow/db").createDb>,
	triggerConfig: unknown,
	userId: string,
	existingTriggerConfig?: unknown,
) {
	const existingTagIds = new Set(getTriggerTagIds(existingTriggerConfig));
	const tagIds = getTriggerTagIds(triggerConfig).filter(
		(tagId) => !existingTagIds.has(tagId),
	);
	if (tagIds.length === 0) return;
	const rows = await db
		.select({ id: tag.id })
		.from(tag)
		.where(and(eq(tag.userId, userId), inArray(tag.id, tagIds)));
	if (rows.length !== tagIds.length) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Tag not found" });
	}
}

export function getTriggerPayload(nodes: FlowNode[]) {
	const trigger = nodes.find((node) => node.type === "trigger");
	const data = (trigger?.data ?? {}) as Record<string, unknown>;
	const kind = data.triggerKind;

	switch (kind) {
		case "keyword":
			return {
				triggerType: "keyword" as const,
				triggerConfig: {
					keywords: parseTriggerKeywords(data),
					...getMessageTriggerConfig(data),
				},
			};
		case "any_message":
			return {
				triggerType: "any_message" as const,
				triggerConfig: getMessageTriggerConfig(data),
			};
		case "webhook":
			return {
				triggerType: "webhook" as const,
				triggerConfig: {},
			};
		case "schedule":
			return {
				triggerType: "schedule" as const,
				triggerConfig: {
					cronExpression: String(data.cronExpression ?? ""),
					contactNumber: String(data.contactNumber ?? ""),
				},
			};
		case "instagram_comment":
		case "instagram_dm":
		case "instagram_story":
			return {
				triggerType: "instagram" as const,
				triggerConfig: {
					triggerKind: kind,
					keywords: parseTriggerKeywords(data),
					matchType:
						data.matchType === "exact" || data.matchType === "any"
							? data.matchType
							: "contains",
					postId:
						typeof data.postId === "string" && data.postId.trim()
							? data.postId.trim()
							: null,
					postIds: [
						...new Set(
							[
								...(Array.isArray(data.postIds) ? data.postIds : []),
								...(typeof data.postId === "string" && data.postId.trim()
									? [data.postId]
									: []),
							]
								.map((item) => String(item).trim())
								.filter(Boolean),
						),
					],
					tagNames: [
						...new Set(
							(Array.isArray(data.tagNames) ? data.tagNames : [])
								.map((item) => String(item).trim())
								.filter(Boolean),
						),
					],
				},
			};
		case "group_message":
		case "group_member_joined":
		case "group_member_left":
			return {
				triggerType: "group" as const,
				triggerConfig: {
					triggerKind: kind,
					keywords: parseTriggerKeywords(data),
					matchType:
						data.matchType === "exact" || data.matchType === "any"
							? data.matchType
							: "contains",
					groupJid:
						typeof data.groupJid === "string" &&
						/^\d+(-\d+)?@g\.us$/.test(data.groupJid.trim())
							? data.groupJid.trim()
							: null,
					groupName:
						typeof data.groupName === "string" && data.groupName.trim()
							? data.groupName.trim()
							: null,
					senderFilter:
						data.senderFilter === "admins" || data.senderFilter === "numeros"
							? data.senderFilter
							: "qualquer",
					senderNumbers: [
						...new Set(
							(Array.isArray(data.senderNumbers)
								? data.senderNumbers
								: String(data.senderNumbers ?? "").split(/[\n,;]/)
							)
								.map((item) => String(item).replace(/\D/g, ""))
								.filter(Boolean),
						),
					],
				},
			};
		default:
			return null;
	}
}

function nonEmpty(value: unknown) {
	return typeof value === "string" && value.trim().length > 0;
}

function parseTriggerKeywords(value: unknown) {
	const data = value && typeof value === "object" ? value : null;
	const keywords =
		data && "keywords" in data && Array.isArray(data.keywords)
			? data.keywords
			: String(data && "keyword" in data ? data.keyword : (value ?? "")).split(
					/[\n,]/,
				);
	const seen = new Set<string>();
	return keywords
		.map((keyword) => String(keyword).trim())
		.filter((keyword) => {
			const key = keyword.toLowerCase();
			if (!key || seen.has(key)) return false;
			seen.add(key);
			return true;
		});
}

function normalizeNumber(value: unknown) {
	return typeof value === "string" ? value.replace(/[^\d]/g, "") : "";
}

function isValidLatitude(value: unknown) {
	const latitude = Number(value);
	return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90;
}

function isValidLongitude(value: unknown) {
	const longitude = Number(value);
	return Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

function getReplyWarnings(data: Record<string, unknown>) {
	return Array.isArray(data.replyWarnings) ? data.replyWarnings : [];
}

function validateReplyWarnings(
	data: Record<string, unknown>,
	timeoutMinutes: number,
) {
	const warnings = getReplyWarnings(data);
	for (const warning of warnings) {
		if (!warning || typeof warning !== "object") {
			return "Os avisos do bloco Aguardar resposta devem ser objetos válidos";
		}
		const warningData = warning as Record<string, unknown>;
		const afterMinutes = Number(warningData.afterMinutes);
		if (
			!Number.isInteger(afterMinutes) ||
			afterMinutes < 1 ||
			afterMinutes >= timeoutMinutes
		) {
			return "O tempo do aviso do bloco Aguardar resposta deve ser anterior ao tempo limite";
		}
		if (!nonEmpty(warningData.message)) {
			return "A mensagem do aviso do bloco Aguardar resposta não pode ficar vazia";
		}
	}
	return null;
}

const WEBHOOK_HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const BLOCKED_WEBHOOK_HEADERS = new Set([
	"authorization",
	"cookie",
	"set-cookie",
	"host",
	"content-length",
	"connection",
	"transfer-encoding",
	"content-type",
]);

type WebhookHeaderConfig = { id: string; key: string; value: string };

type WebhookAuthConfig =
	| { type: "none" }
	| { type: "bearer"; secretValue?: string; hasSecret?: boolean }
	| {
			type: "basic";
			username?: string;
			secretValue?: string;
			hasSecret?: boolean;
	  }
	| {
			type: "api_key";
			apiKeyName?: string;
			secretValue?: string;
			hasSecret?: boolean;
	  };

function getWebhookAuth(value: unknown): WebhookAuthConfig {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return { type: "none" };
	}
	const data = value as Record<string, unknown>;
	const type = data.type;
	if (type === "bearer") {
		return {
			type,
			secretValue: typeof data.secretValue === "string" ? data.secretValue : "",
			hasSecret: data.hasSecret === true,
		};
	}
	if (type === "basic") {
		return {
			type,
			username: typeof data.username === "string" ? data.username : "",
			secretValue: typeof data.secretValue === "string" ? data.secretValue : "",
			hasSecret: data.hasSecret === true,
		};
	}
	if (type === "api_key") {
		return {
			type,
			apiKeyName: typeof data.apiKeyName === "string" ? data.apiKeyName : "",
			secretValue: typeof data.secretValue === "string" ? data.secretValue : "",
			hasSecret: data.hasSecret === true,
		};
	}
	return { type: "none" };
}

function normalizeWebhookHeaders(value: unknown): WebhookHeaderConfig[] {
	if (Array.isArray(value)) {
		return value
			.map((item) => {
				const data =
					item && typeof item === "object"
						? (item as Record<string, unknown>)
						: {};
				const key = String(data.key ?? data.name ?? "").trim();
				const value = String(data.value ?? "");
				return {
					id: String(data.id ?? crypto.randomUUID()),
					key,
					value,
				};
			})
			.filter((header) => header.key.length > 0 || header.value.length > 0);
	}
	if (value && typeof value === "object") {
		return Object.entries(value as Record<string, unknown>)
			.map(([key, item]) => ({
				id: crypto.randomUUID(),
				key: key.trim(),
				value: String(item ?? ""),
			}))
			.filter((header) => header.key.length > 0 || header.value.length > 0);
	}
	return [];
}

function validateWebhookHeaderName(name: string) {
	return (
		name.length > 0 &&
		name.length <= 128 &&
		WEBHOOK_HEADER_NAME_PATTERN.test(name)
	);
}

function validateWebhookCallConfig(data: Record<string, unknown>) {
	if (!nonEmpty(data.webhookUrl))
		return "O bloco Chamar webhook precisa de uma URL";
	const method = String(data.webhookMethod ?? "POST").toUpperCase();
	if (!["GET", "POST", "PUT"].includes(method)) {
		return "O método do bloco Chamar webhook deve ser GET, POST ou PUT";
	}

	const headers = normalizeWebhookHeaders(data.webhookHeaders);
	if (headers.length > 20)
		return "O bloco Chamar webhook aceita no máximo 20 cabeçalhos";
	const seenHeaders = new Set<string>();
	for (const header of headers) {
		const key = header.key.trim();
		const lowerKey = key.toLowerCase();
		if (!validateWebhookHeaderName(key)) {
			return "Os nomes dos cabeçalhos do bloco Chamar webhook devem ser nomes HTTP válidos";
		}
		if (BLOCKED_WEBHOOK_HEADERS.has(lowerKey)) {
			return `O cabeçalho ${key} do bloco Chamar webhook deve ser configurado nas opções próprias do bloco`;
		}
		if (seenHeaders.has(lowerKey)) {
			return `O cabeçalho ${key} do bloco Chamar webhook está duplicado`;
		}
		if (header.value.length > 4096 || /[\r\n]/.test(header.value)) {
			return `O cabeçalho ${key} do bloco Chamar webhook tem um valor inválido`;
		}
		seenHeaders.add(lowerKey);
	}

	const auth = getWebhookAuth(data.webhookAuth);
	if (
		auth.type !== "none" &&
		String(data.webhookUrl ?? "")
			.trim()
			.toLowerCase()
			.startsWith("http://")
	) {
		return "URLs autenticadas do bloco Chamar webhook devem usar HTTPS";
	}
	if (auth.type === "bearer" && !auth.hasSecret) {
		return "O token Bearer do bloco Chamar webhook é obrigatório";
	}
	if (auth.type === "basic") {
		if (!auth.username?.trim())
			return "O usuário da autenticação básica do bloco Chamar webhook é obrigatório";
		if (!auth.hasSecret)
			return "A senha da autenticação básica do bloco Chamar webhook é obrigatória";
	}
	if (auth.type === "api_key") {
		const apiKeyName = auth.apiKeyName?.trim() ?? "";
		if (!validateWebhookHeaderName(apiKeyName)) {
			return "O nome do cabeçalho da chave de API do bloco Chamar webhook é inválido";
		}
		if (BLOCKED_WEBHOOK_HEADERS.has(apiKeyName.toLowerCase())) {
			return "O nome do cabeçalho da chave de API do bloco Chamar webhook é reservado";
		}
		if (seenHeaders.has(apiKeyName.toLowerCase())) {
			return "O cabeçalho da chave de API do bloco Chamar webhook duplica um cabeçalho personalizado";
		}
		if (!auth.hasSecret)
			return "O valor da chave de API do bloco Chamar webhook é obrigatório";
	}

	return null;
}

function sanitizeWebhookAuthForClient(value: unknown): WebhookAuthConfig {
	const auth = getWebhookAuth(value);
	if (auth.type === "bearer") {
		return { type: "bearer", hasSecret: auth.hasSecret };
	}
	if (auth.type === "basic") {
		return {
			type: "basic",
			username: auth.username ?? "",
			hasSecret: auth.hasSecret,
		};
	}
	if (auth.type === "api_key") {
		return {
			type: "api_key",
			apiKeyName: auth.apiKeyName ?? "",
			hasSecret: auth.hasSecret,
		};
	}
	return { type: "none" };
}

function stripWebhookAuthSecretValue(node: FlowNode) {
	if (!node.data?.webhookAuth) return node;
	return {
		...node,
		data: {
			...node.data,
			webhookAuth: sanitizeWebhookAuthForClient(node.data.webhookAuth),
		},
	};
}

function stripTriggerWebhookToken(node: FlowNode) {
	if (node.type !== "trigger" || !node.data) return node;
	const { webhookToken: _webhookToken, ...data } = node.data;
	return { ...node, data };
}

export function sanitizeTriggerConfigForStorage(
	triggerType: string | undefined,
	triggerConfig: unknown,
) {
	if (
		triggerType !== "webhook" ||
		!triggerConfig ||
		typeof triggerConfig !== "object" ||
		Array.isArray(triggerConfig)
	) {
		return triggerConfig;
	}
	const { webhookToken: _webhookToken, ...config } = triggerConfig as Record<
		string,
		unknown
	>;
	return config;
}

function generateWebhookToken() {
	return randomBytes(32).toString("base64url");
}

function hashWebhookToken(token: string) {
	return createHash("sha256").update(token).digest("hex");
}

function isWebhookCallNode(node: FlowNode) {
	return node.type === "webhook-call" || node.data?.nodeType === "webhook-call";
}

function sanitizeFlowNodesForClient(value: unknown) {
	if (!Array.isArray(value)) return value;
	return value.map((node) => {
		if (!node || typeof node !== "object") return node;
		const flowNode = node as FlowNode;
		if (!isWebhookCallNode(flowNode))
			return stripWebhookAuthSecretValue(flowNode);
		return {
			...flowNode,
			data: {
				...flowNode.data,
				nodeType: "webhook-call",
				webhookAuth: sanitizeWebhookAuthForClient(flowNode.data?.webhookAuth),
				webhookHeaders: normalizeWebhookHeaders(flowNode.data?.webhookHeaders),
			},
		};
	});
}

async function sanitizeWebhookCallNodeForStorage(
	db: ReturnType<typeof import("@whatsapp-flow/db").createDb>,
	flowId: string,
	node: FlowNode,
	previousNode?: FlowNode,
) {
	const data = node.data ?? {};
	const auth = getWebhookAuth(data.webhookAuth);
	const previousAuth = getWebhookAuth(previousNode?.data?.webhookAuth);
	const sameAuthType = auth.type === previousAuth.type;
	const secretValue = "secretValue" in auth ? (auth.secretValue ?? "") : "";
	let hasSecret = false;

	if (auth.type === "none") {
		await deleteFlowNodeSecret(db, {
			flowId,
			nodeId: node.id,
			key: WEBHOOK_AUTH_SECRET_KEY,
		});
	} else if (secretValue) {
		await upsertFlowNodeSecret(db, {
			flowId,
			nodeId: node.id,
			key: WEBHOOK_AUTH_SECRET_KEY,
			value: secretValue,
		});
		hasSecret = true;
	} else if (
		sameAuthType &&
		previousAuth.type !== "none" &&
		previousAuth.hasSecret
	) {
		hasSecret = await hasFlowNodeSecret(db, {
			flowId,
			nodeId: node.id,
			key: WEBHOOK_AUTH_SECRET_KEY,
		});
	} else {
		await deleteFlowNodeSecret(db, {
			flowId,
			nodeId: node.id,
			key: WEBHOOK_AUTH_SECRET_KEY,
		});
	}

	const webhookAuth = (() => {
		if (auth.type === "bearer") return { type: "bearer" as const, hasSecret };
		if (auth.type === "basic") {
			return {
				type: "basic" as const,
				username: auth.username?.trim() ?? "",
				hasSecret,
			};
		}
		if (auth.type === "api_key") {
			return {
				type: "api_key" as const,
				apiKeyName: auth.apiKeyName?.trim() ?? "",
				hasSecret,
			};
		}
		return { type: "none" as const };
	})();

	return {
		...node,
		data: {
			...data,
			nodeType: "webhook-call",
			webhookMethod: String(data.webhookMethod ?? "POST").toUpperCase(),
			webhookAuth,
			webhookHeaders: normalizeWebhookHeaders(data.webhookHeaders),
		},
	};
}

async function sanitizeFlowNodesForStorage(
	db: ReturnType<typeof import("@whatsapp-flow/db").createDb>,
	flowId: string,
	nodes: FlowNode[],
	previousNodes: FlowNode[],
) {
	const previousById = new Map(previousNodes.map((node) => [node.id, node]));
	const sanitized: FlowNode[] = [];
	for (const node of nodes) {
		if (isWebhookCallNode(node)) {
			sanitized.push(
				await sanitizeWebhookCallNodeForStorage(
					db,
					flowId,
					node,
					previousById.get(node.id),
				),
			);
		} else {
			sanitized.push(
				stripTriggerWebhookToken(stripWebhookAuthSecretValue(node)),
			);
		}
	}
	await deleteFlowNodeSecretsForMissingNodes(
		db,
		flowId,
		new Set(nodes.map((node) => node.id)),
	);
	return sanitized;
}

function sanitizeFlowForClient<T extends { nodes: unknown; edges?: unknown }>(
	row: T,
) {
	const nodes = Array.isArray(row.nodes) ? (row.nodes as FlowNode[]) : [];
	const edges = Array.isArray(row.edges) ? (row.edges as FlowEdge[]) : [];
	return {
		...row,
		nodes: sanitizeFlowNodesForClient(row.nodes),
		graphDiagnostics: validateFlowGraphDiagnostics(nodes, edges),
	};
}

function sanitizeFlowNodesForCopy(value: unknown) {
	if (!Array.isArray(value)) return value;
	return value.map((node) => {
		if (!node || typeof node !== "object") return node;
		const flowNode = node as FlowNode;
		if (flowNode.type === "trigger") {
			const {
				webhookToken: _webhookToken,
				cronExpression: _cronExpression,
				contactNumber: _contactNumber,
				keyword: _keyword,
				keywords: _keywords,
				chatScope: _chatScope,
				groupTagIds: _groupTagIds,
				senderTagIds: _senderTagIds,
				...data
			} = flowNode.data ?? {};
			return {
				...flowNode,
				data: {
					...data,
					triggerKind: "keyword",
					keyword: "",
					chatScope: "any",
					groupTagIds: [],
					senderTagIds: [],
				},
			};
		}
		if (!isWebhookCallNode(flowNode))
			return stripWebhookAuthSecretValue(flowNode);
		const auth = sanitizeWebhookAuthForClient(flowNode.data?.webhookAuth);
		const nextAuth =
			auth.type === "none" ? auth : { ...auth, hasSecret: false };
		return {
			...flowNode,
			data: {
				...flowNode.data,
				nodeType: "webhook-call",
				webhookAuth: nextAuth,
				webhookHeaders: normalizeWebhookHeaders(flowNode.data?.webhookHeaders),
			},
		};
	});
}

function isInteractiveNode(type: string | undefined) {
	return (
		type === "send-button" ||
		type === "send-list" ||
		type === "send-quick-reply" ||
		type === "send-poll" ||
		type === "ig-button-message" ||
		type === "ig-quick-replies"
	);
}

type InteractiveOption = { id?: unknown; text?: unknown };

function getInteractiveOptions(node: FlowNode): InteractiveOption[] {
	if (!isInteractiveNode(node.type)) return [];
	const data = node.data ?? {};
	if (node.type === "ig-button-message" || node.type === "ig-quick-replies") {
		return getInstagramBranchOptions(node.type, data, node.id).map(
			(option) => ({ id: option.id, text: option.text }),
		);
	}
	if (node.type === "send-list") {
		const sections = Array.isArray(data.sections) ? data.sections : [];
		return sections.flatMap((section) => {
			if (!section || typeof section !== "object") return [];
			const rows = (section as { rows?: unknown }).rows;
			return Array.isArray(rows)
				? rows.map((row) =>
						row && typeof row === "object"
							? {
									id: (row as { id?: unknown }).id,
									text: (row as { title?: unknown }).title,
								}
							: {},
					)
				: [];
		});
	}
	const options = node.type === "send-poll" ? data.options : data.buttons;
	return Array.isArray(options)
		? options.map((option) =>
				option && typeof option === "object"
					? {
							id: (option as { id?: unknown }).id,
							text: (option as { text?: unknown }).text,
						}
					: {},
			)
		: [];
}

function getInteractiveOptionHandles(node: FlowNode) {
	return getInteractiveOptions(node)
		.filter((option) => nonEmpty(option.id) && nonEmpty(option.text))
		.map((option) => `option:${String(option.id)}`);
}

function validatePollConfiguration(node: FlowNode): FlowGraphDiagnostic[] {
	const data = node.data ?? {};
	const diagnostics: FlowGraphDiagnostic[] = [];
	const question =
		typeof data.question === "string" ? data.question.trim() : "";
	if (!question || question.length > 255) {
		diagnostics.push({
			issueCode: "poll_invalid_question",
			message:
				"O bloco Enquete precisa de uma pergunta não vazia de até 255 caracteres",
			nodeId: node.id,
		});
	}

	const options = getInteractiveOptions(node);
	if (options.length < 2 || options.length > 12) {
		diagnostics.push({
			issueCode: "poll_invalid_option_count",
			message: "O bloco Enquete precisa de 2 a 12 opções",
			nodeId: node.id,
		});
	}

	const ids = new Set<string>();
	const labels = new Set<string>();
	for (const option of options) {
		const rawId = typeof option.id === "string" ? option.id : "";
		const id = rawId.trim();
		const label = typeof option.text === "string" ? option.text.trim() : "";
		if (!id || rawId !== id || !label || label.length > 100) {
			diagnostics.push({
				issueCode: "poll_invalid_option",
				message:
					"As opções do bloco Enquete precisam de IDs sem espaços e rótulos não vazios de até 100 caracteres",
				nodeId: node.id,
			});
		}
		if (id) {
			if (ids.has(id)) {
				diagnostics.push({
					issueCode: "poll_duplicate_option_id",
					message: "Os IDs das opções do bloco Enquete devem ser únicos",
					nodeId: node.id,
				});
			} else {
				ids.add(id);
			}
		}
		if (label) {
			if (labels.has(label)) {
				diagnostics.push({
					issueCode: "poll_duplicate_option_label",
					message: "Os rótulos das opções do bloco Enquete devem ser únicos",
					nodeId: node.id,
				});
			} else {
				labels.add(label);
			}
		}
	}

	const timeoutMinutes = Number(data.timeoutMinutes ?? 1440);
	if (
		!Number.isInteger(timeoutMinutes) ||
		timeoutMinutes < 1 ||
		timeoutMinutes > 10_080
	) {
		diagnostics.push({
			issueCode: "poll_invalid_timeout",
			message:
				"O tempo limite do bloco Enquete deve ficar entre 1 e 10080 minutos",
			nodeId: node.id,
		});
	} else if (
		(data.replyWarnings !== undefined && !Array.isArray(data.replyWarnings)) ||
		validateReplyWarnings(data, timeoutMinutes)
	) {
		diagnostics.push({
			issueCode: "poll_invalid_warning",
			message:
				"Os avisos do bloco Enquete devem ser válidos e anteriores ao tempo limite",
			nodeId: node.id,
		});
	}
	return diagnostics;
}

function validateZapNode(node: FlowNode): FlowGraphDiagnostic[] {
	const data = node.data ?? {};
	const issue = (message: string): FlowGraphDiagnostic[] => [
		{ issueCode: "zap_node_invalid", message, nodeId: node.id },
	];
	// Valores com {{variavel}} só são conferidos na execução.
	const hasTemplate = (value: unknown) =>
		typeof value === "string" && value.includes("{{");
	switch (node.type) {
		case "send-cta-buttons": {
			const raw = Array.isArray(data.ctaButtons) ? data.ctaButtons : [];
			const filled = raw.filter((button) => {
				const record = button as Record<string, unknown>;
				return (
					String(record.label ?? "").trim() && String(record.value ?? "").trim()
				);
			});
			if (filled.length === 0)
				return issue(
					"O bloco Botões copiar/link precisa de pelo menos um botão com rótulo e código/URL",
				);
			if (
				parseCtaButtons(raw).length === 0 &&
				!filled.some((b) => hasTemplate((b as Record<string, unknown>).value))
			)
				return issue(
					"Botão de link precisa de URL https válida (ou variável {{...}})",
				);
			break;
		}
		case "send-sticker":
			if (!hasTemplate(data.mediaUrl)) {
				const invalid = validateStickerUrl(String(data.mediaUrl ?? ""));
				if (invalid) return issue(invalid);
			}
			break;
		case "send-contact-card":
			if (!hasTemplate(data.contactPhone)) {
				const invalid = validateContactCard({
					fullName: String(data.contactName ?? ""),
					phone: String(data.contactPhone ?? ""),
				});
				if (invalid) return issue(invalid);
			}
			break;
		case "send-link-preview":
			if (!hasTemplate(data.linkUrl)) {
				const invalid = validateLinkPreview({
					url: String(data.linkUrl ?? ""),
					text: String(data.text ?? ""),
				});
				if (invalid) return issue(invalid);
			}
			break;
		default:
			break;
	}
	if (
		[
			"send-text",
			"send-cta-buttons",
			"send-sticker",
			"send-contact-card",
			"send-link-preview",
		].includes(node.type ?? "") &&
		data.recipientType &&
		data.recipientType !== "contato"
	) {
		const resolution = resolveRecipientJid(
			data as Parameters<typeof resolveRecipientJid>[0],
			"5511999999999@s.whatsapp.net",
			// "grupo do gatilho" só existe na execução; na validação é válido.
			{ _grupo_jid: "120207000000000000@g.us" },
		);
		if (!resolution.ok) return issue(resolution.error);
	}
	return [];
}

export function validateFlowGraphDiagnostics(
	nodes: FlowNode[],
	edges: FlowEdge[],
): FlowGraphDiagnostic[] {
	const diagnostics: FlowGraphDiagnostic[] = [];
	for (const node of nodes) {
		// Blocos do ZapRei (itens 14–16): configuração mínima válida.
		diagnostics.push(...validateZapNode(node));
		if (!isInteractiveNode(node.type)) continue;
		if (node.type === "send-poll") {
			diagnostics.push(...validatePollConfiguration(node));
		}

		const expectedHandles = [...new Set(getInteractiveOptionHandles(node))];
		if (expectedHandles.length === 0) {
			// Botão só de link não ramifica nem aguarda resposta.
			if (node.type === "ig-button-message") continue;
			diagnostics.push({
				issueCode: "interactive_missing_options",
				message: `O bloco ${node.type} precisa de pelo menos uma opção`,
				nodeId: node.id,
			});
			continue;
		}

		const branches = new Map<string, FlowEdge>();
		for (const edge of edges.filter(
			(candidate) => candidate.source === node.id,
		)) {
			if (!edge.sourceHandle) {
				diagnostics.push({
					issueCode: "interactive_missing_handle",
					message: `As saídas do bloco ${node.type} devem usar as saídas das opções`,
					nodeId: node.id,
					...(edge.id ? { edgeId: edge.id } : {}),
					expectedHandles,
				});
				continue;
			}
			if (!expectedHandles.includes(edge.sourceHandle)) {
				diagnostics.push({
					issueCode: "interactive_stale_handle",
					message: `O bloco ${node.type} tem uma saída de opção desatualizada`,
					nodeId: node.id,
					...(edge.id ? { edgeId: edge.id } : {}),
					expectedHandles,
				});
				continue;
			}
			if (branches.has(edge.sourceHandle)) {
				diagnostics.push({
					issueCode: "interactive_duplicate_branch",
					message: `O bloco ${node.type} tem saídas de opção duplicadas`,
					nodeId: node.id,
					...(edge.id ? { edgeId: edge.id } : {}),
					expectedHandles,
				});
				continue;
			}
			branches.set(edge.sourceHandle, edge);
		}

		for (const handle of expectedHandles) {
			if (!branches.has(handle)) {
				diagnostics.push({
					issueCode: "interactive_missing_branch",
					message: `O bloco ${node.type} precisa de uma saída conectada para ${handle}`,
					nodeId: node.id,
					expectedHandles,
					missingHandles: [handle],
				});
			}
		}
	}
	return diagnostics;
}

export function validateFlowGraph(nodes: FlowNode[], edges: FlowEdge[]) {
	const diagnostic = validateFlowGraphDiagnostics(nodes, edges)[0];
	if (diagnostic) return diagnostic.message;
	if (nodes.length === 0) return "O fluxo não tem blocos";

	const triggers = nodes.filter((node) => node.type === "trigger");
	if (triggers.length === 0)
		return "O fluxo precisa de exatamente um bloco de gatilho";
	if (triggers.length > 1) return "O fluxo só pode ter um bloco de gatilho";

	const trigger = triggers[0];
	if (!trigger) return "O fluxo precisa de exatamente um bloco de gatilho";
	if (!edges.some((edge) => edge.source === trigger.id)) {
		return "O bloco de gatilho precisa se conectar a outro bloco";
	}

	const triggerData = trigger.data ?? {};
	const triggerKind = triggerData.triggerKind;
	if (
		triggerKind === "keyword" &&
		parseTriggerKeywords(triggerData).length === 0
	) {
		return "O gatilho por palavra-chave precisa de pelo menos uma palavra-chave";
	}
	if (
		(triggerKind === "instagram_comment" ||
			triggerKind === "instagram_dm" ||
			triggerKind === "instagram_story") &&
		triggerData.matchType !== "any" &&
		parseTriggerKeywords(triggerData).length === 0
	) {
		return "O gatilho do Instagram precisa de pelo menos uma palavra-chave (ou correspondência: qualquer texto)";
	}
	if (
		triggerKind === "group_message" &&
		triggerData.matchType !== "any" &&
		parseTriggerKeywords(triggerData).length === 0
	) {
		return "O gatilho de mensagem em grupo precisa de pelo menos uma palavra-chave (ou correspondência: qualquer texto)";
	}
	if (
		triggerKind === "group_message" &&
		triggerData.senderFilter === "numeros" &&
		!(
			Array.isArray(triggerData.senderNumbers)
				? triggerData.senderNumbers
				: String(triggerData.senderNumbers ?? "").split(/[\n,;]/)
		).some((item) => String(item).replace(/\D/g, "").length >= 10)
	) {
		return "O gatilho de grupo com filtro por números precisa de pelo menos um número válido (com DDI e DDD)";
	}
	if (triggerKind === "schedule") {
		if (!nonEmpty(triggerData.cronExpression)) {
			return "O gatilho agendado precisa de uma expressão cron";
		}
		const cronValidation = validateCronExpression(
			String(triggerData.cronExpression),
		);
		if (!cronValidation.ok) {
			return cronValidation.message;
		}
		if (!normalizeNumber(triggerData.contactNumber)) {
			return "O gatilho agendado precisa de um número de destinatário";
		}
	}

	for (const node of nodes) {
		const data = node.data ?? {};
		switch (node.type) {
			case "send-text":
				if (!nonEmpty(data.text))
					return "O bloco Enviar texto precisa do texto da mensagem";
				break;
			case "send-image":
			case "send-video":
			case "send-audio":
			case "send-document":
				if (!nonEmpty(data.mediaUrl)) {
					return `O bloco ${node.type} precisa da URL da mídia`;
				}
				break;
			case "send-location":
				if (
					!isValidLatitude(data.latitude) ||
					!isValidLongitude(data.longitude)
				) {
					return "O bloco Enviar localização precisa de latitude e longitude válidas";
				}
				break;
			case "condition":
				if (!nonEmpty(data.field) || !nonEmpty(data.value)) {
					return "O bloco Condição precisa de campo e valor";
				}
				if (
					!edges.some(
						(edge) => edge.source === node.id && edge.sourceHandle === "true",
					)
				) {
					return "O bloco Condição precisa de uma saída verdadeira (true)";
				}
				if (
					!edges.some(
						(edge) => edge.source === node.id && edge.sourceHandle === "false",
					)
				) {
					return "O bloco Condição precisa de uma saída falsa (false)";
				}
				break;
			case "wait-for-reply": {
				if (!nonEmpty(data.variableName)) {
					return "O bloco Aguardar resposta precisa de um nome de variável";
				}
				const timeoutMinutes = Number(data.timeoutMinutes ?? 1440);
				if (
					!Number.isInteger(timeoutMinutes) ||
					timeoutMinutes < 1 ||
					timeoutMinutes > 10_080
				) {
					return "O tempo limite do bloco Aguardar resposta deve ficar entre 1 e 10080 minutos";
				}
				const warningError = validateReplyWarnings(data, timeoutMinutes);
				if (warningError) return warningError;
				break;
			}
			case "webhook-call": {
				const webhookError = validateWebhookCallConfig(data);
				if (webhookError) return webhookError;
				break;
			}
			case "forward":
				if (!nonEmpty(data.targetNumber)) {
					return "O bloco Encaminhar precisa de um número de destino";
				}
				break;
			case "add-tag":
			case "remove-tag":
				if (!nonEmpty(data.tagName)) {
					return node.type === "add-tag"
						? "O bloco Adicionar tag precisa do nome da tag"
						: "O bloco Remover tag precisa do nome da tag";
				}
				if (String(data.tagName).trim().length > 64) {
					return "O nome da tag deve ter no máximo 64 caracteres";
				}
				break;
			case "tag-condition":
				if (!nonEmpty(data.tagName)) {
					return "O bloco Condição por tag precisa do nome da tag";
				}
				if (String(data.tagName).trim().length > 64) {
					return "O nome da tag deve ter no máximo 64 caracteres";
				}
				if (
					!edges.some(
						(edge) => edge.source === node.id && edge.sourceHandle === "true",
					)
				) {
					return "O bloco Condição por tag precisa de uma saída verdadeira (true)";
				}
				if (
					!edges.some(
						(edge) => edge.source === node.id && edge.sourceHandle === "false",
					)
				) {
					return "O bloco Condição por tag precisa de uma saída falsa (false)";
				}
				break;
			case "ig-send-dm":
				if (!nonEmpty(data.igText))
					return "O bloco Enviar DM (Instagram) precisa do texto da mensagem";
				if (nonEmpty(data.igButtonUrl) && !nonEmpty(data.igButtonLabel))
					return "O botão de link da DM precisa de um rótulo";
				break;
			case "ig-reply-comment":
				if (!nonEmpty(data.igText))
					return "O bloco Responder comentário (Instagram) precisa do texto";
				break;
			case "ig-send-media":
				if (!nonEmpty(data.igMediaUrl))
					return "O bloco Enviar mídia (Instagram) precisa da URL da mídia";
				break;
			case "ig-private-reply":
				if (!nonEmpty(data.igText))
					return "O bloco Responder no privado (Instagram) precisa do texto";
				break;
			case "ig-public-reply": {
				const texts = Array.isArray(data.igPublicReplies)
					? data.igPublicReplies.filter((item) => nonEmpty(item))
					: [];
				if (!texts.length && !nonEmpty(data.igText))
					return "O bloco Resposta pública (Instagram) precisa de pelo menos um texto";
				break;
			}
			case "ig-button-message": {
				if (!nonEmpty(data.igText))
					return "O bloco Botão/link/payload (Instagram) precisa do texto";
				const buttons = Array.isArray(data.igButtons) ? data.igButtons : [];
				if (!buttons.length)
					return "O bloco Botão/link/payload (Instagram) precisa de pelo menos um botão";
				if (buttons.length > 3)
					return "O bloco Botão/link/payload (Instagram) aceita no máximo 3 botões";
				const payloads = new Set<string>();
				for (const value of buttons) {
					const button = (value ?? {}) as Record<string, unknown>;
					if (!nonEmpty(button.title))
						return "Cada botão do Instagram precisa de um rótulo";
					if (String(button.title).trim().length > 20)
						return "O rótulo do botão do Instagram deve ter no máximo 20 caracteres";
					if (button.kind === "postback") {
						if (!nonEmpty(button.payload))
							return "Botão de payload do Instagram precisa do payload";
						const payload = String(button.payload).trim();
						if (payloads.has(payload))
							return "Os payloads dos botões do Instagram devem ser únicos";
						payloads.add(payload);
					} else if (!nonEmpty(button.url)) {
						return "Botão de link do Instagram precisa da URL";
					}
				}
				break;
			}
			case "ig-quick-replies": {
				if (!nonEmpty(data.igText))
					return "O bloco Respostas rápidas (Instagram) precisa do texto";
				const replies = Array.isArray(data.igQuickReplies)
					? data.igQuickReplies
					: [];
				if (!replies.length)
					return "O bloco Respostas rápidas (Instagram) precisa de pelo menos uma resposta";
				if (replies.length > 13)
					return "O bloco Respostas rápidas (Instagram) aceita no máximo 13 respostas";
				const payloads = new Set<string>();
				for (const value of replies) {
					const reply = (value ?? {}) as Record<string, unknown>;
					if (!nonEmpty(reply.title))
						return "Cada resposta rápida do Instagram precisa de um rótulo";
					if (String(reply.title).trim().length > 20)
						return "O rótulo da resposta rápida do Instagram deve ter no máximo 20 caracteres";
					const payload = nonEmpty(reply.payload)
						? String(reply.payload).trim()
						: String(reply.title).trim();
					if (payloads.has(payload))
						return "Os payloads das respostas rápidas do Instagram devem ser únicos";
					payloads.add(payload);
				}
				break;
			}
			case "ig-link":
				if (!nonEmpty(data.igText))
					return "O bloco Link (Instagram) precisa do texto";
				if (!nonEmpty(data.igButtonLabel))
					return "O bloco Link (Instagram) precisa do rótulo do botão";
				if (!nonEmpty(data.igButtonUrl))
					return "O bloco Link (Instagram) precisa da URL";
				break;
			case "ig-send-reaction":
				break;
			case "ig-connect-flow":
				if (!nonEmpty(data.igTargetFlowId))
					return "O bloco Conectar automação precisa do fluxo de destino";
				break;
			case "delay": {
				if (data.delayMode === "random") {
					const min = Number(data.delayMin ?? 0);
					const max = Number(data.delayMax ?? 0);
					if (
						!Number.isFinite(min) ||
						!Number.isFinite(max) ||
						min < 0 ||
						max < min
					)
						return "O bloco Aguardar aleatório precisa de mínimo e máximo válidos (máximo maior ou igual ao mínimo)";
				} else if (data.delayMode === "fixed" && data.delayValue != null) {
					const value = Number(data.delayValue);
					if (!Number.isFinite(value) || value < 0)
						return "O bloco Aguardar precisa de um tempo válido";
				}
				break;
			}
			case "ig-follower-condition":
				if (
					!edges.some(
						(edge) => edge.source === node.id && edge.sourceHandle === "true",
					)
				) {
					return "O bloco Segue o perfil? precisa de uma saída verdadeira (true)";
				}
				if (
					!edges.some(
						(edge) => edge.source === node.id && edge.sourceHandle === "false",
					)
				) {
					return "O bloco Segue o perfil? precisa de uma saída falsa (false)";
				}
				break;
			case "send-email":
				if (!nonEmpty(data.emailSubject)) {
					return "O bloco Enviar e-mail precisa de um assunto";
				}
				if (!nonEmpty(data.emailBody)) {
					return "O bloco Enviar e-mail precisa de um corpo";
				}
				break;
		}
	}

	return null;
}

async function requireOrganizationFlow(
	db: ReturnType<typeof import("@whatsapp-flow/db").createDb>,
	flowId: string,
	tenantId: string,
) {
	const [found] = await db
		.select()
		.from(flow)
		.where(and(eq(flow.id, flowId), eq(flow.tenantId, tenantId)))
		.limit(1);

	if (!found) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Flow not found" });
	}

	return found;
}

async function requireOrganizationDevice(
	db: ReturnType<typeof import("@whatsapp-flow/db").createDb>,
	deviceId: string,
	tenantId: string,
) {
	const [found] = await db
		.select({
			id: device.id,
			tenantId: device.tenantId,
			provider: device.provider,
			status: device.status,
		})
		.from(device)
		.where(and(eq(device.id, deviceId), eq(device.tenantId, tenantId)))
		.limit(1);

	if (!found) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Device not found" });
	}

	return found;
}

export const flowRouter = router({
	list: organizationPermissionProcedure("organization.flows.read").query(
		async ({ ctx }) => {
			const flows = await ctx.db
				.select({
					id: flow.id,
					name: flow.name,
					description: flow.description,
					status: flow.status,
					triggerType: flow.triggerType,
					deviceId: flow.deviceId,
					deviceName: device.name,
					ownerName: user.name,
					ownerEmail: user.email,
					// 'owner' is not a flow_access_capability enum value (only
					// 'viewer'/'editor' are grantable), so cast to text first;
					// coalesce(enum, 'owner') makes Postgres reject the query.
					accessCapability: sql<
						"owner" | "editor" | "viewer"
					>`coalesce(${flowAccessGrant.capability}::text, 'owner')`,
					createdAt: flow.createdAt,
					updatedAt: flow.updatedAt,
				})
				.from(flow)
				.innerJoin(user, eq(user.id, flow.userId))
				.leftJoin(
					flowAccessGrant,
					and(
						eq(flowAccessGrant.flowId, flow.id),
						eq(flowAccessGrant.tenantId, flow.tenantId),
						eq(flowAccessGrant.userId, ctx.currentUser.id),
					),
				)
				.leftJoin(device, eq(flow.deviceId, device.id))
				.where(eq(flow.tenantId, ctx.organization.id))
				.orderBy(desc(flow.updatedAt));

			return flows.map(({ ownerName, ownerEmail, ...flow }) => ({
				...flow,
				owner: { name: ownerName, email: ownerEmail },
			}));
		},
	),

	getById: organizationPermissionProcedure("organization.flows.read")
		.input(z.object({ id: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			const found = await requireOrganizationFlow(
				ctx.db,
				input.id,
				ctx.organization.id,
			);
			const [owner] = await ctx.db
				.select({ name: user.name, email: user.email })
				.from(user)
				.where(eq(user.id, found.userId))
				.limit(1);

			return {
				...sanitizeFlowForClient(found),
				accessCapability: "owner" as const,
				owner: owner ?? null,
			};
		}),

	validateGraph: organizationPermissionProcedure("organization.flows.manage")
		.input(
			z.object({
				id: z.string().min(1),
				nodes: jsonSchema,
				edges: jsonSchema,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireOrganizationFlow(ctx.db, input.id, ctx.organization.id);
			const nodes = Array.isArray(input.nodes)
				? (input.nodes as FlowNode[])
				: [];
			const edges = Array.isArray(input.edges)
				? (input.edges as FlowEdge[])
				: [];
			return validateFlowGraphDiagnostics(nodes, edges);
		}),

	create: organizationPermissionProcedure("organization.flows.manage")
		.input(
			z.object({
				name: z.string().min(1),
				tenantId: z.string().min(1),
				description: z.string().optional(),
				triggerType: z
					.enum([
						"keyword",
						"any_message",
						"webhook",
						"schedule",
						"instagram",
						"group",
					])
					.optional(),
				triggerConfig: jsonSchema.optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireTriggerTagOwnership(
				ctx.db,
				input.triggerConfig,
				ctx.session.user.id,
			);
			const id = crypto.randomUUID();
			const rows = await ctx.db
				.insert(flow)
				.values({
					id,
					userId: ctx.currentUser.id,
					tenantId: ctx.organization.id,
					name: input.name,
					description: input.description ?? null,
					triggerType: (input.triggerType ?? "keyword") as
						| "keyword"
						| "any_message"
						| "webhook"
						| "schedule"
						| "instagram",
					triggerConfig:
						sanitizeTriggerConfigForStorage(
							input.triggerType,
							input.triggerConfig,
						) ?? null,
				})
				.returning({
					id: flow.id,
					name: flow.name,
					status: flow.status,
				});

			return rows[0];
		}),

	rotateWebhookToken: organizationPermissionProcedure(
		"organization.flows.manage",
	)
		.input(z.object({ id: z.string().min(1) }))
		.mutation(async ({ ctx, input }) => {
			const found = await requireOrganizationFlow(
				ctx.db,
				input.id,
				ctx.organization.id,
			);
			if (found.triggerType !== "webhook") {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Flow does not use a webhook trigger",
				});
			}

			const token = generateWebhookToken();
			await ctx.db
				.insert(flowTriggerSecret)
				.values({
					flowId: found.id,
					tokenHash: hashWebhookToken(token),
					rotatedByUserId: ctx.session.user.id,
				})
				.onConflictDoUpdate({
					target: flowTriggerSecret.flowId,
					set: {
						tokenHash: hashWebhookToken(token),
						rotatedByUserId: ctx.session.user.id,
						updatedAt: new Date(),
					},
				});

			return { token };
		}),

	update: organizationPermissionProcedure("organization.flows.manage")
		.input(
			z.object({
				id: z.string().min(1),
				name: z.string().min(1).optional(),
				description: z.string().nullable().optional(),
				nodes: jsonSchema.optional(),
				edges: jsonSchema.optional(),
				triggerType: z
					.enum([
						"keyword",
						"any_message",
						"webhook",
						"schedule",
						"instagram",
						"group",
					])
					.optional(),
				triggerConfig: jsonSchema.optional(),
				deviceId: z.string().min(1).nullable().optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const found = await requireOrganizationFlow(
				ctx.db,
				input.id,
				ctx.organization.id,
			);
			if (input.deviceId) {
				await requireOrganizationPermission(
					ctx.db,
					ctx.organization.id,
					ctx.currentUser.id,
					"organization.devices.read",
				);
				await requireOrganizationDevice(
					ctx.db,
					input.deviceId,
					ctx.organization.id,
				);
			}
			const persistUpdates = async (db: typeof ctx.db) => {
				const { id, ...updates } = input;
				delete updates.triggerType;
				delete updates.triggerConfig;

				if (Array.isArray(input.nodes)) {
					const previousNodes = Array.isArray(found.nodes)
						? (found.nodes as FlowNode[])
						: [];
					const sanitizedNodes = await sanitizeFlowNodesForStorage(
						db,
						id,
						input.nodes as FlowNode[],
						previousNodes,
					);
					updates.nodes = sanitizedNodes;

					const triggerPayload = getTriggerPayload(sanitizedNodes);
					if (triggerPayload) {
						await requireTriggerTagOwnership(
							db,
							triggerPayload.triggerConfig,
							ctx.session.user.id,
							found.triggerConfig,
						);
						updates.triggerType = triggerPayload.triggerType;
						updates.triggerConfig = triggerPayload.triggerConfig;
					}
				}

				if (Object.keys(updates).length === 0) {
					return sanitizeFlowForClient(found);
				}

				const rows = await db
					.update(flow)
					.set(updates)
					.where(eq(flow.id, id))
					.returning();

				const updated = rows[0] ?? found;
				return sanitizeFlowForClient(updated);
			};

			const dbWithTransaction = ctx.db as typeof ctx.db & {
				transaction?: <T>(
					callback: (tx: typeof ctx.db) => Promise<T>,
				) => Promise<T>;
			};

			return dbWithTransaction.transaction
				? dbWithTransaction.transaction(persistUpdates)
				: persistUpdates(ctx.db);
		}),

	delete: organizationPermissionProcedure("organization.flows.manage")
		.input(z.object({ id: z.string().min(1) }))
		.mutation(async ({ ctx, input }) => {
			await requireOrganizationFlow(ctx.db, input.id, ctx.organization.id);
			await ctx.db.delete(flow).where(eq(flow.id, input.id));
			return { success: true };
		}),

	toggleStatus: organizationPermissionProcedure("organization.flows.execute")
		.input(
			z.object({
				id: z.string().min(1),
				status: z.enum(["draft", "active", "paused"]),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const found = await requireOrganizationFlow(
				ctx.db,
				input.id,
				ctx.organization.id,
			);

			if (input.status === "active") {
				const nodes = Array.isArray(found.nodes)
					? (found.nodes as FlowNode[])
					: [];
				const edges = Array.isArray(found.edges)
					? (found.edges as FlowEdge[])
					: [];
				const validationError = validateFlowGraph(nodes, edges);
				if (validationError) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: validationError,
					});
				}

				if (!found.deviceId) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message:
							"Publique o fluxo em um dispositivo ou conta do Instagram antes de ativar",
					});
				}

				await requireOrganizationPermission(
					ctx.db,
					ctx.organization.id,
					ctx.currentUser.id,
					"organization.devices.read",
				);
				const targetDevice = await requireOrganizationDevice(
					ctx.db,
					found.deviceId,
					ctx.organization.id,
				);
				if (targetDevice.tenantId !== found.tenantId) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Device not found",
					});
				}
				const deviceStatus =
					targetDevice.provider === "baileys"
						? (connectionManager.getConnection(found.deviceId)?.status ??
							targetDevice.status)
						: targetDevice.status;
				if (deviceStatus !== "connected") {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message:
							"O dispositivo ou a conta do Instagram precisa estar conectado antes de ativar",
					});
				}
			}

			await ctx.db
				.update(flow)
				.set({ status: input.status })
				.where(eq(flow.id, input.id));

			return { success: true };
		}),

	deploy: organizationPermissionProcedure("organization.flows.execute")
		.input(
			z.object({
				id: z.string().min(1),
				deviceId: z.string().min(1),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const found = await requireOrganizationFlow(
				ctx.db,
				input.id,
				ctx.organization.id,
			);

			const nodes = Array.isArray(found.nodes)
				? (found.nodes as FlowNode[])
				: [];
			const edges = Array.isArray(found.edges)
				? (found.edges as FlowEdge[])
				: [];
			const validationError = validateFlowGraph(nodes, edges);
			if (validationError) {
				throw new TRPCError({ code: "BAD_REQUEST", message: validationError });
			}

			await requireOrganizationPermission(
				ctx.db,
				ctx.organization.id,
				ctx.currentUser.id,
				"organization.devices.read",
			);
			const targetDevice = await requireOrganizationDevice(
				ctx.db,
				input.deviceId,
				ctx.organization.id,
			);
			if (targetDevice.tenantId !== found.tenantId) {
				throw new TRPCError({ code: "NOT_FOUND", message: "Device not found" });
			}

			const deviceStatus =
				targetDevice.provider === "baileys"
					? (connectionManager.getConnection(input.deviceId)?.status ??
						targetDevice.status)
					: targetDevice.status;
			if (deviceStatus !== "connected") {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						"O dispositivo ou a conta do Instagram precisa estar conectado antes de publicar",
				});
			}

			const triggerPayload = getTriggerPayload(nodes);
			if (!triggerPayload) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Flow needs a trigger node",
				});
			}
			await ctx.db
				.update(flow)
				.set({
					deviceId: input.deviceId,
					status: "active",
					triggerType: triggerPayload.triggerType,
					triggerConfig: triggerPayload.triggerConfig,
				})
				.where(eq(flow.id, input.id));

			return { success: true };
		}),

	duplicate: organizationPermissionProcedure("organization.flows.manage")
		.input(z.object({ id: z.string().min(1) }))
		.mutation(async ({ ctx, input }) => {
			const original = await requireOrganizationFlow(
				ctx.db,
				input.id,
				ctx.organization.id,
			);

			const newId = crypto.randomUUID();
			const rows = await ctx.db
				.insert(flow)
				.values({
					id: newId,
					userId: ctx.session.user.id,
					tenantId: original.tenantId,
					deviceId: null,
					name: `${original.name} (Copy)`,
					description: original.description,
					nodes: sanitizeFlowNodesForCopy(original.nodes),
					edges: original.edges,
					triggerConfig: null,
					status: "draft",
				})
				.returning({
					id: flow.id,
					name: flow.name,
				});

			return rows[0];
		}),
});
