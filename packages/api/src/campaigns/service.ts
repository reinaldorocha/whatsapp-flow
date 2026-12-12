import {
	type CampaignChannel,
	campaignDayIndex,
	dailyLimitForDay,
	nextDayStart,
	randomIntervalMs,
	renderCampaignTemplate,
	startOfDay,
} from "./protections";

/**
 * Motor de disparo das campanhas.
 *
 * Um job da fila (`campaign.dispatch`) envia UMA mensagem e agenda o
 * próximo com intervalo aleatório — é assim que o ritmo é respeitado sem
 * travar um worker dormindo. Teto diário (crescente) é conferido antes de
 * cada envio contando os envios do dia da organização+canal (todas as
 * campanhas somam); ao bater o teto, o próximo job vai para o dia seguinte.
 * Opt-out é reconferido na hora do envio, não só na montagem do público.
 *
 * Dependências injetáveis (store, remetentes, relógio, aleatório) para
 * teste sem WhatsApp/SMTP reais.
 */

export type CampaignStatus =
	| "rascunho"
	| "agendada"
	| "enviando"
	| "pausada"
	| "cancelada"
	| "concluida";
export type CampaignRecipientStatus =
	| "pendente"
	| "enviando"
	| "enviado"
	| "entregue"
	| "erro"
	| "opt_out"
	| "ignorado"
	| "cancelado";

export type CampaignRecord = {
	id: string;
	tenantId: string;
	createdByUserId: string;
	deviceId: string | null;
	channel: CampaignChannel;
	name: string;
	status: CampaignStatus;
	subject: string | null;
	body: string;
	onlyPriorRelationship: boolean;
	intervalMinSeconds: number;
	intervalMaxSeconds: number;
	dailyLimit: number;
	dailyLimitGrowth: number;
	allowTransactionalSmtp: boolean;
	scheduledAt: Date | null;
	startedAt: Date | null;
	/** Tipo de público (ex.: "grupos"); opcional p/ compatibilidade. */
	audienceTipo?: string;
	/** texto | imagem | link (WhatsApp). */
	messageType?:
		| "texto"
		| "imagem"
		| "link"
		| "video"
		| "audio"
		| "documento"
		| "figurinha";
	mediaUrl?: string | null;
};

export type CampaignRecipientRecord = {
	id: string;
	campaignId: string;
	contactId: string | null;
	/** Grupo do WhatsApp (campanha de grupos); destination = JID @g.us. */
	groupId?: string | null;
	channel: CampaignChannel;
	destination: string;
	name: string | null;
	status: CampaignRecipientStatus;
	attempts: number;
};

export interface CampaignStore {
	getCampaign(campaignId: string): Promise<CampaignRecord | null>;
	updateCampaign(
		campaignId: string,
		patch: Partial<{
			status: CampaignStatus;
			statusDetail: string | null;
			startedAt: Date;
			finishedAt: Date;
		}>,
	): Promise<void>;
	/**
	 * Reserva atomicamente o próximo pendente (status pendente -> enviando),
	 * para dois jobs simultâneos nunca enviarem para o mesmo destinatário.
	 */
	claimNextPendingRecipient(
		campaignId: string,
	): Promise<CampaignRecipientRecord | null>;
	/** Devolve para pendente quem travou em "enviando" antes de `before`. */
	resetStaleSending(campaignId: string, before: Date): Promise<number>;
	countPendingRecipients(campaignId: string): Promise<number>;
	/** Marca pendentes como cancelados; retorna quantos. */
	cancelPendingRecipients(campaignId: string): Promise<number>;
	updateRecipient(
		recipientId: string,
		patch: Partial<{
			status: CampaignRecipientStatus;
			error: string | null;
			providerMessageId: string | null;
			attempts: number;
			sentAt: Date;
			deliveredAt: Date;
		}>,
	): Promise<void>;
	isOptedOut(input: {
		tenantId: string;
		channel: CampaignChannel;
		destination: string;
	}): Promise<boolean>;
	/** Envios (enviado/entregue) da organização+canal desde `since`. */
	countSentSince(input: {
		tenantId: string;
		channel: CampaignChannel;
		since: Date;
		/** true = só envios para grupos; false = só contatos (teto separado). */
		somenteGrupos?: boolean;
	}): Promise<number>;
}

export type CampaignSendResult = {
	providerMessageId?: string | null;
	/** Só quando o provedor confirma entrega na hora (raro). */
	delivered?: boolean;
};

export type CampaignSenders = {
	sendWhatsApp(input: {
		campaign: CampaignRecord;
		recipient: CampaignRecipientRecord;
		text: string;
	}): Promise<CampaignSendResult>;
	sendEmail(input: {
		campaign: CampaignRecord;
		recipient: CampaignRecipientRecord;
		subject: string;
		body: string;
	}): Promise<CampaignSendResult>;
};

export type CampaignDispatchOutcome =
	| { action: "enviado"; recipientId: string; nextRunAt: Date | null }
	| {
			action: "erro";
			recipientId: string;
			error: string;
			nextRunAt: Date | null;
	  }
	| { action: "opt_out"; recipientId: string; nextRunAt: Date | null }
	| { action: "teto_diario"; nextRunAt: Date; limit: number; sentToday: number }
	| { action: "aguardando_agendamento"; nextRunAt: Date }
	| { action: "reagendado"; nextRunAt: Date }
	| {
			action:
				| "pausada"
				| "cancelada"
				| "concluida"
				| "rascunho"
				| "nao_encontrada";
	  };

export type CampaignDispatchDeps = {
	store: CampaignStore;
	senders: CampaignSenders;
	/** Agenda o próximo job de disparo desta campanha. */
	enqueueNext: (input: { campaignId: string; runAt: Date }) => Promise<void>;
	now?: () => Date;
	random?: () => number;
};

function recipientVariables(recipient: CampaignRecipientRecord) {
	const nome = recipient.name?.trim() ?? "";
	return {
		nome,
		primeiro_nome: nome.split(/\s+/)[0] ?? "",
		telefone:
			recipient.channel === "whatsapp" && !recipient.groupId
				? recipient.destination
				: "",
		email: recipient.channel === "email" ? recipient.destination : "",
		grupo: recipient.groupId ? nome : "",
		nome_grupo: recipient.groupId ? nome : "",
	};
}

export async function processCampaignDispatch(
	campaignId: string,
	deps: CampaignDispatchDeps,
): Promise<CampaignDispatchOutcome> {
	const now = deps.now?.() ?? new Date();
	const random = deps.random ?? Math.random;
	const { store } = deps;

	const campaign = await store.getCampaign(campaignId);
	if (!campaign) return { action: "nao_encontrada" };
	if (campaign.status === "pausada") return { action: "pausada" };
	if (campaign.status === "cancelada") return { action: "cancelada" };
	if (campaign.status === "concluida") return { action: "concluida" };
	if (campaign.status === "rascunho") return { action: "rascunho" };

	if (
		campaign.status === "agendada" &&
		campaign.scheduledAt &&
		campaign.scheduledAt.getTime() > now.getTime()
	) {
		await deps.enqueueNext({ campaignId, runAt: campaign.scheduledAt });
		return {
			action: "aguardando_agendamento",
			nextRunAt: campaign.scheduledAt,
		};
	}

	// Começou (agendada vencida ou enviando): marca início uma vez só —
	// é dele que o teto crescente conta os dias.
	const startedAt = campaign.startedAt ?? now;
	if (campaign.status !== "enviando" || !campaign.startedAt) {
		await store.updateCampaign(campaignId, {
			status: "enviando",
			statusDetail: null,
			...(campaign.startedAt ? {} : { startedAt }),
		});
	}

	await store.resetStaleSending(
		campaignId,
		new Date(now.getTime() - 15 * 60_000),
	);
	if ((await store.countPendingRecipients(campaignId)) === 0) {
		await store.updateCampaign(campaignId, {
			status: "concluida",
			statusDetail: null,
			finishedAt: now,
		});
		return { action: "concluida" };
	}

	// Teto diário crescente, somando todas as campanhas do canal no dia.
	const limit = dailyLimitForDay(
		campaign.dailyLimit,
		campaign.dailyLimitGrowth,
		campaignDayIndex(startedAt, now),
	);
	const sentToday = await store.countSentSince({
		tenantId: campaign.tenantId,
		channel: campaign.channel,
		since: startOfDay(now),
		// Teto de grupos/dia separado do teto de contatos.
		somenteGrupos: campaign.audienceTipo === "grupos",
	});
	if (sentToday >= limit) {
		const nextRunAt = nextDayStart(now);
		await store.updateCampaign(campaignId, {
			statusDetail: `Teto diário atingido (${sentToday}/${limit}); continua amanhã`,
		});
		await deps.enqueueNext({ campaignId, runAt: nextRunAt });
		return { action: "teto_diario", nextRunAt, limit, sentToday };
	}

	const recipient = await store.claimNextPendingRecipient(campaignId);
	if (!recipient) {
		// Outro job reservou o último pendente; confere de novo em seguida.
		const nextRunAt = new Date(now.getTime() + 5_000);
		await deps.enqueueNext({ campaignId, runAt: nextRunAt });
		return { action: "reagendado", nextRunAt };
	}

	// Opt-out reconferido na hora do envio (pode ter pedido PARAR depois
	// que o público foi montado). Grupo não tem opt-out por PARAR: quem
	// não quer, sai do grupo; o controle é enviar só p/ grupos legítimos.
	if (
		!recipient.groupId &&
		(await store.isOptedOut({
			tenantId: campaign.tenantId,
			channel: campaign.channel,
			destination: recipient.destination,
		}))
	) {
		await store.updateRecipient(recipient.id, {
			status: "opt_out",
			error: "Contato em opt-out (pediu para não receber)",
		});
		const nextRunAt = await scheduleNext(campaign, deps, now, random);
		return { action: "opt_out", recipientId: recipient.id, nextRunAt };
	}

	const variables = recipientVariables(recipient);
	try {
		const result =
			campaign.channel === "whatsapp"
				? await deps.senders.sendWhatsApp({
						campaign,
						recipient,
						text: renderCampaignTemplate(campaign.body, variables),
					})
				: await deps.senders.sendEmail({
						campaign,
						recipient,
						subject: renderCampaignTemplate(
							campaign.subject ?? campaign.name,
							variables,
						),
						body: renderCampaignTemplate(campaign.body, variables),
					});
		await store.updateRecipient(recipient.id, {
			status: result.delivered ? "entregue" : "enviado",
			error: null,
			providerMessageId: result.providerMessageId ?? null,
			sentAt: now,
			...(result.delivered ? { deliveredAt: now } : {}),
		});
		const nextRunAt = await scheduleNext(campaign, deps, now, random);
		return { action: "enviado", recipientId: recipient.id, nextRunAt };
	} catch (error) {
		const message =
			error instanceof Error ? error.message : "Erro desconhecido no envio";
		await store.updateRecipient(recipient.id, {
			status: "erro",
			error: message,
		});
		const nextRunAt = await scheduleNext(campaign, deps, now, random);
		return {
			action: "erro",
			recipientId: recipient.id,
			error: message,
			nextRunAt,
		};
	}
}

/**
 * Agenda o próximo disparo com intervalo aleatório, ou conclui a campanha
 * se não restar pendente. Retorna quando o próximo job roda (ou null).
 */
async function scheduleNext(
	campaign: CampaignRecord,
	deps: CampaignDispatchDeps,
	now: Date,
	random: () => number,
): Promise<Date | null> {
	const pending = await deps.store.countPendingRecipients(campaign.id);
	if (pending === 0) {
		await deps.store.updateCampaign(campaign.id, {
			status: "concluida",
			statusDetail: null,
			finishedAt: now,
		});
		return null;
	}
	// Pausa/cancelamento podem ter acontecido durante o envio: o próximo
	// job confere o status de novo antes de enviar, então agendar é seguro.
	const runAt = new Date(
		now.getTime() +
			randomIntervalMs(
				campaign.intervalMinSeconds,
				campaign.intervalMaxSeconds,
				random,
			),
	);
	await deps.enqueueNext({ campaignId: campaign.id, runAt });
	return runAt;
}

/** Pausar: para de agendar; o job já agendado confere o status e não envia. */
export async function pauseCampaign(
	store: CampaignStore,
	campaignId: string,
): Promise<{ ok: boolean; error?: string }> {
	const campaign = await store.getCampaign(campaignId);
	if (!campaign) return { ok: false, error: "Campanha não encontrada" };
	if (campaign.status !== "enviando" && campaign.status !== "agendada") {
		return {
			ok: false,
			error: `Só dá para pausar campanha enviando ou agendada (atual: ${campaign.status})`,
		};
	}
	await store.updateCampaign(campaignId, {
		status: "pausada",
		statusDetail: "Pausada manualmente",
	});
	return { ok: true };
}

/** Retomar: volta para enviando (ou agendada, se o horário ainda é futuro). */
export async function resumeCampaign(
	store: CampaignStore,
	campaignId: string,
	enqueueNext: CampaignDispatchDeps["enqueueNext"],
	now: Date = new Date(),
): Promise<{ ok: boolean; error?: string }> {
	const campaign = await store.getCampaign(campaignId);
	if (!campaign) return { ok: false, error: "Campanha não encontrada" };
	if (campaign.status !== "pausada") {
		return { ok: false, error: "Só dá para retomar campanha pausada" };
	}
	const stillScheduled =
		!campaign.startedAt &&
		campaign.scheduledAt !== null &&
		campaign.scheduledAt.getTime() > now.getTime();
	await store.updateCampaign(campaignId, {
		status: stillScheduled ? "agendada" : "enviando",
		statusDetail: null,
	});
	await enqueueNext({
		campaignId,
		runAt: stillScheduled && campaign.scheduledAt ? campaign.scheduledAt : now,
	});
	return { ok: true };
}

/** Cancelar: status cancelada e pendentes viram "cancelado" no relatório. */
export async function cancelCampaign(
	store: CampaignStore,
	campaignId: string,
	now: Date = new Date(),
): Promise<{ ok: boolean; error?: string; cancelledRecipients?: number }> {
	const campaign = await store.getCampaign(campaignId);
	if (!campaign) return { ok: false, error: "Campanha não encontrada" };
	if (campaign.status === "concluida" || campaign.status === "cancelada") {
		return { ok: false, error: `Campanha já está ${campaign.status}` };
	}
	const cancelledRecipients = await store.cancelPendingRecipients(campaignId);
	await store.updateCampaign(campaignId, {
		status: "cancelada",
		statusDetail: "Cancelada manualmente",
		finishedAt: now,
	});
	return { ok: true, cancelledRecipients };
}
