import { describe, expect, test } from "bun:test";
import { resolveRecipientJid } from "../engine/whatsapp-node-actions";
import {
	detectModerationHit,
	groupFlowVariables,
	isOwnGroupMessage,
	matchesGroupMessageTrigger,
	matchesGroupParticipantTrigger,
	parseGroupTriggerConfig,
} from "./group-core";
import {
	type GroupAutomationSettings,
	type GroupServiceDeps,
	moderateGroupMessage,
	sendGroupWelcome,
} from "./group-service";

const GRUPO = "120207000000000000@g.us";
const OUTRO = "120207111111111111@g.us";

function config(extra: Record<string, unknown> = {}) {
	const parsed = parseGroupTriggerConfig({
		triggerKind: "group_message",
		keywords: ["preço", "pix"],
		matchType: "contains",
		...extra,
	});
	if (!parsed) throw new Error("config inválida");
	return parsed;
}

describe("gatilho de mensagem em grupo", () => {
	test("contém palavra-chave em qualquer grupo", () => {
		expect(
			matchesGroupMessageTrigger(config(), {
				groupJid: GRUPO,
				text: "Qual o PREÇO disso?",
			}),
		).toBe(true);
		expect(
			matchesGroupMessageTrigger(config(), {
				groupJid: GRUPO,
				text: "bom dia",
			}),
		).toBe(false);
	});

	test("texto exato e qualquer texto", () => {
		expect(
			matchesGroupMessageTrigger(config({ matchType: "exact" }), {
				groupJid: GRUPO,
				text: " pix ",
			}),
		).toBe(true);
		expect(
			matchesGroupMessageTrigger(config({ matchType: "exact" }), {
				groupJid: GRUPO,
				text: "manda o pix",
			}),
		).toBe(false);
		expect(
			matchesGroupMessageTrigger(config({ matchType: "any", keywords: [] }), {
				groupJid: GRUPO,
				text: "qualquer coisa",
			}),
		).toBe(true);
	});

	test("grupo específico não dispara em outro grupo", () => {
		const c = config({ groupJid: GRUPO });
		expect(
			matchesGroupMessageTrigger(c, { groupJid: GRUPO, text: "pix" }),
		).toBe(true);
		expect(
			matchesGroupMessageTrigger(c, { groupJid: OUTRO, text: "pix" }),
		).toBe(false);
	});

	test("filtro só admins e números específicos", () => {
		const admins = config({ senderFilter: "admins" });
		expect(
			matchesGroupMessageTrigger(admins, {
				groupJid: GRUPO,
				text: "pix",
				senderIsAdmin: true,
			}),
		).toBe(true);
		expect(
			matchesGroupMessageTrigger(admins, {
				groupJid: GRUPO,
				text: "pix",
				senderIsAdmin: false,
			}),
		).toBe(false);
		const numeros = config({
			senderFilter: "numeros",
			senderNumbers: ["+55 (86) 99999-0000"],
		});
		expect(
			matchesGroupMessageTrigger(numeros, {
				groupJid: GRUPO,
				text: "pix",
				senderNumber: "5586999990000",
			}),
		).toBe(true);
		expect(
			matchesGroupMessageTrigger(numeros, {
				groupJid: GRUPO,
				text: "pix",
				senderNumber: "5586888880000",
			}),
		).toBe(false);
	});

	test("config inválida/sem triggerKind de grupo retorna null", () => {
		expect(parseGroupTriggerConfig({ triggerKind: "keyword" })).toBeNull();
		expect(parseGroupTriggerConfig(null)).toBeNull();
		// JID de grupo inválido vira "qualquer grupo", não quebra.
		expect(config({ groupJid: "123@s.whatsapp.net" }).groupJid).toBeNull();
	});
});

describe("anti-loop", () => {
	test("fromMe e próprio número/JID/LID não redisparam", () => {
		expect(isOwnGroupMessage({ fromMe: true })).toBe(true);
		expect(
			isOwnGroupMessage({
				senderNumber: "5586999990000",
				ownNumber: "+55 86 99999-0000",
			}),
		).toBe(true);
		expect(
			isOwnGroupMessage({
				senderJid: "5586999990000:3@s.whatsapp.net",
				ownJid: "5586999990000@s.whatsapp.net",
			}),
		).toBe(true);
		expect(isOwnGroupMessage({ senderLid: "123@lid", ownLid: "123@lid" })).toBe(
			true,
		);
		expect(
			isOwnGroupMessage({
				senderNumber: "5586888880000",
				ownNumber: "5586999990000",
			}),
		).toBe(false);
	});
});

describe("eventos de participante e variáveis", () => {
	test("entrada/saída casam com o gatilho certo", () => {
		const entrou = parseGroupTriggerConfig({
			triggerKind: "group_member_joined",
			groupJid: GRUPO,
		});
		const saiu = parseGroupTriggerConfig({
			triggerKind: "group_member_left",
		});
		if (!entrou || !saiu) throw new Error("config inválida");
		expect(matchesGroupParticipantTrigger(entrou, "add", GRUPO)).toBe(true);
		expect(matchesGroupParticipantTrigger(entrou, "remove", GRUPO)).toBe(false);
		expect(matchesGroupParticipantTrigger(entrou, "add", OUTRO)).toBe(false);
		expect(matchesGroupParticipantTrigger(saiu, "remove", OUTRO)).toBe(true);
		expect(matchesGroupParticipantTrigger(saiu, "promote", OUTRO)).toBe(false);
	});

	test("variáveis do grupo e do participante", () => {
		const vars = groupFlowVariables({
			groupJid: GRUPO,
			groupName: "Clientes VIP",
			participantName: "Maria",
			participantNumber: "+55 86 99999-0000",
			messageText: "oi",
			evento: "entrada",
		});
		expect(vars.grupo_nome).toBe("Clientes VIP");
		expect(vars.participante_nome).toBe("Maria");
		expect(vars.participante_telefone).toBe("5586999990000");
		expect(vars.mensagem).toBe("oi");
		expect(vars.nome).toBe("Maria");
		expect(vars._grupo_jid).toBe(GRUPO);
	});
});

function settings(
	extra: Partial<GroupAutomationSettings> = {},
): GroupAutomationSettings {
	return {
		groupId: "grupo-1",
		deviceId: "device-1",
		welcomeEnabled: true,
		welcomeGroupMessage:
			"Bem-vindo(a), {{participante_nome}}, ao {{grupo_nome}}!",
		welcomeDmMessage: "Oi {{participante_nome}}! Qualquer dúvida, chama aqui.",
		moderationEnabled: true,
		blockLinks: true,
		forbiddenWords: ["golpe"],
		warnInGroup: true,
		warnMessage: null,
		removeRepeatOffender: false,
		repeatThreshold: 3,
		...extra,
	};
}

function fakeDeps(ownAdmin: boolean | null, previous = 0) {
	const calls = {
		sent: [] as { jid: string; text: string }[],
		deleted: 0,
		removed: [] as string[],
		logs: [] as { action: string; reason: string; matched: string }[],
	};
	const deps: GroupServiceDeps = {
		sendText: async (_deviceId, jid, text) => {
			calls.sent.push({ jid, text });
		},
		deleteMessage: async () => {
			calls.deleted += 1;
		},
		removeParticipant: async (_d, _g, participantJid) => {
			calls.removed.push(participantJid);
		},
		isOwnAdmin: async () => ownAdmin,
		recordLog: async (entry) => {
			calls.logs.push(entry);
		},
		countPreviousOffenses: async () => previous,
	};
	return { deps, calls };
}

const mensagemLink = {
	groupJid: GRUPO,
	groupName: "Clientes VIP",
	text: "entra aqui https://spam.example.com/oferta?x=1",
	messageKey: { id: "MSG1", remoteJid: GRUPO },
	providerMessageId: "MSG1",
	senderJid: "5586888880000@s.whatsapp.net",
	senderNumber: "5586888880000",
	senderName: "João",
};

describe("moderação básica", () => {
	test("detecta link (só domínio) e palavra proibida como palavra", () => {
		expect(
			detectModerationHit("veja www.loja.com/promo", {
				blockLinks: true,
				forbiddenWords: [],
			}),
		).toEqual({ reason: "link", matched: "loja.com" });
		expect(
			detectModerationHit("isso é um GOLPE!", {
				blockLinks: false,
				forbiddenWords: ["golpe"],
			})?.reason,
		).toBe("palavra_proibida");
		// Substring não conta: "golpeado" não é a palavra "golpe".
		expect(
			detectModerationHit("fui golpeado ontem", {
				blockLinks: false,
				forbiddenWords: ["golpe"],
			}),
		).toBeNull();
		expect(
			detectModerationHit("bom dia, pessoal", {
				blockLinks: true,
				forbiddenWords: ["golpe"],
			}),
		).toBeNull();
	});

	test("admin: apaga, avisa no grupo e registra", async () => {
		const { deps, calls } = fakeDeps(true);
		const outcome = await moderateGroupMessage(deps, {
			settings: settings(),
			...mensagemLink,
		});
		expect(outcome.status).toBe("apagada");
		expect(calls.deleted).toBe(1);
		expect(calls.sent).toHaveLength(1);
		expect(calls.sent[0]?.jid).toBe(GRUPO);
		expect(calls.sent[0]?.text).toContain("João");
		expect(calls.logs.map((log) => log.action)).toEqual(["apagada", "avisada"]);
		expect(calls.logs[0]?.matched).toBe("spam.example.com");
	});

	test("sem admin: não apaga, registra sem_admin e avisa", async () => {
		const { deps, calls } = fakeDeps(false);
		const outcome = await moderateGroupMessage(deps, {
			settings: settings(),
			...mensagemLink,
		});
		expect(outcome.status).toBe("sem_admin");
		expect(calls.deleted).toBe(0);
		expect(calls.logs.map((log) => log.action)).toEqual([
			"sem_admin",
			"avisada",
		]);
	});

	test("admin do grupo não é moderado; regra desligada não faz nada", async () => {
		const { deps, calls } = fakeDeps(true);
		expect(
			(
				await moderateGroupMessage(deps, {
					settings: settings(),
					...mensagemLink,
					senderIsAdmin: true,
				})
			).status,
		).toBe("sem_infracao");
		expect(
			(
				await moderateGroupMessage(deps, {
					settings: settings({ moderationEnabled: false }),
					...mensagemLink,
				})
			).status,
		).toBe("sem_regra");
		expect(calls.deleted).toBe(0);
		expect(calls.logs).toHaveLength(0);
	});

	test("reincidente: remove só se configurado e no limiar", async () => {
		const ligado = fakeDeps(true, 2);
		const outcome = await moderateGroupMessage(ligado.deps, {
			settings: settings({ removeRepeatOffender: true, repeatThreshold: 3 }),
			...mensagemLink,
		});
		expect(outcome).toMatchObject({ status: "apagada", removido: true });
		expect(ligado.calls.removed).toEqual([mensagemLink.senderJid]);

		const desligado = fakeDeps(true, 10);
		const outcome2 = await moderateGroupMessage(desligado.deps, {
			settings: settings({ removeRepeatOffender: false }),
			...mensagemLink,
		});
		expect(outcome2).toMatchObject({ status: "apagada", removido: false });
		expect(desligado.calls.removed).toHaveLength(0);
	});
});

describe("boas-vindas por grupo", () => {
	test("envia no grupo e na DM com variáveis renderizadas", async () => {
		const { deps, calls } = fakeDeps(true);
		const outcome = await sendGroupWelcome(deps, {
			settings: settings(),
			groupJid: GRUPO,
			groupName: "Clientes VIP",
			participantJid: "123456@lid",
			participantNumber: "5586999990000",
			participantName: "Maria",
		});
		expect(outcome).toEqual({ grupo: true, dm: true });
		expect(calls.sent[0]).toEqual({
			jid: GRUPO,
			text: "Bem-vindo(a), Maria, ao Clientes VIP!",
		});
		expect(calls.sent[1]?.jid).toBe("5586999990000@s.whatsapp.net");
	});

	test("desligado ou sem mensagem não envia", async () => {
		const { deps, calls } = fakeDeps(true);
		const outcome = await sendGroupWelcome(deps, {
			settings: settings({
				welcomeEnabled: false,
			}),
			groupJid: GRUPO,
			participantJid: "5586999990000@s.whatsapp.net",
		});
		expect(outcome).toEqual({ grupo: false, dm: false });
		expect(calls.sent).toHaveLength(0);
	});
});

describe("destinatário grupo do gatilho", () => {
	test("resolve para o grupo que disparou o fluxo", () => {
		expect(
			resolveRecipientJid({ recipientType: "grupo_do_gatilho" }, "", {
				_grupo_jid: GRUPO,
				_grupo_nome: "Clientes VIP",
			}),
		).toEqual({ ok: true, jid: GRUPO, descricao: "grupo:Clientes VIP" });
	});

	test("sem grupo na execução retorna erro tratável", () => {
		const resolution = resolveRecipientJid(
			{ recipientType: "grupo_do_gatilho" },
			"5586999990000@s.whatsapp.net",
			{},
		);
		expect(resolution.ok).toBe(false);
	});
});
