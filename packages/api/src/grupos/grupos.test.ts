import { describe, expect, test } from "bun:test";
import {
	type CampaignRecipientRecord,
	type CampaignRecord,
	type CampaignStore,
	processCampaignDispatch,
} from "../campaigns/service";
import { validarMensagemGrupo } from "./mensagem-grupo";
import {
	descreverRecorrencia,
	proximaExecucao,
	proximasExecucoes,
	validarRegraRecorrencia,
} from "./recorrencia";
import {
	type AgendamentoGrupoRecord,
	type AgendamentoGrupoStore,
	cancelarAgendamentoGrupo,
	executarAgendamentoGrupo,
	pausarAgendamentoGrupo,
	retomarAgendamentoGrupo,
} from "./servico-agendamento";

// 2026-12-11 é sexta-feira. America/Fortaleza = UTC-3 (sem horário de verão).
const SEXTA_10H_FORTALEZA = new Date("2026-12-11T13:00:00.000Z");

describe("recorrência de agendamento para grupos", () => {
	test("diário: hoje se ainda não passou, amanhã se já passou (fuso Fortaleza)", () => {
		const regra = {
			frequency: "diario" as const,
			timeOfDay: "09:30",
			timezone: "America/Fortaleza",
		};
		// 08:00 em Fortaleza (11:00Z) -> hoje 09:30 Fortaleza = 12:30Z
		expect(
			proximaExecucao(regra, new Date("2026-12-11T11:00:00Z"))?.toISOString(),
		).toBe("2026-12-11T12:30:00.000Z");
		// 10:00 em Fortaleza -> amanhã
		expect(proximaExecucao(regra, SEXTA_10H_FORTALEZA)?.toISOString()).toBe(
			"2026-12-12T12:30:00.000Z",
		);
		// Exatamente no horário: próxima é amanhã (estritamente depois)
		expect(
			proximaExecucao(regra, new Date("2026-12-11T12:30:00Z"))?.toISOString(),
		).toBe("2026-12-12T12:30:00.000Z");
	});

	test("semanal: virada de semana (sexta -> segunda)", () => {
		const regra = {
			frequency: "semanal" as const,
			timeOfDay: "08:00",
			weekDays: [1], // segunda
			timezone: "America/Fortaleza",
		};
		// Sexta 11/12 -> segunda 14/12 08:00 Fortaleza = 11:00Z
		expect(proximaExecucao(regra, SEXTA_10H_FORTALEZA)?.toISOString()).toBe(
			"2026-12-14T11:00:00.000Z",
		);
		const proximas = proximasExecucoes(
			{ ...regra, weekDays: [1, 5] },
			SEXTA_10H_FORTALEZA,
			3,
		).map((data) => data.toISOString());
		expect(proximas).toEqual([
			"2026-12-14T11:00:00.000Z", // segunda
			"2026-12-18T11:00:00.000Z", // sexta seguinte
			"2026-12-21T11:00:00.000Z", // segunda
		]);
	});

	test("mensal: dia 31 em mês curto cai no último dia; virada de ano", () => {
		const regra = {
			frequency: "mensal" as const,
			timeOfDay: "18:00",
			monthDay: 31,
			timezone: "America/Fortaleza",
		};
		// 01/02/2027 -> 28/02/2027 18:00 Fortaleza = 21:00Z
		expect(
			proximaExecucao(regra, new Date("2027-02-01T12:00:00Z"))?.toISOString(),
		).toBe("2027-02-28T21:00:00.000Z");
		// Depois de 31/12/2026 18:00 Fortaleza -> 31/01/2027
		expect(
			proximaExecucao(regra, new Date("2026-12-31T22:00:00Z"))?.toISOString(),
		).toBe("2027-01-31T21:00:00.000Z");
	});

	test("fuso diferente muda o instante UTC (São Paulo x UTC x Tóquio)", () => {
		const base = { frequency: "diario" as const, timeOfDay: "09:00" };
		const depois = new Date("2026-12-11T00:00:00Z");
		expect(
			proximaExecucao({ ...base, timezone: "UTC" }, depois)?.toISOString(),
		).toBe("2026-12-11T09:00:00.000Z");
		expect(
			proximaExecucao(
				{ ...base, timezone: "America/Sao_Paulo" },
				depois,
			)?.toISOString(),
		).toBe("2026-12-11T12:00:00.000Z");
		// 09:00 em Tóquio (UTC+9) já passou em 11/12 quando é 00:00Z? Não:
		// 09:00 JST de 11/12 = 00:00Z de 11/12, igual a `depois` -> dia 12.
		expect(
			proximaExecucao(
				{ ...base, timezone: "Asia/Tokyo" },
				depois,
			)?.toISOString(),
		).toBe("2026-12-12T00:00:00.000Z");
	});

	test("avulso e fim da recorrência", () => {
		const scheduledAt = new Date("2026-12-20T15:00:00Z");
		expect(
			proximaExecucao(
				{ frequency: "avulso", scheduledAt },
				SEXTA_10H_FORTALEZA,
			)?.toISOString(),
		).toBe(scheduledAt.toISOString());
		expect(
			proximaExecucao({ frequency: "avulso", scheduledAt }, scheduledAt),
		).toBeNull();
		expect(
			proximaExecucao(
				{
					frequency: "diario",
					timeOfDay: "09:00",
					timezone: "America/Fortaleza",
					endsAt: new Date("2026-12-11T12:00:00Z"),
				},
				SEXTA_10H_FORTALEZA,
			),
		).toBeNull();
	});

	test("validação e descrição em pt-BR", () => {
		expect(
			validarRegraRecorrencia(
				{ frequency: "semanal", timeOfDay: "09:00", weekDays: [] },
				SEXTA_10H_FORTALEZA,
			),
		).toContain("dia da semana");
		expect(
			validarRegraRecorrencia(
				{ frequency: "diario", timeOfDay: "25:00" },
				SEXTA_10H_FORTALEZA,
			),
		).toContain("HH:MM");
		expect(
			validarRegraRecorrencia(
				{ frequency: "diario", timeOfDay: "09:00", timezone: "Fuso/Invalido" },
				SEXTA_10H_FORTALEZA,
			),
		).toContain("Fuso horário inválido");
		expect(
			descreverRecorrencia({
				frequency: "semanal",
				timeOfDay: "09:30",
				weekDays: [1, 3],
				timezone: "America/Fortaleza",
			}),
		).toContain("segunda-feira");
	});

	test("mensagem: imagem/link exigem URL https", () => {
		expect(
			validarMensagemGrupo({
				messageType: "imagem",
				body: "oi",
				mediaUrl: "http://x",
			}),
		).toContain("https");
		expect(
			validarMensagemGrupo({
				messageType: "link",
				body: "oi",
				mediaUrl: "https://exemplo.com",
			}),
		).toBeNull();
		expect(
			validarMensagemGrupo({ messageType: "texto", body: "  " }),
		).toContain("Escreva a mensagem");
	});
});

function agendamentoBase(
	patch: Partial<AgendamentoGrupoRecord> = {},
): AgendamentoGrupoRecord {
	return {
		id: "ag1",
		tenantId: "org1",
		createdByUserId: "user1",
		deviceId: "dev1",
		name: "Aviso da semana",
		status: "ativa",
		messageType: "texto",
		body: "Olá, {{grupo}}!",
		mediaUrl: null,
		audience: { tipo: "grupos", groupIds: ["g1", "g2", "g3"] },
		frequency: "semanal",
		timeOfDay: "09:30",
		weekDays: [5],
		monthDay: null,
		timezone: "America/Fortaleza",
		scheduledAt: null,
		endsAt: null,
		nextRunAt: new Date("2026-12-11T12:30:00Z"),
		intervalMinSeconds: 10,
		intervalMaxSeconds: 30,
		...patch,
	};
}

function storeFake(schedule: AgendamentoGrupoRecord) {
	const targets: Record<string, unknown>[] = [];
	const enqueued: { scheduleId: string; runAt: Date }[] = [];
	const store: AgendamentoGrupoStore = {
		async getSchedule() {
			return schedule;
		},
		async claimRun({ expectedNextRunAt, nextRunAt }) {
			if (
				schedule.status !== "ativa" ||
				schedule.nextRunAt?.getTime() !== expectedNextRunAt.getTime()
			) {
				return false;
			}
			schedule.nextRunAt = nextRunAt;
			if (!nextRunAt) schedule.status = "concluida";
			return true;
		},
		async updateSchedule(_id, patch) {
			Object.assign(schedule, patch);
		},
		async resolveGroups() {
			return [
				{ id: "g1", jid: "111@g.us", subject: "Clientes VIP", isMember: true },
				{ id: "g2", jid: "222@g.us", subject: "Promoções", isMember: true },
				{ id: "g3", jid: "333@g.us", subject: "Grupo antigo", isMember: false },
			];
		},
		async createRun() {
			return "run1";
		},
		async recordTarget(input) {
			targets.push({ ...input });
		},
		async finishRun(input) {
			targets.push({ finish: input });
		},
	};
	return { store, targets, enqueued };
}

describe("execução de agendamento para grupos (envio mockado)", () => {
	test("sucesso parcial: erro num grupo não derruba os outros; ignorado registrado; próxima execução enfileirada", async () => {
		const schedule = agendamentoBase();
		const { store, targets, enqueued } = storeFake(schedule);
		const enviados: string[] = [];
		const esperas: number[] = [];
		const resultado = await executarAgendamentoGrupo("ag1", {
			store,
			sendToGroup: async ({ group, mensagem }) => {
				enviados.push(`${group.jid}:${mensagem.body}`);
				if (group.id === "g2") throw new Error("grupo fechado para mensagens");
				return { providerMessageId: `msg-${group.id}` };
			},
			enqueueNext: async (input) => {
				enqueued.push(input);
			},
			now: () => SEXTA_10H_FORTALEZA,
			random: () => 0.5,
			sleep: async (ms) => {
				esperas.push(ms);
			},
		});
		expect(resultado.action).toBe("executada");
		if (resultado.action === "executada") {
			expect(resultado.enviados).toBe(1);
			expect(resultado.erros).toBe(1);
			expect(resultado.ignorados).toBe(1);
			// Sexta seguinte 09:30 Fortaleza
			expect(resultado.nextRunAt?.toISOString()).toBe(
				"2026-12-18T12:30:00.000Z",
			);
		}
		expect(enviados).toEqual([
			"111@g.us:Olá, Clientes VIP!",
			"222@g.us:Olá, Promoções!",
		]);
		// Intervalo aleatório só entre envios (10–30s, random 0.5 -> 20s)
		expect(esperas).toEqual([20_000]);
		expect(enqueued).toHaveLength(1);
		const porGrupo = targets.filter((t) => !("finish" in t));
		expect(porGrupo.map((t) => t.status)).toEqual([
			"enviado",
			"erro",
			"ignorado",
		]);
		const finish = targets.find((t) => "finish" in t)?.finish as {
			status: string;
		};
		expect(finish.status).toBe("parcial");
	});

	test("ainda não venceu: reagenda sem enviar; pausado/cancelado não executa", async () => {
		const schedule = agendamentoBase({
			nextRunAt: new Date("2026-12-18T12:30:00Z"),
		});
		const { store, enqueued } = storeFake(schedule);
		let envios = 0;
		const deps = {
			store,
			sendToGroup: async () => {
				envios += 1;
				return {};
			},
			enqueueNext: async (input: { scheduleId: string; runAt: Date }) => {
				enqueued.push(input);
			},
			now: () => SEXTA_10H_FORTALEZA,
			sleep: async () => {},
		};
		expect((await executarAgendamentoGrupo("ag1", deps)).action).toBe(
			"aguardando",
		);
		expect(envios).toBe(0);
		expect(enqueued).toHaveLength(1);

		schedule.status = "pausada";
		schedule.nextRunAt = new Date("2026-12-11T12:30:00Z");
		expect((await executarAgendamentoGrupo("ag1", deps)).action).toBe(
			"pausada",
		);
		expect(envios).toBe(0);
	});

	test("avulso conclui após executar; pausar/retomar/cancelar", async () => {
		const schedule = agendamentoBase({
			frequency: "avulso",
			scheduledAt: new Date("2026-12-11T12:30:00Z"),
			nextRunAt: new Date("2026-12-11T12:30:00Z"),
		});
		const { store } = storeFake(schedule);
		const resultado = await executarAgendamentoGrupo("ag1", {
			store,
			sendToGroup: async () => ({ providerMessageId: "m1" }),
			enqueueNext: async () => {},
			now: () => SEXTA_10H_FORTALEZA,
			sleep: async () => {},
		});
		expect(resultado.action).toBe("executada");
		expect(schedule.status).toBe("concluida");
		expect(schedule.nextRunAt).toBeNull();

		const recorrente = agendamentoBase();
		const fake = storeFake(recorrente);
		expect((await pausarAgendamentoGrupo(fake.store, "ag1")).ok).toBe(true);
		const retomado = await retomarAgendamentoGrupo(
			fake.store,
			"ag1",
			async () => {},
			SEXTA_10H_FORTALEZA,
		);
		expect(retomado.ok).toBe(true);
		expect(retomado.nextRunAt?.toISOString()).toBe("2026-12-18T12:30:00.000Z");
		expect((await cancelarAgendamentoGrupo(fake.store, "ag1")).ok).toBe(true);
		expect(recorrente.status).toBe("cancelada");
	});
});

describe("campanha para grupos (motor existente)", () => {
	function campanhaGrupos(patch: Partial<CampaignRecord> = {}): CampaignRecord {
		return {
			id: "camp1",
			tenantId: "org1",
			createdByUserId: "user1",
			deviceId: "dev1",
			channel: "whatsapp",
			name: "Campanha grupos",
			status: "enviando",
			subject: null,
			body: "Oferta para {{grupo}}",
			onlyPriorRelationship: false,
			intervalMinSeconds: 30,
			intervalMaxSeconds: 90,
			dailyLimit: 2,
			dailyLimitGrowth: 0,
			allowTransactionalSmtp: false,
			scheduledAt: null,
			startedAt: SEXTA_10H_FORTALEZA,
			audienceTipo: "grupos",
			messageType: "texto",
			mediaUrl: null,
			...patch,
		};
	}

	function storeCampanha(
		campaign: CampaignRecord,
		recipients: CampaignRecipientRecord[],
		sentTodayGrupos = 0,
	) {
		const enqueued: Date[] = [];
		const contagens: (boolean | undefined)[] = [];
		const store: CampaignStore = {
			async getCampaign() {
				return campaign;
			},
			async updateCampaign(_id, patch) {
				Object.assign(campaign, patch);
			},
			async claimNextPendingRecipient() {
				const next = recipients.find((r) => r.status === "pendente");
				if (!next) return null;
				next.status = "enviando";
				next.attempts += 1;
				return next;
			},
			async resetStaleSending() {
				return 0;
			},
			async countPendingRecipients() {
				return recipients.filter((r) => r.status === "pendente").length;
			},
			async cancelPendingRecipients() {
				let total = 0;
				for (const r of recipients) {
					if (r.status === "pendente") {
						r.status = "cancelado";
						total += 1;
					}
				}
				return total;
			},
			async updateRecipient(id, patch) {
				const recipient = recipients.find((r) => r.id === id);
				if (recipient) Object.assign(recipient, patch);
			},
			async isOptedOut() {
				// Mesmo que exista opt-out com esse destino, grupo ignora.
				return true;
			},
			async countSentSince(input) {
				contagens.push(input.somenteGrupos);
				return input.somenteGrupos ? sentTodayGrupos : 999;
			},
		};
		return { store, enqueued, contagens };
	}

	const grupo = (id: string, subject: string): CampaignRecipientRecord => ({
		id,
		campaignId: "camp1",
		contactId: null,
		groupId: `g-${id}`,
		channel: "whatsapp",
		destination: `${id}@g.us`,
		name: subject,
		status: "pendente",
		attempts: 0,
	});

	test("envia grupo a grupo com intervalo aleatório, sem opt-out PARAR, teto só de grupos", async () => {
		const campaign = campanhaGrupos();
		const recipients = [
			grupo("111", "Clientes VIP"),
			grupo("222", "Promoções"),
		];
		const { store, enqueued, contagens } = storeCampanha(campaign, recipients);
		const textos: string[] = [];
		const deps = {
			store,
			senders: {
				sendWhatsApp: async ({ text }: { text: string }) => {
					textos.push(text);
					return { providerMessageId: "m" };
				},
				sendEmail: async () => ({}),
			},
			enqueueNext: async ({ runAt }: { runAt: Date }) => {
				enqueued.push(runAt);
			},
			now: () => SEXTA_10H_FORTALEZA,
			random: () => 0.5,
		};
		const primeiro = await processCampaignDispatch("camp1", deps);
		expect(primeiro.action).toBe("enviado");
		expect(textos).toEqual(["Oferta para Clientes VIP"]);
		expect(contagens).toEqual([true]);
		// Intervalo 30–90s com random 0.5 -> 60s
		expect(enqueued[0]?.getTime()).toBe(SEXTA_10H_FORTALEZA.getTime() + 60_000);

		const segundo = await processCampaignDispatch("camp1", deps);
		expect(segundo.action).toBe("enviado");
		expect(recipients.map((r) => r.status)).toEqual(["enviado", "enviado"]);
		expect(campaign.status).toBe("concluida");
	});

	test("erro num grupo marca só ele e a campanha segue; teto de grupos/dia segura", async () => {
		const campaign = campanhaGrupos();
		const recipients = [grupo("111", "A"), grupo("222", "B")];
		const { store } = storeCampanha(campaign, recipients);
		let chamada = 0;
		const resultado = await processCampaignDispatch("camp1", {
			store,
			senders: {
				sendWhatsApp: async () => {
					chamada += 1;
					throw new Error("sem permissão no grupo");
				},
				sendEmail: async () => ({}),
			},
			enqueueNext: async () => {},
			now: () => SEXTA_10H_FORTALEZA,
			random: () => 0,
		});
		expect(resultado.action).toBe("erro");
		expect(chamada).toBe(1);
		expect(recipients[0]?.status).toBe("erro");
		expect(recipients[1]?.status).toBe("pendente");

		// Teto de 2 grupos/dia já atingido -> reagenda para amanhã
		const campaign2 = campanhaGrupos({ id: "camp2" });
		const recipients2 = [grupo("333", "C")];
		const fake2 = storeCampanha(campaign2, recipients2, 2);
		const teto = await processCampaignDispatch("camp2", {
			store: fake2.store,
			senders: {
				sendWhatsApp: async () => ({}),
				sendEmail: async () => ({}),
			},
			enqueueNext: async () => {},
			now: () => SEXTA_10H_FORTALEZA,
			random: () => 0,
		});
		expect(teto.action).toBe("teto_diario");
		expect(recipients2[0]?.status).toBe("pendente");
	});
});
