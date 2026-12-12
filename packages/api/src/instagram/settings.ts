import type { createDb } from "@whatsapp-flow/db";
import { instagramAccountSettings } from "@whatsapp-flow/db/schema/instagram-extras";
import { eq } from "drizzle-orm";
import type {
	InstagramClient,
	InstagramIceBreaker,
	InstagramMenuItem,
} from "./client";
import { normalizeInstagramText } from "./webhook";

/**
 * Configurações por conta do Instagram (frente Instagram, itens 1 e 6):
 * fluxo padrão (boas-vindas) para DM sem palavra-chave, opt-in/opt-out
 * configuráveis (palavras extras ou só as próprias, respostas de
 * confirmação e fluxos opcionais) e menu persistente + ice breakers do
 * direct. A lógica de validação/publicação recebe o cliente Graph
 * injetável para testar com mock.
 */

export const DEFAULT_OPT_OUT_WORDS = [
	"parar",
	"cancelar",
	"cancelar inscricao",
	"stop",
	"unsubscribe",
	"sair",
] as const;

export const DEFAULT_OPT_IN_WORDS = [
	"comecar",
	"inscrever",
	"inscrever-se",
	"start",
	"subscribe",
	"voltar",
] as const;

export type InstagramAccountSettings = {
	accountId: string;
	channelActive: boolean;
	isDefault: boolean;
	defaultFlowId: string | null;
	defaultFlowEnabled: boolean;
	optInFlowId: string | null;
	optOutFlowId: string | null;
	optOutWords: string[];
	optInWords: string[];
	useDefaultOptWords: boolean;
	optOutReply: string | null;
	optInReply: string | null;
	persistentMenu: InstagramMenuItem[];
	iceBreakers: InstagramIceBreaker[];
	menuPublishedAt: Date | null;
	iceBreakersPublishedAt: Date | null;
};

export function defaultInstagramSettings(
	accountId: string,
): InstagramAccountSettings {
	return {
		accountId,
		channelActive: true,
		isDefault: false,
		defaultFlowId: null,
		defaultFlowEnabled: false,
		optInFlowId: null,
		optOutFlowId: null,
		optOutWords: [],
		optInWords: [],
		useDefaultOptWords: true,
		optOutReply: null,
		optInReply: null,
		persistentMenu: [],
		iceBreakers: [],
		menuPublishedAt: null,
		iceBreakersPublishedAt: null,
	};
}

/** Limpa lista de palavras: apara, limita tamanho/quantidade e deduplica. */
export function normalizeOptWords(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const words: string[] = [];
	for (const item of value) {
		const word = String(item ?? "")
			.trim()
			.slice(0, 60);
		const key = normalizeInstagramText(word);
		if (!key || seen.has(key)) continue;
		seen.add(key);
		words.push(word);
		if (words.length >= 30) break;
	}
	return words;
}

export function normalizeMenuItems(value: unknown): InstagramMenuItem[] {
	if (!Array.isArray(value)) return [];
	const items: InstagramMenuItem[] = [];
	for (const raw of value) {
		if (!raw || typeof raw !== "object") continue;
		const item = raw as Record<string, unknown>;
		const title = String(item.title ?? "")
			.trim()
			.slice(0, 30);
		const type = item.type === "web_url" ? "web_url" : "postback";
		const payload = String(item.payload ?? "")
			.trim()
			.slice(0, 1000);
		const url = String(item.url ?? "")
			.trim()
			.slice(0, 2000);
		if (!title) continue;
		if (type === "web_url" && !/^https?:\/\//i.test(url)) continue;
		if (type === "postback" && !payload) continue;
		items.push(
			type === "web_url" ? { title, type, url } : { title, type, payload },
		);
		if (items.length >= 5) break;
	}
	return items;
}

export function normalizeIceBreakers(value: unknown): InstagramIceBreaker[] {
	if (!Array.isArray(value)) return [];
	const items: InstagramIceBreaker[] = [];
	for (const raw of value) {
		if (!raw || typeof raw !== "object") continue;
		const item = raw as Record<string, unknown>;
		const question = String(item.question ?? "")
			.trim()
			.slice(0, 80);
		const payload = String(item.payload ?? "")
			.trim()
			.slice(0, 1000);
		if (!question || !payload) continue;
		items.push({ question, payload });
		if (items.length >= 4) break;
	}
	return items;
}

export function validateMenuItems(items: InstagramMenuItem[]): string | null {
	if (!items.length) {
		return "Adicione pelo menos um item ao menu (título + payload ou link https)";
	}
	return null;
}

export function validateIceBreakers(
	items: InstagramIceBreaker[],
): string | null {
	if (!items.length) {
		return "Adicione pelo menos uma pergunta inicial (pergunta + payload)";
	}
	return null;
}

/**
 * A DM é pedido de opt-out/opt-in? Compara o texto inteiro normalizado
 * (sem acento/caixa) com as palavras padrão (se ligadas) + as configuradas.
 * Opt-out tem prioridade se uma palavra estiver nas duas listas.
 */
export function matchOptWord(
	text: string,
	settings: Pick<
		InstagramAccountSettings,
		"optOutWords" | "optInWords" | "useDefaultOptWords"
	> | null,
): "opt_out" | "opt_in" | null {
	const normalized = normalizeInstagramText(text);
	if (!normalized) return null;
	const outWords = new Set<string>([
		...(settings?.useDefaultOptWords === false
			? []
			: DEFAULT_OPT_OUT_WORDS.map(normalizeInstagramText)),
		...(settings?.optOutWords ?? []).map(normalizeInstagramText),
	]);
	if (outWords.has(normalized)) return "opt_out";
	const inWords = new Set<string>([
		...(settings?.useDefaultOptWords === false
			? []
			: DEFAULT_OPT_IN_WORDS.map(normalizeInstagramText)),
		...(settings?.optInWords ?? []).map(normalizeInstagramText),
	]);
	if (inWords.has(normalized)) return "opt_in";
	return null;
}

type SettingsRow = typeof instagramAccountSettings.$inferSelect;

export function settingsFromRow(
	row: SettingsRow | null | undefined,
	accountId: string,
): InstagramAccountSettings {
	if (!row) return defaultInstagramSettings(accountId);
	return {
		accountId: row.accountId,
		channelActive: row.channelActive,
		isDefault: row.isDefault,
		defaultFlowId: row.defaultFlowId,
		defaultFlowEnabled: row.defaultFlowEnabled,
		optInFlowId: row.optInFlowId,
		optOutFlowId: row.optOutFlowId,
		optOutWords: normalizeOptWords(row.optOutWords),
		optInWords: normalizeOptWords(row.optInWords),
		useDefaultOptWords: row.useDefaultOptWords,
		optOutReply: row.optOutReply,
		optInReply: row.optInReply,
		persistentMenu: normalizeMenuItems(row.persistentMenu),
		iceBreakers: normalizeIceBreakers(row.iceBreakers),
		menuPublishedAt: row.menuPublishedAt,
		iceBreakersPublishedAt: row.iceBreakersPublishedAt,
	};
}

type Db = ReturnType<typeof createDb>;

export async function loadInstagramSettings(
	db: Db,
	accountId: string,
): Promise<InstagramAccountSettings> {
	const [row] = await db
		.select()
		.from(instagramAccountSettings)
		.where(eq(instagramAccountSettings.accountId, accountId))
		.limit(1);
	return settingsFromRow(row, accountId);
}

export type InstagramSettingsPatch = Partial<
	Omit<
		InstagramAccountSettings,
		"accountId" | "menuPublishedAt" | "iceBreakersPublishedAt"
	>
> & {
	menuPublishedAt?: Date | null;
	iceBreakersPublishedAt?: Date | null;
};

export async function saveInstagramSettings(
	db: Db,
	accountId: string,
	patch: InstagramSettingsPatch,
): Promise<InstagramAccountSettings> {
	const current = await loadInstagramSettings(db, accountId);
	const next: InstagramAccountSettings = {
		...current,
		...patch,
		accountId,
		optOutWords: normalizeOptWords(patch.optOutWords ?? current.optOutWords),
		optInWords: normalizeOptWords(patch.optInWords ?? current.optInWords),
		persistentMenu: normalizeMenuItems(
			patch.persistentMenu ?? current.persistentMenu,
		),
		iceBreakers: normalizeIceBreakers(patch.iceBreakers ?? current.iceBreakers),
		optOutReply: patch.optOutReply?.trim() ? patch.optOutReply.trim() : null,
		optInReply: patch.optInReply?.trim() ? patch.optInReply.trim() : null,
	};
	if (patch.optOutReply === undefined) next.optOutReply = current.optOutReply;
	if (patch.optInReply === undefined) next.optInReply = current.optInReply;
	const values = {
		accountId,
		channelActive: next.channelActive,
		isDefault: next.isDefault,
		defaultFlowId: next.defaultFlowId,
		defaultFlowEnabled: next.defaultFlowEnabled,
		optInFlowId: next.optInFlowId,
		optOutFlowId: next.optOutFlowId,
		optOutWords: next.optOutWords,
		optInWords: next.optInWords,
		useDefaultOptWords: next.useDefaultOptWords,
		optOutReply: next.optOutReply,
		optInReply: next.optInReply,
		persistentMenu: next.persistentMenu,
		iceBreakers: next.iceBreakers,
		menuPublishedAt: next.menuPublishedAt,
		iceBreakersPublishedAt: next.iceBreakersPublishedAt,
	};
	await db
		.insert(instagramAccountSettings)
		.values({ id: crypto.randomUUID(), ...values })
		.onConflictDoUpdate({
			target: instagramAccountSettings.accountId,
			set: { ...values, updatedAt: new Date() },
		});
	return next;
}

/** Publica menu ou ice breakers na Meta e registra a data (cliente injetável). */
export async function publishMessengerProfile(input: {
	db: Db;
	client: InstagramClient;
	account: { id: string; igUserId: string };
	accessToken: string;
	kind: "menu" | "ice-breakers";
}): Promise<InstagramAccountSettings> {
	const settings = await loadInstagramSettings(input.db, input.account.id);
	if (input.kind === "menu") {
		const error = validateMenuItems(settings.persistentMenu);
		if (error) throw new Error(error);
		await input.client.setPersistentMenu({
			igUserId: input.account.igUserId,
			accessToken: input.accessToken,
			items: settings.persistentMenu,
		});
		return saveInstagramSettings(input.db, input.account.id, {
			menuPublishedAt: new Date(),
		});
	}
	const error = validateIceBreakers(settings.iceBreakers);
	if (error) throw new Error(error);
	await input.client.setIceBreakers({
		igUserId: input.account.igUserId,
		accessToken: input.accessToken,
		items: settings.iceBreakers,
	});
	return saveInstagramSettings(input.db, input.account.id, {
		iceBreakersPublishedAt: new Date(),
	});
}

export async function removeMessengerProfile(input: {
	db: Db;
	client: InstagramClient;
	account: { id: string; igUserId: string };
	accessToken: string;
	kind: "menu" | "ice-breakers";
}): Promise<InstagramAccountSettings> {
	await input.client.deleteMessengerProfile({
		igUserId: input.account.igUserId,
		accessToken: input.accessToken,
		fields: input.kind === "menu" ? "persistent_menu" : "ice_breakers",
	});
	return saveInstagramSettings(
		input.db,
		input.account.id,
		input.kind === "menu"
			? { menuPublishedAt: null }
			: { iceBreakersPublishedAt: null },
	);
}

/**
 * Lê o menu/ice breakers já publicados na Meta (resposta do
 * messenger_profile) para preencher o rascunho da tela — paridade com o
 * "Buscar atual/Buscar atuais" do UaiFlow. Aceita o `data` do cliente
 * Graph (lista) ou o objeto cru.
 */
function remoteCallToActions(
	payload: unknown,
	field: "persistent_menu" | "ice_breakers",
): Array<Record<string, unknown>> {
	const list = Array.isArray(payload)
		? payload
		: payload && typeof payload === "object"
			? ((payload as Record<string, unknown>).data as unknown)
			: null;
	const profile =
		Array.isArray(list) && list[0] && typeof list[0] === "object"
			? (list[0] as Record<string, unknown>)
			: null;
	const groups = profile?.[field];
	const first =
		Array.isArray(groups) && groups[0] && typeof groups[0] === "object"
			? (groups[0] as Record<string, unknown>)
			: null;
	const actions = first?.call_to_actions;
	return Array.isArray(actions)
		? actions.filter(
				(action): action is Record<string, unknown> =>
					Boolean(action) && typeof action === "object",
			)
		: [];
}

export function parseRemotePersistentMenu(
	payload: unknown,
): InstagramMenuItem[] {
	return normalizeMenuItems(
		remoteCallToActions(payload, "persistent_menu").map((action) =>
			action.type === "web_url"
				? { title: action.title, type: "web_url", url: action.url }
				: { title: action.title, type: "postback", payload: action.payload },
		),
	);
}

export function parseRemoteIceBreakers(
	payload: unknown,
): InstagramIceBreaker[] {
	return normalizeIceBreakers(
		remoteCallToActions(payload, "ice_breakers").map((action) => ({
			question: action.question,
			payload: action.payload,
		})),
	);
}

/**
 * Marca uma conta como principal da organização (e desmarca as outras).
 * A conta principal é o padrão em seletores/publicação na tela.
 */
export async function setDefaultInstagramAccount(
	db: Db,
	tenantAccountIds: string[],
	accountId: string,
): Promise<void> {
	for (const id of tenantAccountIds) {
		await saveInstagramSettings(db, id, { isDefault: id === accountId });
	}
}
