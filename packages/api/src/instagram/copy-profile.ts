import type {
	InstagramAccountSettings,
	InstagramSettingsPatch,
} from "./settings";

/**
 * Copiar configuração de um perfil para outro (paridade UaiFlow:
 * `copyProfileConfiguration` + tela Perfis). Copia fluxo padrão,
 * opt-in/opt-out (palavras, confirmações e fluxos), menu persistente e
 * ice breakers; opcionalmente duplica todos os fluxos da conta de origem
 * para a de destino, remapeando os ids nas configurações, nos payloads
 * do menu/ice breakers e nos blocos Conectar automação.
 *
 * Diferenças conscientes para o antigo: os fluxos duplicados nascem em
 * rascunho (no UaiFlow nasciam com o mesmo ativo/inativo da origem, o que
 * podia disparar em dobro na conta nova) e as datas de publicação do
 * menu/ice breakers são limpas (o rascunho copiado ainda não foi
 * publicado na Meta da conta de destino).
 */

export function remapFlowPayload(
	payload: string,
	idMap: ReadonlyMap<string, string>,
): string {
	let next = payload;
	for (const [sourceId, targetId] of idMap) {
		next = next.replaceAll(sourceId, targetId);
	}
	return next;
}

/** Patch de configurações do destino a partir das da origem. */
export function buildCopiedSettingsPatch(
	source: InstagramAccountSettings,
	idMap: ReadonlyMap<string, string>,
): InstagramSettingsPatch {
	const mapFlowId = (flowId: string | null) =>
		flowId ? (idMap.get(flowId) ?? null) : null;
	return {
		defaultFlowId: mapFlowId(source.defaultFlowId),
		defaultFlowEnabled:
			source.defaultFlowEnabled && Boolean(mapFlowId(source.defaultFlowId)),
		optInFlowId: mapFlowId(source.optInFlowId),
		optOutFlowId: mapFlowId(source.optOutFlowId),
		optOutWords: [...source.optOutWords],
		optInWords: [...source.optInWords],
		useDefaultOptWords: source.useDefaultOptWords,
		optOutReply: source.optOutReply,
		optInReply: source.optInReply,
		persistentMenu: source.persistentMenu.map((item) =>
			item.type === "postback" && item.payload
				? { ...item, payload: remapFlowPayload(item.payload, idMap) }
				: { ...item },
		),
		iceBreakers: source.iceBreakers.map((item) => ({
			...item,
			payload: remapFlowPayload(item.payload, idMap),
		})),
		menuPublishedAt: null,
		iceBreakersPublishedAt: null,
	};
}

export type FlowToClone = {
	id: string;
	name: string;
	description: string | null;
	nodes: unknown;
	edges: unknown;
	triggerConfig: unknown;
};

/**
 * Valores do fluxo duplicado na conta de destino. `idMap` precisa já ter
 * o id novo de todos os fluxos (para remapear Conectar automação).
 */
export function buildClonedFlowValues(input: {
	source: FlowToClone;
	newId: string;
	userId: string;
	tenantId: string;
	deviceId: string;
	idMap: ReadonlyMap<string, string>;
}) {
	const nodes = Array.isArray(input.source.nodes)
		? input.source.nodes.map((node) => {
				if (!node || typeof node !== "object") return node;
				const record = node as Record<string, unknown>;
				const data =
					record.data && typeof record.data === "object"
						? { ...(record.data as Record<string, unknown>) }
						: record.data;
				if (
					record.type === "ig-connect-flow" &&
					data &&
					typeof data === "object" &&
					typeof (data as Record<string, unknown>).igTargetFlowId === "string"
				) {
					const target = (data as Record<string, unknown>)
						.igTargetFlowId as string;
					(data as Record<string, unknown>).igTargetFlowId =
						input.idMap.get(target) ?? target;
				}
				return { ...record, data };
			})
		: [];
	return {
		id: input.newId,
		userId: input.userId,
		tenantId: input.tenantId,
		deviceId: input.deviceId,
		name: `${input.source.name} (cópia)`.slice(0, 200),
		description: input.source.description,
		nodes,
		edges: Array.isArray(input.source.edges) ? input.source.edges : [],
		triggerType: "instagram" as const,
		triggerConfig: input.source.triggerConfig,
		status: "draft" as const,
	};
}
