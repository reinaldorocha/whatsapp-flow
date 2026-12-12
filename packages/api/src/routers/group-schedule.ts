import { TRPCError } from "@trpc/server";
import { chatGroup, groupTag, tag } from "@whatsapp-flow/db/schema/contact";
import { device } from "@whatsapp-flow/db/schema/device";
import {
	groupMessageSchedule,
	groupMessageScheduleRun,
	groupMessageScheduleRunTarget,
} from "@whatsapp-flow/db/schema/group-messaging";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { writeAuditLog } from "../audit-log";
import {
	requireTenantMembership,
	requireTenantWriteAccess,
} from "../authorization/tenant-access";
import {
	cancelGroupScheduleById,
	enqueueGroupScheduleDispatch,
	pauseGroupScheduleById,
	resumeGroupScheduleById,
} from "../grupos/jobs";
import {
	AVISO_META_GRUPOS,
	AVISOS_RISCO_GRUPOS,
	validarMensagemGrupo,
} from "../grupos/mensagem-grupo";
import {
	descreverRecorrencia,
	FUSO_PADRAO,
	proximaExecucao,
	proximasExecucoes,
	validarRegraRecorrencia,
} from "../grupos/recorrencia";
import { resolverGruposDoAlvo } from "../grupos/store";
import { protectedProcedure, router } from "../index";

/**
 * Agendamento de mensagem para grupos do WhatsApp (frente C): avulso ou
 * recorrente (diário/semanal/mensal), para grupos e/ou tags de grupo,
 * só via Baileys/QR. Posse: membro da organização + dispositivo da
 * organização + grupos/tags do próprio dispositivo.
 */

const audienceSchema = z.object({
	tipo: z.enum(["todos", "grupos", "tags", "misto"]),
	groupIds: z.array(z.string().min(1)).max(1000).optional(),
	tagIds: z.array(z.string().min(1)).max(100).optional(),
});

const scheduleInputSchema = z.object({
	tenantId: z.string().min(1),
	deviceId: z.string().min(1),
	name: z.string().trim().min(1).max(120),
	messageType: z
		.enum([
			"texto",
			"imagem",
			"link",
			"video",
			"audio",
			"documento",
			"figurinha",
		])
		.default("texto"),
	body: z.string().trim().min(1).max(4000),
	mediaUrl: z.string().trim().max(2000).nullable().optional(),
	audience: audienceSchema,
	frequency: z.enum(["avulso", "diario", "semanal", "mensal"]),
	timeOfDay: z
		.string()
		.regex(/^([01]\d|2[0-3]):[0-5]\d$/)
		.nullable()
		.optional(),
	weekDays: z
		.array(z.number().int().min(0).max(6))
		.max(7)
		.nullable()
		.optional(),
	monthDay: z.number().int().min(1).max(31).nullable().optional(),
	timezone: z.string().trim().min(1).max(80).default(FUSO_PADRAO),
	scheduledAt: z.coerce.date().nullable().optional(),
	endsAt: z.coerce.date().nullable().optional(),
	intervalMinSeconds: z.number().int().min(5).max(3600).default(10),
	intervalMaxSeconds: z.number().int().min(5).max(3600).default(30),
});

type ScheduleInput = z.infer<typeof scheduleInputSchema>;
type Db = Parameters<typeof requireTenantMembership>[0];

async function validarEntrada(db: Db, userId: string, input: ScheduleInput) {
	await requireTenantWriteAccess(db, input.tenantId, userId);
	const [deviceRow] = await db
		.select({
			id: device.id,
			provider: device.provider,
			status: device.status,
			name: device.name,
		})
		.from(device)
		.where(
			and(eq(device.id, input.deviceId), eq(device.tenantId, input.tenantId)),
		)
		.limit(1);
	if (!deviceRow) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Dispositivo não encontrado nesta organização",
		});
	}
	if (deviceRow.provider !== "baileys") {
		throw new TRPCError({ code: "BAD_REQUEST", message: AVISO_META_GRUPOS });
	}
	const erroMensagem = validarMensagemGrupo({
		messageType: input.messageType,
		body: input.body,
		mediaUrl: input.mediaUrl ?? null,
	});
	if (erroMensagem) {
		throw new TRPCError({ code: "BAD_REQUEST", message: erroMensagem });
	}
	if (input.intervalMaxSeconds < input.intervalMinSeconds) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"Intervalo máximo entre grupos deve ser maior ou igual ao mínimo",
		});
	}
	const erroRegra = validarRegraRecorrencia({
		frequency: input.frequency,
		timeOfDay: input.timeOfDay ?? null,
		weekDays: input.weekDays ?? null,
		monthDay: input.monthDay ?? null,
		timezone: input.timezone,
		scheduledAt: input.scheduledAt ?? null,
		endsAt: input.endsAt ?? null,
	});
	if (erroRegra) {
		throw new TRPCError({ code: "BAD_REQUEST", message: erroRegra });
	}
	// Posse do alvo: grupos e tags precisam ser do próprio dispositivo.
	const groupIds = [...new Set(input.audience.groupIds ?? [])];
	const tagIds = [...new Set(input.audience.tagIds ?? [])];
	if (
		input.audience.tipo !== "todos" &&
		groupIds.length === 0 &&
		tagIds.length === 0
	) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"Selecione pelo menos um grupo ou uma tag de grupo (ou todos os grupos)",
		});
	}
	if (groupIds.length > 0) {
		const owned = await db
			.select({ id: chatGroup.id })
			.from(chatGroup)
			.where(
				and(
					eq(chatGroup.deviceId, input.deviceId),
					inArray(chatGroup.id, groupIds),
				),
			);
		if (owned.length !== groupIds.length) {
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Algum grupo selecionado não pertence a este dispositivo",
			});
		}
	}
	if (tagIds.length > 0) {
		const owned = await db
			.selectDistinct({ tagId: groupTag.tagId })
			.from(groupTag)
			.innerJoin(chatGroup, eq(groupTag.groupId, chatGroup.id))
			.where(
				and(
					eq(chatGroup.deviceId, input.deviceId),
					inArray(groupTag.tagId, tagIds),
				),
			);
		if (owned.length !== tagIds.length) {
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Alguma tag selecionada não está em grupos deste dispositivo",
			});
		}
	}
	return { deviceRow };
}

function valoresDoInput(input: ScheduleInput) {
	const nextRunAt = proximaExecucao(
		{
			frequency: input.frequency,
			timeOfDay: input.timeOfDay ?? null,
			weekDays: input.weekDays ?? null,
			monthDay: input.monthDay ?? null,
			timezone: input.timezone,
			scheduledAt: input.scheduledAt ?? null,
			endsAt: input.endsAt ?? null,
		},
		new Date(),
	);
	if (!nextRunAt) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"Não há próxima execução para essa regra (confira horário e data de fim)",
		});
	}
	return {
		deviceId: input.deviceId,
		name: input.name,
		messageType: input.messageType,
		body: input.body,
		mediaUrl: input.messageType === "texto" ? null : (input.mediaUrl ?? null),
		audience: {
			tipo: input.audience.tipo,
			groupIds: [...new Set(input.audience.groupIds ?? [])],
			tagIds: [...new Set(input.audience.tagIds ?? [])],
		},
		frequency: input.frequency,
		timeOfDay: input.frequency === "avulso" ? null : (input.timeOfDay ?? null),
		weekDays:
			input.frequency === "semanal"
				? [...new Set(input.weekDays ?? [])].sort((a, b) => a - b)
				: null,
		monthDay: input.frequency === "mensal" ? (input.monthDay ?? null) : null,
		timezone: input.timezone,
		scheduledAt:
			input.frequency === "avulso" ? (input.scheduledAt ?? null) : null,
		endsAt: input.frequency === "avulso" ? null : (input.endsAt ?? null),
		nextRunAt,
		intervalMinSeconds: input.intervalMinSeconds,
		intervalMaxSeconds: input.intervalMaxSeconds,
	};
}

async function requireSchedule(
	db: Db,
	tenantId: string,
	userId: string,
	scheduleId: string,
	/** Escrita (editar/pausar/retomar/cancelar) exige papel de operador+. */
	write = false,
) {
	if (write) await requireTenantWriteAccess(db, tenantId, userId);
	else await requireTenantMembership(db, tenantId, userId);
	const [row] = await db
		.select()
		.from(groupMessageSchedule)
		.where(
			and(
				eq(groupMessageSchedule.id, scheduleId),
				eq(groupMessageSchedule.tenantId, tenantId),
			),
		)
		.limit(1);
	if (!row) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Agendamento não encontrado",
		});
	}
	return row;
}

export const groupScheduleRouter = router({
	/** Dispositivos, grupos e tags de grupo para montar o agendamento. */
	options: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const devices = await ctx.db
				.select({
					id: device.id,
					name: device.name,
					provider: device.provider,
					status: device.status,
					phoneNumber: device.phoneNumber,
				})
				.from(device)
				.where(
					and(
						eq(device.tenantId, input.tenantId),
						ne(device.provider, "instagram"),
					),
				)
				.orderBy(asc(device.name));
			const groups = await ctx.db
				.select({
					id: chatGroup.id,
					deviceId: chatGroup.deviceId,
					jid: chatGroup.jid,
					subject: chatGroup.subject,
					participantCount: chatGroup.participantCount,
					isMember: chatGroup.isMember,
				})
				.from(chatGroup)
				.innerJoin(device, eq(chatGroup.deviceId, device.id))
				.where(eq(device.tenantId, input.tenantId))
				.orderBy(asc(chatGroup.subject))
				.limit(1000);
			const tagRows =
				groups.length === 0
					? []
					: await ctx.db
							.select({
								groupId: groupTag.groupId,
								id: tag.id,
								name: tag.name,
							})
							.from(groupTag)
							.innerJoin(tag, eq(groupTag.tagId, tag.id))
							.where(
								inArray(
									groupTag.groupId,
									groups.map((row) => row.id),
								),
							)
							.orderBy(asc(tag.name));
			const tagsByGroup = new Map<string, { id: string; name: string }[]>();
			const groupTags = new Map<string, { id: string; name: string }>();
			for (const row of tagRows) {
				const list = tagsByGroup.get(row.groupId) ?? [];
				list.push({ id: row.id, name: row.name });
				tagsByGroup.set(row.groupId, list);
				groupTags.set(row.id, { id: row.id, name: row.name });
			}
			return {
				devices,
				groups: groups.map((row) => ({
					...row,
					tags: tagsByGroup.get(row.id) ?? [],
				})),
				groupTags: [...groupTags.values()].sort((a, b) =>
					a.name.localeCompare(b.name, "pt-BR"),
				),
				fusoPadrao: FUSO_PADRAO,
				avisos: [...AVISOS_RISCO_GRUPOS],
				avisoMeta: AVISO_META_GRUPOS,
			};
		}),

	/** Prévia das próximas execuções de uma regra (sem salvar). */
	previewNext: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				frequency: z.enum(["avulso", "diario", "semanal", "mensal"]),
				timeOfDay: z.string().nullable().optional(),
				weekDays: z.array(z.number().int()).nullable().optional(),
				monthDay: z.number().int().nullable().optional(),
				timezone: z.string().default(FUSO_PADRAO),
				scheduledAt: z.coerce.date().nullable().optional(),
				endsAt: z.coerce.date().nullable().optional(),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const regra = {
				frequency: input.frequency,
				timeOfDay: input.timeOfDay ?? null,
				weekDays: input.weekDays ?? null,
				monthDay: input.monthDay ?? null,
				timezone: input.timezone,
				scheduledAt: input.scheduledAt ?? null,
				endsAt: input.endsAt ?? null,
			};
			const erro = validarRegraRecorrencia(regra);
			return {
				erro,
				descricao: descreverRecorrencia(regra),
				proximas: erro ? [] : proximasExecucoes(regra, new Date(), 3),
			};
		}),

	list: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const rows = await ctx.db
				.select()
				.from(groupMessageSchedule)
				.where(eq(groupMessageSchedule.tenantId, input.tenantId))
				.orderBy(desc(groupMessageSchedule.createdAt))
				.limit(200);
			if (rows.length === 0) return [];
			const runs = await ctx.db
				.select()
				.from(groupMessageScheduleRun)
				.where(
					inArray(
						groupMessageScheduleRun.scheduleId,
						rows.map((row) => row.id),
					),
				)
				.orderBy(desc(groupMessageScheduleRun.createdAt))
				.limit(1000);
			const lastRunBySchedule = new Map<string, (typeof runs)[number]>();
			for (const run of runs) {
				if (!lastRunBySchedule.has(run.scheduleId)) {
					lastRunBySchedule.set(run.scheduleId, run);
				}
			}
			const devices = await ctx.db
				.select({ id: device.id, name: device.name, provider: device.provider })
				.from(device)
				.where(eq(device.tenantId, input.tenantId));
			const deviceById = new Map(devices.map((row) => [row.id, row]));
			return Promise.all(
				rows.map(async (row) => {
					const groups = await resolverGruposDoAlvo(
						ctx.db,
						row.deviceId,
						row.audience,
					);
					return {
						...row,
						descricao: descreverRecorrencia(row),
						deviceName: deviceById.get(row.deviceId)?.name ?? null,
						totalGruposAlvo: groups.length,
						gruposAlvo: groups.map((group) => group.subject),
						ultimaExecucao: lastRunBySchedule.get(row.id) ?? null,
					};
				}),
			);
		}),

	create: protectedProcedure
		.input(scheduleInputSchema)
		.mutation(async ({ ctx, input }) => {
			await validarEntrada(ctx.db, ctx.session.user.id, input);
			const values = valoresDoInput(input);
			const id = crypto.randomUUID();
			await ctx.db.insert(groupMessageSchedule).values({
				id,
				tenantId: input.tenantId,
				createdByUserId: ctx.session.user.id,
				status: "ativa",
				...values,
			});
			await enqueueGroupScheduleDispatch(id, values.nextRunAt);
			await writeAuditLog(ctx, {
				action: "group_schedule.created",
				targetType: "group_message_schedule",
				targetId: id,
				targetDisplay: input.name,
				after: {
					frequency: input.frequency,
					timezone: input.timezone,
					nextRunAt: values.nextRunAt.toISOString(),
				},
			});
			return { id, nextRunAt: values.nextRunAt };
		}),

	update: protectedProcedure
		.input(scheduleInputSchema.extend({ scheduleId: z.string().min(1) }))
		.mutation(async ({ ctx, input }) => {
			const existing = await requireSchedule(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
				input.scheduleId,
				true,
			);
			if (existing.status === "cancelada" || existing.status === "concluida") {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: `Agendamento ${existing.status} não pode ser editado; crie um novo`,
				});
			}
			await validarEntrada(ctx.db, ctx.session.user.id, input);
			const values = valoresDoInput(input);
			await ctx.db
				.update(groupMessageSchedule)
				.set({ ...values, updatedAt: new Date() })
				.where(eq(groupMessageSchedule.id, input.scheduleId));
			if (existing.status === "ativa") {
				await enqueueGroupScheduleDispatch(input.scheduleId, values.nextRunAt);
			}
			await writeAuditLog(ctx, {
				action: "group_schedule.updated",
				targetType: "group_message_schedule",
				targetId: input.scheduleId,
				targetDisplay: input.name,
				after: { nextRunAt: values.nextRunAt.toISOString() },
			});
			return { id: input.scheduleId, nextRunAt: values.nextRunAt };
		}),

	pause: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), scheduleId: z.string().min(1) }),
		)
		.mutation(async ({ ctx, input }) => {
			await requireSchedule(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
				input.scheduleId,
				true,
			);
			const result = await pauseGroupScheduleById(ctx.db, input.scheduleId);
			if (!result.ok) {
				throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
			}
			return { success: true };
		}),

	resume: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), scheduleId: z.string().min(1) }),
		)
		.mutation(async ({ ctx, input }) => {
			await requireSchedule(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
				input.scheduleId,
				true,
			);
			const result = await resumeGroupScheduleById(ctx.db, input.scheduleId);
			if (!result.ok) {
				throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
			}
			return { success: true, nextRunAt: result.nextRunAt ?? null };
		}),

	cancel: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), scheduleId: z.string().min(1) }),
		)
		.mutation(async ({ ctx, input }) => {
			await requireSchedule(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
				input.scheduleId,
				true,
			);
			const result = await cancelGroupScheduleById(ctx.db, input.scheduleId);
			if (!result.ok) {
				throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
			}
			await writeAuditLog(ctx, {
				action: "group_schedule.cancelled",
				targetType: "group_message_schedule",
				targetId: input.scheduleId,
			});
			return { success: true };
		}),

	/** Histórico de execuções com resultado por grupo. */
	runs: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				scheduleId: z.string().min(1),
				limit: z.number().int().min(1).max(100).default(20),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireSchedule(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
				input.scheduleId,
			);
			const runs = await ctx.db
				.select()
				.from(groupMessageScheduleRun)
				.where(eq(groupMessageScheduleRun.scheduleId, input.scheduleId))
				.orderBy(desc(groupMessageScheduleRun.createdAt))
				.limit(input.limit);
			if (runs.length === 0) return [];
			const targets = await ctx.db
				.select()
				.from(groupMessageScheduleRunTarget)
				.where(
					inArray(
						groupMessageScheduleRunTarget.runId,
						runs.map((run) => run.id),
					),
				)
				.orderBy(asc(groupMessageScheduleRunTarget.createdAt));
			return runs.map((run) => ({
				...run,
				grupos: targets.filter((target) => target.runId === run.id),
			}));
		}),
});
