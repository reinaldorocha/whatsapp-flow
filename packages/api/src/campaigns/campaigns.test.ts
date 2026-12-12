import { describe, expect, test } from "bun:test";
import {
	type buildCampaignEmail,
	type CampaignEmailSettingRow,
	resolveCampaignEmailConfig,
	sendCampaignEmail,
} from "./email";
import {
	appendWhatsAppOptOutHint,
	campaignDayIndex,
	campaignOptOutOrIn,
	createUnsubscribeToken,
	dailyLimitForDay,
	listUnsubscribeHeaders,
	nextDayStart,
	randomIntervalMs,
	renderCampaignTemplate,
	startOfDay,
	validateCampaignPacing,
	verifyUnsubscribeToken,
} from "./protections";
import {
	type CampaignRecipientRecord,
	type CampaignRecord,
	type CampaignSenders,
	type CampaignStore,
	cancelCampaign,
	pauseCampaign,
	processCampaignDispatch,
	resumeCampaign,
} from "./service";

// ── Fake store em memória (mesma semântica do Drizzle) ────────────────

function makeCampaign(overrides: Partial<CampaignRecord> = {}): CampaignRecord {
	return {
		id: "camp-1",
		tenantId: "tenant-1",
		createdByUserId: "user-1",
		deviceId: "device-1",
		channel: "whatsapp",
		name: "Oferta",
		status: "enviando",
		subject: null,
		body: "Olá {{primeiro_nome}}!",
		onlyPriorRelationship: true,
		intervalMinSeconds: 30,
		intervalMaxSeconds: 90,
		dailyLimit: 50,
		dailyLimitGrowth: 10,
		allowTransactionalSmtp: false,
		scheduledAt: null,
		startedAt: new Date("2026-12-11T09:00:00"),
		...overrides,
	};
}

function makeRecipient(
	id: string,
	overrides: Partial<CampaignRecipientRecord> = {},
): CampaignRecipientRecord {
	return {
		id,
		campaignId: "camp-1",
		contactId: `contact-${id}`,
		channel: "whatsapp",
		destination: `55869999900${id}`,
		name: "Maria Silva",
		status: "pendente",
		attempts: 0,
		...overrides,
	};
}

class FakeStore implements CampaignStore {
	campaign: CampaignRecord;
	recipients: CampaignRecipientRecord[];
	optOuts = new Set<string>();
	sentToday = 0;
	statusDetail: string | null = null;

	constructor(campaign: CampaignRecord, recipients: CampaignRecipientRecord[]) {
		this.campaign = campaign;
		this.recipients = recipients;
	}
	async getCampaign() {
		return this.campaign;
	}
	async updateCampaign(_id: string, patch: Record<string, unknown>) {
		Object.assign(this.campaign, patch);
		if ("statusDetail" in patch) {
			this.statusDetail = patch.statusDetail as string | null;
		}
	}
	async claimNextPendingRecipient() {
		const next = this.recipients.find((r) => r.status === "pendente");
		if (!next) return null;
		next.status = "enviando";
		next.attempts += 1;
		return next;
	}
	async resetStaleSending() {
		return 0;
	}
	async countPendingRecipients() {
		return this.recipients.filter((r) => r.status === "pendente").length;
	}
	async cancelPendingRecipients() {
		let total = 0;
		for (const recipient of this.recipients) {
			if (recipient.status === "pendente" || recipient.status === "enviando") {
				recipient.status = "cancelado";
				total += 1;
			}
		}
		return total;
	}
	async updateRecipient(id: string, patch: Record<string, unknown>) {
		const recipient = this.recipients.find((r) => r.id === id);
		if (recipient) Object.assign(recipient, patch);
	}
	async isOptedOut(input: { destination: string }) {
		return this.optOuts.has(input.destination);
	}
	async countSentSince() {
		return this.sentToday;
	}
}

function makeSenders(overrides: Partial<CampaignSenders> = {}) {
	const sent: { channel: string; destination: string; text: string }[] = [];
	const senders: CampaignSenders = {
		async sendWhatsApp({ recipient, text }) {
			sent.push({
				channel: "whatsapp",
				destination: recipient.destination,
				text,
			});
			return { providerMessageId: `wamid-${recipient.id}` };
		},
		async sendEmail({ recipient, subject, body }) {
			sent.push({
				channel: "email",
				destination: recipient.destination,
				text: `${subject}\n${body}`,
			});
			return { providerMessageId: null };
		},
		...overrides,
	};
	return { senders, sent };
}

function dispatchDeps(
	store: FakeStore,
	senders: CampaignSenders,
	now = new Date("2026-12-11T10:00:00"),
	random = () => 0.5,
) {
	const enqueued: { campaignId: string; runAt: Date }[] = [];
	return {
		enqueued,
		deps: {
			store,
			senders,
			enqueueNext: async (input: { campaignId: string; runAt: Date }) => {
				enqueued.push(input);
			},
			now: () => now,
			random,
		},
	};
}

// ── Proteções puras ──────────────────────────────────────────────────

describe("proteções de campanha", () => {
	test("intervalo aleatório fica dentro de [mín, máx]", () => {
		expect(randomIntervalMs(30, 90, () => 0)).toBe(30_000);
		expect(randomIntervalMs(30, 90, () => 0.5)).toBe(60_000);
		expect(randomIntervalMs(30, 90, () => 0.999999)).toBeLessThanOrEqual(
			90_000,
		);
		for (let i = 0; i < 200; i += 1) {
			const value = randomIntervalMs(30, 90);
			expect(value).toBeGreaterThanOrEqual(30_000);
			expect(value).toBeLessThanOrEqual(90_000);
		}
	});

	test("teto diário cresce por dia de campanha", () => {
		expect(dailyLimitForDay(50, 10, 0)).toBe(50);
		expect(dailyLimitForDay(50, 10, 1)).toBe(60);
		expect(dailyLimitForDay(50, 10, 9)).toBe(140);
		expect(
			campaignDayIndex(
				new Date("2026-12-11T23:00:00-03:00"),
				new Date("2026-12-13T01:00:00-03:00"),
			),
		).toBe(2);
	});

	test("dia do teto é o de Fortaleza, não o do servidor (UTC)", () => {
		// 2026-12-12T01:30Z = 22:30 de 11/12 em Fortaleza.
		const agora = new Date("2026-12-12T01:30:00Z");
		expect(startOfDay(agora).toISOString()).toBe("2026-12-11T03:00:00.000Z");
		expect(nextDayStart(agora).toISOString()).toBe("2026-12-12T03:00:05.000Z");
		expect(campaignDayIndex(new Date("2026-12-11T12:00:00-03:00"), agora)).toBe(
			0,
		);
	});

	test("ritmo agressivo demais é recusado", () => {
		expect(
			validateCampaignPacing({
				channel: "whatsapp",
				intervalMinSeconds: 2,
				intervalMaxSeconds: 5,
				dailyLimit: 50,
				dailyLimitGrowth: 10,
			}),
		).toContain("pelo menos 10 segundos");
		expect(
			validateCampaignPacing({
				channel: "whatsapp",
				intervalMinSeconds: 30,
				intervalMaxSeconds: 90,
				dailyLimit: 5000,
				dailyLimitGrowth: 10,
			}),
		).toContain("Teto diário");
		expect(
			validateCampaignPacing({
				channel: "email",
				intervalMinSeconds: 5,
				intervalMaxSeconds: 20,
				dailyLimit: 200,
				dailyLimitGrowth: 50,
			}),
		).toBeNull();
	});

	test("palavra-chave de opt-out só casa a mensagem inteira", () => {
		expect(campaignOptOutOrIn("PARAR")).toBe("opt_out");
		expect(campaignOptOutOrIn(" parar. ")).toBe("opt_out");
		expect(campaignOptOutOrIn("não quero receber")).toBe("opt_out");
		expect(campaignOptOutOrIn("pode parar de mandar?")).toBeNull();
		expect(campaignOptOutOrIn("quero parar no seu escritório")).toBeNull();
		expect(campaignOptOutOrIn("VOLTAR")).toBe("opt_in");
	});

	test("template e instrução PARAR no WhatsApp", () => {
		expect(
			renderCampaignTemplate("Olá {{primeiro_nome}} ({{email}})", {
				primeiro_nome: "Maria",
			}),
		).toBe("Olá Maria ()");
		expect(appendWhatsAppOptOutHint("Oferta!")).toContain("Responda PARAR");
		expect(appendWhatsAppOptOutHint("Responda PARAR para sair")).toBe(
			"Responda PARAR para sair",
		);
	});

	test("token de descadastro assinado valida e adulterado não", () => {
		const token = createUnsubscribeToken(
			{ tenantId: "t1", email: "Maria@Exemplo.com", campaignId: "c1" },
			"segredo-de-teste",
		);
		expect(verifyUnsubscribeToken(token, "segredo-de-teste")).toEqual({
			tenantId: "t1",
			email: "maria@exemplo.com",
			campaignId: "c1",
		});
		expect(verifyUnsubscribeToken(token, "outro-segredo")).toBeNull();
		expect(verifyUnsubscribeToken(`${token}x`, "segredo-de-teste")).toBeNull();
		expect(verifyUnsubscribeToken("lixo", "segredo-de-teste")).toBeNull();
		const headers = listUnsubscribeHeaders("https://exemplo.com/descadastrar");
		expect(headers["List-Unsubscribe"]).toBe(
			"<https://exemplo.com/descadastrar>",
		);
		expect(headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
	});
});

// ── E-mail: provedor separado x transacional ─────────────────────────

describe("e-mail de campanha", () => {
	const provider: CampaignEmailSettingRow = {
		providerName: "SES",
		host: "email-smtp.exemplo.com",
		port: 587,
		secure: false,
		user: "envios",
		password: "senha",
		fromAddress: "noticias@envios.exemplo.com",
		fromName: "Loja",
	};

	test("provedor de campanhas tem prioridade; transacional só com autorização", () => {
		expect(resolveCampaignEmailConfig(provider, false).kind).toBe(
			"provedor_campanhas",
		);
		expect(resolveCampaignEmailConfig(null, false).kind).toBe("erro");
		expect(resolveCampaignEmailConfig(null, true).kind).toBe(
			"smtp_transacional",
		);
		expect(
			resolveCampaignEmailConfig({ ...provider, host: null }, false).kind,
		).toBe("erro");
	});

	test("envio pelo provedor leva List-Unsubscribe e rodapé (SMTP mockado)", async () => {
		const sent: unknown[] = [];
		const campaign = makeCampaign({ channel: "email", subject: "Oferta" });
		const recipient = makeRecipient("1", {
			channel: "email",
			destination: "maria@exemplo.com",
		});
		await sendCampaignEmail(
			{ campaign, recipient, subject: "Oferta", body: "Corpo" },
			{
				getSetting: async () => provider,
				sendWithProvider: async (config, message) => {
					sent.push({ config, message });
				},
				sendTransactional: async () => {
					throw new Error("não deveria usar o transacional");
				},
				baseUrl: "https://crm.exemplo.com",
				unsubscribeSecret: "segredo",
			},
		);
		const { message } = sent[0] as {
			message: ReturnType<typeof buildCampaignEmail>;
		};
		expect(message.headers["List-Unsubscribe"]).toContain(
			"/api/campanhas/descadastrar?token=",
		);
		expect(message.headers["List-Unsubscribe-Post"]).toBe(
			"List-Unsubscribe=One-Click",
		);
		expect(message.text).toContain("descadastre-se");
		expect(message.html).toContain("Descadastrar-se");
		expect(message.fromName).toBe("Loja");
	});

	test("sem provedor e sem autorização, envio falha com aviso claro", async () => {
		const campaign = makeCampaign({ channel: "email" });
		const recipient = makeRecipient("1", {
			channel: "email",
			destination: "maria@exemplo.com",
		});
		await expect(
			sendCampaignEmail(
				{ campaign, recipient, subject: "Oi", body: "Corpo" },
				{
					getSetting: async () => null,
					sendWithProvider: async () => undefined,
					sendTransactional: async () => null,
					baseUrl: "https://crm.exemplo.com",
					unsubscribeSecret: "segredo",
				},
			),
		).rejects.toThrow("subdomínio separado");
	});
});

// ── Motor de disparo ─────────────────────────────────────────────────

describe("motor de disparo", () => {
	test("envia um por job e agenda o próximo com intervalo aleatório", async () => {
		const store = new FakeStore(makeCampaign(), [
			makeRecipient("1"),
			makeRecipient("2"),
		]);
		const { senders, sent } = makeSenders();
		const { deps, enqueued } = dispatchDeps(store, senders);
		const outcome = await processCampaignDispatch("camp-1", deps);
		expect(outcome.action).toBe("enviado");
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toBe("Olá Maria!");
		expect(store.recipients[0]?.status).toBe("enviado");
		expect(store.recipients[1]?.status).toBe("pendente");
		// random=0.5 entre 30s e 90s => +60s
		expect(enqueued).toHaveLength(1);
		expect(enqueued[0]?.runAt.getTime()).toBe(
			new Date("2026-12-11T10:01:00").getTime(),
		);
	});

	test("último destinatário conclui a campanha sem agendar outro job", async () => {
		const store = new FakeStore(makeCampaign(), [makeRecipient("1")]);
		const { senders } = makeSenders();
		const { deps, enqueued } = dispatchDeps(store, senders);
		const outcome = await processCampaignDispatch("camp-1", deps);
		expect(outcome.action).toBe("enviado");
		expect(store.campaign.status).toBe("concluida");
		expect(enqueued).toHaveLength(0);
	});

	test("agendada no futuro não envia e reagenda para o horário", async () => {
		const store = new FakeStore(
			makeCampaign({
				status: "agendada",
				scheduledAt: new Date("2026-12-12T09:00:00"),
				startedAt: null,
			}),
			[makeRecipient("1")],
		);
		const { senders, sent } = makeSenders();
		const { deps, enqueued } = dispatchDeps(store, senders);
		const outcome = await processCampaignDispatch("camp-1", deps);
		expect(outcome.action).toBe("aguardando_agendamento");
		expect(sent).toHaveLength(0);
		expect(enqueued[0]?.runAt).toEqual(new Date("2026-12-12T09:00:00"));
	});

	test("pausada/cancelada não envia", async () => {
		for (const status of ["pausada", "cancelada"] as const) {
			const store = new FakeStore(makeCampaign({ status }), [
				makeRecipient("1"),
			]);
			const { senders, sent } = makeSenders();
			const { deps, enqueued } = dispatchDeps(store, senders);
			const outcome = await processCampaignDispatch("camp-1", deps);
			expect(outcome.action).toBe(status);
			expect(sent).toHaveLength(0);
			expect(enqueued).toHaveLength(0);
		}
	});

	test("opt-out na hora do envio pula o destinatário e continua", async () => {
		const store = new FakeStore(makeCampaign(), [
			makeRecipient("1"),
			makeRecipient("2"),
		]);
		store.optOuts.add(store.recipients[0]?.destination as string);
		const { senders, sent } = makeSenders();
		const { deps } = dispatchDeps(store, senders);
		const outcome = await processCampaignDispatch("camp-1", deps);
		expect(outcome.action).toBe("opt_out");
		expect(sent).toHaveLength(0);
		expect(store.recipients[0]?.status).toBe("opt_out");
		const second = await processCampaignDispatch("camp-1", deps);
		expect(second.action).toBe("enviado");
		expect(sent).toHaveLength(1);
	});

	test("teto diário atingido agenda para o dia seguinte sem enviar", async () => {
		const store = new FakeStore(makeCampaign({ dailyLimit: 50 }), [
			makeRecipient("1"),
		]);
		store.sentToday = 50;
		const { senders, sent } = makeSenders();
		const { deps, enqueued } = dispatchDeps(store, senders);
		const outcome = await processCampaignDispatch("camp-1", deps);
		expect(outcome.action).toBe("teto_diario");
		if (outcome.action === "teto_diario") {
			expect(outcome.limit).toBe(50);
			expect(outcome.nextRunAt.getDate()).toBe(12);
		}
		expect(sent).toHaveLength(0);
		expect(store.statusDetail).toContain("Teto diário atingido (50/50)");
		expect(enqueued).toHaveLength(1);
	});

	test("teto cresce no dia seguinte e libera mais envios", async () => {
		// Começou dia 11 com teto 50 (+10/dia): dia 12 o teto é 60.
		const store = new FakeStore(makeCampaign({ dailyLimit: 50 }), [
			makeRecipient("1"),
		]);
		store.sentToday = 55;
		const { senders, sent } = makeSenders();
		const { deps } = dispatchDeps(
			store,
			senders,
			new Date("2026-12-12T10:00:00"),
		);
		const outcome = await processCampaignDispatch("camp-1", deps);
		expect(outcome.action).toBe("enviado");
		expect(sent).toHaveLength(1);
	});

	test("erro de envio marca o destinatário e segue para o próximo", async () => {
		const store = new FakeStore(makeCampaign(), [
			makeRecipient("1"),
			makeRecipient("2"),
		]);
		const { senders } = makeSenders({
			async sendWhatsApp() {
				throw new Error("Dispositivo desconectado");
			},
		});
		const { deps, enqueued } = dispatchDeps(store, senders);
		const outcome = await processCampaignDispatch("camp-1", deps);
		expect(outcome.action).toBe("erro");
		expect(store.recipients[0]?.status).toBe("erro");
		expect(enqueued).toHaveLength(1);
	});

	test("pausar, retomar e cancelar", async () => {
		const store = new FakeStore(makeCampaign(), [
			makeRecipient("1"),
			makeRecipient("2"),
		]);
		expect((await pauseCampaign(store, "camp-1")).ok).toBe(true);
		expect(store.campaign.status).toBe("pausada");
		const enqueued: Date[] = [];
		const resumed = await resumeCampaign(
			store,
			"camp-1",
			async ({ runAt }) => {
				enqueued.push(runAt);
			},
			new Date("2026-12-11T11:00:00"),
		);
		expect(resumed.ok).toBe(true);
		expect(store.campaign.status).toBe("enviando");
		expect(enqueued).toHaveLength(1);
		const cancelled = await cancelCampaign(store, "camp-1");
		expect(cancelled.ok).toBe(true);
		expect(cancelled.cancelledRecipients).toBe(2);
		expect(store.campaign.status).toBe("cancelada");
		expect(store.recipients.every((r) => r.status === "cancelado")).toBe(true);
		expect((await pauseCampaign(store, "camp-1")).ok).toBe(false);
	});
});
