import { randomIntervalMs } from "../campaigns/protections";
import type { MensagemGrupo } from "./mensagem-grupo";
import { renderizarMensagemGrupo } from "./mensagem-grupo";
import { type FrequenciaAgendamento, proximaExecucao } from "./recorrencia";

/**
 * Motor de execução do agendamento de mensagem para grupos.
 *
 * Um job da fila (`group_schedule.dispatch`) roda UMA execução: reserva
 * o agendamento de forma atômica já gravando a próxima execução (para
 * dois jobs nunca executarem o mesmo horário e para execuções perdidas
 * com o servidor fora do ar não se acumularem — só a mais recente roda),
 * resolve os grupos do alvo na hora, envia grupo a grupo com intervalo
 * aleatório entre eles e registra sucesso/erro/ignorado por grupo.
 *
 * Dependências injetáveis (store, remetente, relógio, espera) para teste
 * sem WhatsApp real.
 */

export type StatusAgendamento = "ativa" | "pausada" | "cancelada" | "concluida";

export type AlvoGrupos = {
	tipo: "todos" | "grupos" | "tags" | "misto";
	groupIds?: string[];
	tagIds?: string[];
};

export type AgendamentoGrupoRecord = {
	id: string;
	tenantId: string;
	createdByUserId: string;
	deviceId: string;
	name: string;
	status: StatusAgendamento;
	messageType: MensagemGrupo["messageType"];
	body: string;
	mediaUrl: string | null;
	audience: AlvoGrupos;
	frequency: FrequenciaAgendamento;
	timeOfDay: string | null;
	weekDays: number[] | null;
	monthDay: number | null;
	timezone: string;
	scheduledAt: Date | null;
	endsAt: Date | null;
	nextRunAt: Date | null;
	intervalMinSeconds: number;
	intervalMaxSeconds: number;
};

export type GrupoAlvo = {
	id: string;
	jid: string;
	subject: string;
	isMember: boolean;
};

export interface AgendamentoGrupoStore {
	getSchedule(scheduleId: string): Promise<AgendamentoGrupoRecord | null>;
	/**
	 * Reserva atomicamente a execução marcada para `expectedNextRunAt`:
	 * só succeeds se o agendamento continua ativo e com esse próximo
	 * horário; já grava `nextRunAt` seguinte (ou conclui, se null).
	 */
	claimRun(input: {
		scheduleId: string;
		expectedNextRunAt: Date;
		nextRunAt: Date | null;
		now: Date;
	}): Promise<boolean>;
	updateSchedule(
		scheduleId: string,
		patch: Partial<{
			status: StatusAgendamento;
			nextRunAt: Date | null;
			lastRunAt: Date;
		}>,
	): Promise<void>;
	/** Grupos do alvo resolvidos na hora da execução (deduplicados). */
	resolveGroups(schedule: AgendamentoGrupoRecord): Promise<GrupoAlvo[]>;
	createRun(input: {
		scheduleId: string;
		scheduledFor: Date;
		now: Date;
	}): Promise<string>;
	recordTarget(input: {
		runId: string;
		groupId: string | null;
		jid: string;
		groupName: string | null;
		status: "enviado" | "erro" | "ignorado";
		error: string | null;
		providerMessageId: string | null;
		sentAt: Date | null;
	}): Promise<void>;
	finishRun(input: {
		runId: string;
		status: "concluida" | "parcial" | "erro";
		totalGroups: number;
		sentCount: number;
		errorCount: number;
		skippedCount: number;
		error: string | null;
		now: Date;
	}): Promise<void>;
}

export type RemetenteGrupo = (input: {
	schedule: AgendamentoGrupoRecord;
	group: GrupoAlvo;
	mensagem: MensagemGrupo;
}) => Promise<{ providerMessageId?: string | null }>;

export type ResultadoExecucaoAgendamento =
	| {
			action: "executada";
			runId: string;
			enviados: number;
			erros: number;
			ignorados: number;
			nextRunAt: Date | null;
	  }
	| { action: "aguardando"; nextRunAt: Date }
	| { action: "ja_processada" }
	| { action: "pausada" | "cancelada" | "concluida" | "nao_encontrada" };

export type DepsExecucaoAgendamento = {
	store: AgendamentoGrupoStore;
	sendToGroup: RemetenteGrupo;
	/** Agenda o job da próxima execução (quando houver). */
	enqueueNext: (input: { scheduleId: string; runAt: Date }) => Promise<void>;
	now?: () => Date;
	random?: () => number;
	/** Espera entre grupos (injetável; padrão setTimeout). */
	sleep?: (ms: number) => Promise<void>;
};

function regraDoAgendamento(schedule: AgendamentoGrupoRecord) {
	return {
		frequency: schedule.frequency,
		timeOfDay: schedule.timeOfDay,
		weekDays: schedule.weekDays,
		monthDay: schedule.monthDay,
		timezone: schedule.timezone,
		scheduledAt: schedule.scheduledAt,
		endsAt: schedule.endsAt,
	};
}

export async function executarAgendamentoGrupo(
	scheduleId: string,
	deps: DepsExecucaoAgendamento,
): Promise<ResultadoExecucaoAgendamento> {
	const now = deps.now?.() ?? new Date();
	const random = deps.random ?? Math.random;
	const sleep =
		deps.sleep ??
		((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	const { store } = deps;

	const schedule = await store.getSchedule(scheduleId);
	if (!schedule) return { action: "nao_encontrada" };
	if (schedule.status === "pausada") return { action: "pausada" };
	if (schedule.status === "cancelada") return { action: "cancelada" };
	if (schedule.status === "concluida") return { action: "concluida" };
	if (!schedule.nextRunAt) return { action: "concluida" };
	if (schedule.nextRunAt.getTime() > now.getTime()) {
		await deps.enqueueNext({ scheduleId, runAt: schedule.nextRunAt });
		return { action: "aguardando", nextRunAt: schedule.nextRunAt };
	}

	const scheduledFor = schedule.nextRunAt;
	// Próxima depois do instante atual (não depois do horário perdido):
	// se o servidor ficou fora, roda uma vez agora e segue a grade.
	const nextRunAt = proximaExecucao(regraDoAgendamento(schedule), now);
	const claimed = await store.claimRun({
		scheduleId,
		expectedNextRunAt: scheduledFor,
		nextRunAt,
		now,
	});
	if (!claimed) return { action: "ja_processada" };
	if (nextRunAt) {
		await deps.enqueueNext({ scheduleId, runAt: nextRunAt });
	}

	const runId = await store.createRun({ scheduleId, scheduledFor, now });
	const groups = await store.resolveGroups(schedule);
	let enviados = 0;
	let erros = 0;
	let ignorados = 0;
	let primeiroEnvio = true;

	for (const group of groups) {
		if (!group.isMember) {
			ignorados += 1;
			await store.recordTarget({
				runId,
				groupId: group.id,
				jid: group.jid,
				groupName: group.subject,
				status: "ignorado",
				error: "O número não é mais membro deste grupo",
				providerMessageId: null,
				sentAt: null,
			});
			continue;
		}
		if (!primeiroEnvio) {
			await sleep(
				randomIntervalMs(
					schedule.intervalMinSeconds,
					schedule.intervalMaxSeconds,
					random,
				),
			);
		}
		primeiroEnvio = false;
		try {
			const result = await deps.sendToGroup({
				schedule,
				group,
				mensagem: renderizarMensagemGrupo(
					{
						messageType: schedule.messageType,
						body: schedule.body,
						mediaUrl: schedule.mediaUrl,
					},
					group.subject,
				),
			});
			enviados += 1;
			await store.recordTarget({
				runId,
				groupId: group.id,
				jid: group.jid,
				groupName: group.subject,
				status: "enviado",
				error: null,
				providerMessageId: result.providerMessageId ?? null,
				sentAt: deps.now?.() ?? new Date(),
			});
		} catch (error) {
			erros += 1;
			await store.recordTarget({
				runId,
				groupId: group.id,
				jid: group.jid,
				groupName: group.subject,
				status: "erro",
				error:
					error instanceof Error
						? error.message
						: "Erro desconhecido no envio para o grupo",
				providerMessageId: null,
				sentAt: null,
			});
		}
	}

	const semGrupos = groups.length === 0;
	await store.finishRun({
		runId,
		status:
			semGrupos || (enviados === 0 && erros > 0)
				? "erro"
				: erros > 0 || ignorados > 0
					? "parcial"
					: "concluida",
		totalGroups: groups.length,
		sentCount: enviados,
		errorCount: erros,
		skippedCount: ignorados,
		error: semGrupos
			? "Nenhum grupo encontrado para o alvo configurado (confira grupos/tags e a sincronização)"
			: null,
		now: deps.now?.() ?? new Date(),
	});
	return {
		action: "executada",
		runId,
		enviados,
		erros,
		ignorados,
		nextRunAt,
	};
}

/** Pausar: o job já agendado confere o status e não executa. */
export async function pausarAgendamentoGrupo(
	store: AgendamentoGrupoStore,
	scheduleId: string,
): Promise<{ ok: boolean; error?: string }> {
	const schedule = await store.getSchedule(scheduleId);
	if (!schedule) return { ok: false, error: "Agendamento não encontrado" };
	if (schedule.status !== "ativa") {
		return {
			ok: false,
			error: `Só dá para pausar agendamento ativo (atual: ${schedule.status})`,
		};
	}
	await store.updateSchedule(scheduleId, { status: "pausada" });
	return { ok: true };
}

/** Retomar: recalcula a próxima execução a partir de agora. */
export async function retomarAgendamentoGrupo(
	store: AgendamentoGrupoStore,
	scheduleId: string,
	enqueueNext: DepsExecucaoAgendamento["enqueueNext"],
	now: Date = new Date(),
): Promise<{ ok: boolean; error?: string; nextRunAt?: Date }> {
	const schedule = await store.getSchedule(scheduleId);
	if (!schedule) return { ok: false, error: "Agendamento não encontrado" };
	if (schedule.status !== "pausada") {
		return { ok: false, error: "Só dá para retomar agendamento pausado" };
	}
	const nextRunAt = proximaExecucao(regraDoAgendamento(schedule), now);
	if (!nextRunAt) {
		return {
			ok: false,
			error:
				"Não há próxima execução (horário avulso já passou ou a recorrência terminou). Edite o agendamento com um novo horário.",
		};
	}
	await store.updateSchedule(scheduleId, { status: "ativa", nextRunAt });
	await enqueueNext({ scheduleId, runAt: nextRunAt });
	return { ok: true, nextRunAt };
}

/** Cancelar: não executa mais; histórico de execuções é mantido. */
export async function cancelarAgendamentoGrupo(
	store: AgendamentoGrupoStore,
	scheduleId: string,
): Promise<{ ok: boolean; error?: string }> {
	const schedule = await store.getSchedule(scheduleId);
	if (!schedule) return { ok: false, error: "Agendamento não encontrado" };
	if (schedule.status === "cancelada" || schedule.status === "concluida") {
		return { ok: false, error: `Agendamento já está ${schedule.status}` };
	}
	await store.updateSchedule(scheduleId, {
		status: "cancelada",
		nextRunAt: null,
	});
	return { ok: true };
}
