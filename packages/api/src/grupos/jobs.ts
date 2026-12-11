import type { createDb } from "@whatsapp-flow/db";
import { enqueueJob } from "../engine/job-queue";
import { groupScheduleDispatchJobIdempotencyKey } from "../engine/job-types";
import {
	cancelarAgendamentoGrupo,
	executarAgendamentoGrupo,
	pausarAgendamentoGrupo,
	retomarAgendamentoGrupo,
} from "./servico-agendamento";
import {
	createAgendamentoGrupoStore,
	createRemetenteGrupo,
	listarAgendamentosVencidos,
} from "./store";

type Database = ReturnType<typeof createDb>;

/**
 * Agenda a execução na fila de jobs do Postgres. A chave de idempotência
 * é por agendamento+horário: enfileirar de novo o mesmo horário (ex.:
 * varredura + criação) não duplica a execução.
 */
export async function enqueueGroupScheduleDispatch(
	scheduleId: string,
	runAt: Date,
): Promise<void> {
	await enqueueJob({
		kind: "group_schedule.dispatch",
		payload: { scheduleId, scheduledFor: runAt.toISOString() },
		runAt,
		idempotencyKey: groupScheduleDispatchJobIdempotencyKey(scheduleId, runAt),
		// Sem retry automático da fila: um retry cego poderia duplicar a
		// mensagem nos grupos. Erro por grupo fica registrado na execução.
		maxAttempts: 1,
	});
}

export async function processGroupScheduleDispatchJob(
	db: Database,
	scheduleId: string,
) {
	return executarAgendamentoGrupo(scheduleId, {
		store: createAgendamentoGrupoStore(db),
		sendToGroup: createRemetenteGrupo(db),
		enqueueNext: ({ scheduleId: id, runAt }) =>
			enqueueGroupScheduleDispatch(id, runAt),
	});
}

/**
 * Varredura de segurança (mesmo padrão de instagram.publication): o
 * caminho normal é o job enfileirado para o horário; a varredura cobre
 * servidor reiniciado/ job perdido, enfileirando os vencidos.
 */
export async function sweepDueGroupSchedules(
	db: Database,
	now: Date = new Date(),
): Promise<number> {
	const due = await listarAgendamentosVencidos(db, now);
	for (const item of due) {
		await enqueueGroupScheduleDispatch(item.id, item.nextRunAt);
	}
	return due.length;
}

export async function pauseGroupScheduleById(db: Database, scheduleId: string) {
	return pausarAgendamentoGrupo(createAgendamentoGrupoStore(db), scheduleId);
}

export async function resumeGroupScheduleById(
	db: Database,
	scheduleId: string,
) {
	return retomarAgendamentoGrupo(
		createAgendamentoGrupoStore(db),
		scheduleId,
		({ scheduleId: id, runAt }) => enqueueGroupScheduleDispatch(id, runAt),
	);
}

export async function cancelGroupScheduleById(
	db: Database,
	scheduleId: string,
) {
	return cancelarAgendamentoGrupo(createAgendamentoGrupoStore(db), scheduleId);
}
