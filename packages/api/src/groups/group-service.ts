import {
	DEFAULT_WARN_MESSAGE,
	detectModerationHit,
	groupFlowVariables,
	type ModerationHit,
	renderGroupTemplate,
} from "./group-core";

/**
 * Serviço de boas-vindas + moderação de grupo com dependências
 * injetáveis (envio/apagar/remover/registro), testável com mocks.
 * A implementação real (banco + Baileys) fica em group-runtime.ts.
 */

export type GroupAutomationSettings = {
	groupId: string;
	deviceId: string;
	welcomeEnabled: boolean;
	welcomeGroupMessage: string | null;
	welcomeDmMessage: string | null;
	moderationEnabled: boolean;
	blockLinks: boolean;
	forbiddenWords: string[];
	warnInGroup: boolean;
	warnMessage: string | null;
	removeRepeatOffender: boolean;
	repeatThreshold: number;
};

export type ModerationLogEntry = {
	groupId: string;
	deviceId: string;
	participantJid: string | null;
	participantNumber: string | null;
	participantName: string | null;
	providerMessageId: string | null;
	reason: ModerationHit["reason"];
	matched: string;
	action: "apagada" | "sem_admin" | "avisada" | "removido" | "erro";
	detail: string | null;
};

export type GroupServiceDeps = {
	sendText: (deviceId: string, jid: string, text: string) => Promise<void>;
	deleteMessage: (
		deviceId: string,
		groupJid: string,
		messageKey: unknown,
	) => Promise<void>;
	removeParticipant: (
		deviceId: string,
		groupJid: string,
		participantJid: string,
	) => Promise<void>;
	/** true = admin, false = não é admin, null = não deu para saber. */
	isOwnAdmin: (deviceId: string, groupJid: string) => Promise<boolean | null>;
	recordLog: (entry: ModerationLogEntry) => Promise<void>;
	/** Infrações anteriores do participante neste grupo (p/ reincidência). */
	countPreviousOffenses: (
		groupId: string,
		participantJid: string,
	) => Promise<number>;
};

export type ModerationOutcome =
	| { status: "sem_regra" }
	| { status: "sem_infracao" }
	| { status: "apagada"; hit: ModerationHit; removido: boolean }
	| { status: "sem_admin"; hit: ModerationHit }
	| { status: "erro"; hit: ModerationHit; detail: string };

/**
 * Modera uma mensagem de grupo: detecta link/palavra proibida, apaga
 * (só se o número for admin; senão registra e avisa no grupo se
 * configurado), avisa e, se configurado e reincidente, remove.
 * Admins do grupo não são moderados (quem chama passa senderIsAdmin).
 */
export async function moderateGroupMessage(
	deps: GroupServiceDeps,
	input: {
		settings: GroupAutomationSettings | null;
		groupJid: string;
		groupName?: string | null;
		text: string;
		messageKey: unknown;
		providerMessageId?: string | null;
		senderJid?: string | null;
		senderNumber?: string | null;
		senderName?: string | null;
		senderIsAdmin?: boolean;
	},
): Promise<ModerationOutcome> {
	const settings = input.settings;
	if (!settings?.moderationEnabled) return { status: "sem_regra" };
	if (input.senderIsAdmin) return { status: "sem_infracao" };
	const hit = detectModerationHit(input.text, {
		blockLinks: settings.blockLinks,
		forbiddenWords: settings.forbiddenWords,
	});
	if (!hit) return { status: "sem_infracao" };

	const base = {
		groupId: settings.groupId,
		deviceId: settings.deviceId,
		participantJid: input.senderJid ?? null,
		participantNumber: input.senderNumber ?? null,
		participantName: input.senderName ?? null,
		providerMessageId: input.providerMessageId ?? null,
		reason: hit.reason,
		matched: hit.matched,
	};
	const variables = groupFlowVariables({
		groupJid: input.groupJid,
		groupName: input.groupName,
		participantName: input.senderName,
		participantNumber: input.senderNumber,
		participantJid: input.senderJid,
		messageText: input.text,
		evento: "mensagem",
	});
	const warn = async () => {
		if (!settings.warnInGroup) return;
		const text = renderGroupTemplate(
			settings.warnMessage?.trim() || DEFAULT_WARN_MESSAGE,
			variables,
		);
		await deps.sendText(settings.deviceId, input.groupJid, text);
		await deps.recordLog({ ...base, action: "avisada", detail: null });
	};

	const ownAdmin = await deps.isOwnAdmin(settings.deviceId, input.groupJid);
	if (ownAdmin !== true) {
		// Sem admin não dá para apagar: registra, avisa (se configurado)
		// e deixa a mensagem — nunca finge que apagou.
		await deps.recordLog({
			...base,
			action: "sem_admin",
			detail:
				ownAdmin === false
					? "O número conectado não é admin deste grupo; mensagem não apagada"
					: "Não foi possível confirmar se o número é admin; mensagem não apagada",
		});
		await warn().catch(() => undefined);
		return { status: "sem_admin", hit };
	}

	try {
		await deps.deleteMessage(
			settings.deviceId,
			input.groupJid,
			input.messageKey,
		);
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		await deps.recordLog({ ...base, action: "erro", detail });
		return { status: "erro", hit, detail };
	}
	await deps.recordLog({ ...base, action: "apagada", detail: null });
	await warn().catch(() => undefined);

	let removido = false;
	if (
		settings.removeRepeatOffender &&
		input.senderJid &&
		settings.repeatThreshold >= 2
	) {
		const previous = await deps.countPreviousOffenses(
			settings.groupId,
			input.senderJid,
		);
		// previous + esta infração atingiu o limiar?
		if (previous + 1 >= settings.repeatThreshold) {
			try {
				await deps.removeParticipant(
					settings.deviceId,
					input.groupJid,
					input.senderJid,
				);
				removido = true;
				await deps.recordLog({
					...base,
					action: "removido",
					detail: `Removido após ${previous + 1} infrações (limiar ${settings.repeatThreshold})`,
				});
			} catch (error) {
				await deps.recordLog({
					...base,
					action: "erro",
					detail: `Falha ao remover reincidente: ${error instanceof Error ? error.message : String(error)}`,
				});
			}
		}
	}
	return { status: "apagada", hit, removido };
}

export type WelcomeOutcome = { grupo: boolean; dm: boolean };

/** Boas-vindas configuradas por grupo: mensagem no grupo e/ou DM. */
export async function sendGroupWelcome(
	deps: Pick<GroupServiceDeps, "sendText">,
	input: {
		settings: GroupAutomationSettings | null;
		groupJid: string;
		groupName?: string | null;
		participantJid: string;
		participantNumber?: string | null;
		participantName?: string | null;
	},
): Promise<WelcomeOutcome> {
	const settings = input.settings;
	const outcome: WelcomeOutcome = { grupo: false, dm: false };
	if (!settings?.welcomeEnabled) return outcome;
	const variables = groupFlowVariables({
		groupJid: input.groupJid,
		groupName: input.groupName,
		participantName: input.participantName,
		participantNumber: input.participantNumber,
		participantJid: input.participantJid,
		evento: "entrada",
	});
	const groupText = settings.welcomeGroupMessage?.trim();
	if (groupText) {
		await deps.sendText(
			settings.deviceId,
			input.groupJid,
			renderGroupTemplate(groupText, variables),
		);
		outcome.grupo = true;
	}
	const dmText = settings.welcomeDmMessage?.trim();
	if (dmText) {
		// DM vai para o JID de telefone quando conhecido (LID nem sempre
		// aceita conversa nova); senão tenta o JID do participante.
		const dmJid = input.participantNumber
			? `${input.participantNumber.replace(/\D/g, "")}@s.whatsapp.net`
			: input.participantJid;
		await deps.sendText(
			settings.deviceId,
			dmJid,
			renderGroupTemplate(dmText, variables),
		);
		outcome.dm = true;
	}
	return outcome;
}
