import type { createDb } from "@whatsapp-flow/db";
import { chatGroup, groupTag } from "@whatsapp-flow/db/schema/contact";
import { device } from "@whatsapp-flow/db/schema/device";
import {
	groupMessageSchedule,
	groupMessageScheduleRun,
	groupMessageScheduleRunTarget,
} from "@whatsapp-flow/db/schema/group-messaging";
import { sendDeviceMessage } from "@whatsapp-flow/whatsapp";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { AVISO_META_GRUPOS, type MensagemGrupo } from "./mensagem-grupo";
import type {
	AgendamentoGrupoRecord,
	AgendamentoGrupoStore,
	AlvoGrupos,
	GrupoAlvo,
	RemetenteGrupo,
} from "./servico-agendamento";

type Database = ReturnType<typeof createDb>;

export function paraRegistroAgendamento(
	row: typeof groupMessageSchedule.$inferSelect,
): AgendamentoGrupoRecord {
	return {
		id: row.id,
		tenantId: row.tenantId,
		createdByUserId: row.createdByUserId,
		deviceId: row.deviceId,
		name: row.name,
		status: row.status,
		messageType: row.messageType,
		body: row.body,
		mediaUrl: row.mediaUrl,
		audience: row.audience,
		frequency: row.frequency,
		timeOfDay: row.timeOfDay,
		weekDays: row.weekDays,
		monthDay: row.monthDay,
		timezone: row.timezone,
		scheduledAt: row.scheduledAt,
		endsAt: row.endsAt,
		nextRunAt: row.nextRunAt,
		intervalMinSeconds: row.intervalMinSeconds,
		intervalMaxSeconds: row.intervalMaxSeconds,
	};
}

/**
 * Resolve o alvo de grupos de um dispositivo: todos, seleção manual,
 * tags de grupo ou misto (grupos e/ou tags). Deduplicado por grupo,
 * ordenado por nome. Grupos de outro dispositivo nunca entram.
 */
export async function resolverGruposDoAlvo(
	db: Database,
	deviceId: string,
	audience: AlvoGrupos,
): Promise<GrupoAlvo[]> {
	const groupIds = [...new Set(audience.groupIds ?? [])];
	const tagIds = [...new Set(audience.tagIds ?? [])];
	if (
		audience.tipo !== "todos" &&
		groupIds.length === 0 &&
		tagIds.length === 0
	) {
		return [];
	}
	const conditions = [eq(chatGroup.deviceId, deviceId)];
	if (audience.tipo !== "todos") {
		const clauses = [];
		if (groupIds.length > 0) clauses.push(inArray(chatGroup.id, groupIds));
		if (tagIds.length > 0) {
			clauses.push(
				sql`exists (select 1 from group_tag gt where gt.group_id = ${chatGroup.id} and gt.tag_id in ${tagIds})`,
			);
		}
		conditions.push(sql`(${sql.join(clauses, sql` or `)})`);
	}
	const rows = await db
		.select({
			id: chatGroup.id,
			jid: chatGroup.jid,
			subject: chatGroup.subject,
			isMember: chatGroup.isMember,
		})
		.from(chatGroup)
		.where(and(...conditions))
		.orderBy(asc(chatGroup.subject), asc(chatGroup.id))
		.limit(5000);
	const byId = new Map<string, GrupoAlvo>();
	for (const row of rows) byId.set(row.id, row);
	return [...byId.values()];
}

export function createAgendamentoGrupoStore(
	db: Database,
): AgendamentoGrupoStore {
	return {
		async getSchedule(scheduleId) {
			const [row] = await db
				.select()
				.from(groupMessageSchedule)
				.where(eq(groupMessageSchedule.id, scheduleId))
				.limit(1);
			return row ? paraRegistroAgendamento(row) : null;
		},
		async claimRun({ scheduleId, expectedNextRunAt, nextRunAt, now }) {
			const rows = await db
				.update(groupMessageSchedule)
				.set({
					nextRunAt,
					lastRunAt: now,
					status: nextRunAt ? "ativa" : "concluida",
					updatedAt: now,
				})
				.where(
					and(
						eq(groupMessageSchedule.id, scheduleId),
						eq(groupMessageSchedule.status, "ativa"),
						eq(groupMessageSchedule.nextRunAt, expectedNextRunAt),
					),
				)
				.returning({ id: groupMessageSchedule.id });
			return rows.length > 0;
		},
		async updateSchedule(scheduleId, patch) {
			await db
				.update(groupMessageSchedule)
				.set({ ...patch, updatedAt: new Date() })
				.where(eq(groupMessageSchedule.id, scheduleId));
		},
		async resolveGroups(schedule) {
			return resolverGruposDoAlvo(db, schedule.deviceId, schedule.audience);
		},
		async createRun({ scheduleId, scheduledFor, now }) {
			const id = crypto.randomUUID();
			await db.insert(groupMessageScheduleRun).values({
				id,
				scheduleId,
				scheduledFor,
				status: "executando",
				startedAt: now,
			});
			return id;
		},
		async recordTarget(input) {
			await db.insert(groupMessageScheduleRunTarget).values({
				id: crypto.randomUUID(),
				runId: input.runId,
				groupId: input.groupId,
				jid: input.jid,
				groupName: input.groupName,
				status: input.status,
				error: input.error,
				providerMessageId: input.providerMessageId,
				sentAt: input.sentAt,
			});
		},
		async finishRun(input) {
			await db
				.update(groupMessageScheduleRun)
				.set({
					status: input.status,
					totalGroups: input.totalGroups,
					sentCount: input.sentCount,
					errorCount: input.errorCount,
					skippedCount: input.skippedCount,
					error: input.error,
					finishedAt: input.now,
				})
				.where(eq(groupMessageScheduleRun.id, input.runId));
		},
	};
}

/**
 * Envio real para um grupo via Baileys/QR. Device Meta oficial (ou
 * Instagram) recebe erro claro em pt-BR — nunca tenta enviar.
 */
export async function enviarMensagemParaGrupo(
	db: Database,
	input: { deviceId: string; jid: string; mensagem: MensagemGrupo },
): Promise<{ providerMessageId: string | null }> {
	const [deviceRow] = await db
		.select({ provider: device.provider })
		.from(device)
		.where(eq(device.id, input.deviceId))
		.limit(1);
	if (!deviceRow) throw new Error("Dispositivo não encontrado");
	if (deviceRow.provider !== "baileys") {
		throw new Error(AVISO_META_GRUPOS);
	}
	const { mensagem } = input;
	const media = mensagem.mediaUrl ?? "";
	const result =
		mensagem.messageType === "video"
			? await sendDeviceMessage(input.deviceId, input.jid, {
					type: "video",
					url: media,
					caption: mensagem.body,
				})
			: mensagem.messageType === "audio"
				? await sendDeviceMessage(input.deviceId, input.jid, {
						type: "audio",
						url: media,
					})
				: mensagem.messageType === "documento"
					? await sendDeviceMessage(input.deviceId, input.jid, {
							type: "document",
							url: media,
							fileName: "documento",
							caption: mensagem.body,
						})
					: mensagem.messageType === "figurinha"
						? await sendDeviceMessage(input.deviceId, input.jid, {
								type: "sticker",
								url: media,
							})
						: mensagem.messageType === "imagem"
							? await sendDeviceMessage(input.deviceId, input.jid, {
									type: "image",
									url: mensagem.mediaUrl ?? "",
									caption: mensagem.body,
								})
							: mensagem.messageType === "link"
								? await sendDeviceMessage(input.deviceId, input.jid, {
										type: "link-preview",
										text: mensagem.body.includes(mensagem.mediaUrl ?? "")
											? mensagem.body
											: `${mensagem.body}\n${mensagem.mediaUrl ?? ""}`,
										url: mensagem.mediaUrl ?? "",
									})
								: await sendDeviceMessage(input.deviceId, input.jid, {
										type: "text",
										text: mensagem.body,
									});
	return { providerMessageId: result.messageId ?? null };
}

export function createRemetenteGrupo(db: Database): RemetenteGrupo {
	return ({ schedule, group, mensagem }) =>
		enviarMensagemParaGrupo(db, {
			deviceId: schedule.deviceId,
			jid: group.jid,
			mensagem,
		});
}

/** IDs de agendamentos ativos vencidos (varredura de segurança). */
export async function listarAgendamentosVencidos(
	db: Database,
	now: Date = new Date(),
): Promise<{ id: string; nextRunAt: Date }[]> {
	const rows = await db
		.select({
			id: groupMessageSchedule.id,
			nextRunAt: groupMessageSchedule.nextRunAt,
		})
		.from(groupMessageSchedule)
		.where(
			and(
				eq(groupMessageSchedule.status, "ativa"),
				sql`${groupMessageSchedule.nextRunAt} is not null and ${groupMessageSchedule.nextRunAt} <= ${now}`,
			),
		)
		.limit(200);
	return rows.flatMap((row) =>
		row.nextRunAt ? [{ id: row.id, nextRunAt: row.nextRunAt }] : [],
	);
}

// Reexportado para o router validar tags de grupo do dispositivo.
export { groupTag };
