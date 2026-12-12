import { TRPCError } from "@trpc/server";
import { encryptSecret } from "@whatsapp-flow/auth/crypto";
import {
	type CampaignAudience,
	campaign,
	campaignEmailSetting,
	campaignOptOut,
	campaignRecipient,
} from "@whatsapp-flow/db/schema/campaign";
import {
	chatGroup,
	contact,
	groupTag,
	tag,
} from "@whatsapp-flow/db/schema/contact";
import { device } from "@whatsapp-flow/db/schema/device";
import { and, asc, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { writeAuditLog } from "../audit-log";
import {
	requireTenantMembership,
	requireTenantWriteAccess,
} from "../authorization/tenant-access";
import { isCampaignEmailProviderConfigured } from "../campaigns/email";
import {
	cancelCampaignById,
	enqueueCampaignDispatch,
	pauseCampaignById,
	resumeCampaignById,
} from "../campaigns/jobs";
import {
	CAMPAIGN_DEFAULTS,
	campaignRiskWarnings,
	normalizeDestination,
	validateCampaignPacing,
} from "../campaigns/protections";
import {
	getCampaignEmailSetting,
	listPurchasedProducts,
	recordCampaignOptOut,
	removeCampaignOptOut,
	resolveCampaignAudience,
	resolveGroupCampaignAudience,
} from "../campaigns/store";
import {
	AVISO_META_GRUPOS,
	validarMensagemGrupo,
} from "../grupos/mensagem-grupo";
import { protectedProcedure, router } from "../index";

/**
 * Campanhas WhatsApp + e-mail (itens 17–18).
 * Público: lista (contatos escolhidos), tag ou segmento (tags/origem/
 * produto comprado via getfy). Proteções obrigatórias validadas aqui e
 * no motor: intervalo aleatório, teto diário crescente, opt-out e, por
 * padrão, só contatos com relação prévia.
 */

const audienceSchema = z.object({
	tipo: z.enum(["lista", "tag", "segmento", "grupos"]),
	tagIds: z.array(z.string().min(1)).max(50).optional(),
	contactIds: z.array(z.string().min(1)).max(5000).optional(),
	/** Grupos: seleção manual / tags de grupo / todos do dispositivo. */
	groupIds: z.array(z.string().min(1)).max(1000).optional(),
	groupTagIds: z.array(z.string().min(1)).max(100).optional(),
	todosGrupos: z.boolean().optional(),
	origens: z
		.array(
			z.enum(["sync", "manual", "message", "importacao", "getfy", "instagram"]),
		)
		.max(6)
		.optional(),
	produtoComprado: z.string().trim().max(200).optional(),
});

const campaignInputSchema = z.object({
	tenantId: z.string().min(1),
	channel: z.enum(["whatsapp", "email"]),
	name: z.string().trim().min(1).max(120),
	deviceId: z.string().min(1).nullable().optional(),
	subject: z.string().trim().max(200).nullable().optional(),
	body: z.string().trim().min(1).max(4000),
	/** texto | imagem | link (WhatsApp). */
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
	mediaUrl: z.string().trim().max(2000).nullable().optional(),
	audience: audienceSchema,
	onlyPriorRelationship: z.boolean().default(true),
	/** Confirmação explícita ao desligar o filtro de relação prévia. */
	confirmNoPriorRelationship: z.boolean().default(false),
	intervalMinSeconds: z.number().int(),
	intervalMaxSeconds: z.number().int(),
	dailyLimit: z.number().int(),
	dailyLimitGrowth: z.number().int(),
	allowTransactionalSmtp: z.boolean().default(false),
	/** Confirmação explícita ao usar o SMTP transacional em campanha. */
	confirmTransactionalSmtp: z.boolean().default(false),
	scheduledAt: z.coerce.date().nullable().optional(),
});

type CampaignInput = z.infer<typeof campaignInputSchema>;

async function requireCampaign(
	db: Parameters<typeof requireTenantMembership>[0],
	tenantId: string,
	userId: string,
	campaignId: string,
	/** Escrita (pausar/retomar/cancelar) exige papel de operador+. */
	write = false,
) {
	if (write) await requireTenantWriteAccess(db, tenantId, userId);
	else await requireTenantMembership(db, tenantId, userId);
	const [row] = await db
		.select()
		.from(campaign)
		.where(and(eq(campaign.id, campaignId), eq(campaign.tenantId, tenantId)))
		.limit(1);
	if (!row) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Campanha não encontrada",
		});
	}
	return row;
}

async function validateCampaignInput(
	db: Parameters<typeof requireTenantMembership>[0],
	userId: string,
	input: CampaignInput,
) {
	await requireTenantWriteAccess(db, input.tenantId, userId);
	const pacingError = validateCampaignPacing(input);
	if (pacingError)
		throw new TRPCError({ code: "BAD_REQUEST", message: pacingError });
	const ehGrupos = input.audience.tipo === "grupos";
	if (ehGrupos && input.channel !== "whatsapp") {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Campanha para grupos é só no WhatsApp (por QR/Baileys)",
		});
	}
	if (input.channel === "whatsapp") {
		const erroMensagem = validarMensagemGrupo({
			messageType: input.messageType,
			body: input.body,
			mediaUrl: input.mediaUrl ?? null,
		});
		if (erroMensagem)
			throw new TRPCError({ code: "BAD_REQUEST", message: erroMensagem });
	}
	// Relação prévia é filtro de contatos; em grupos o controle é ser
	// admin/membro legítimo (aviso na tela), então não exige confirmação.
	if (
		!ehGrupos &&
		!input.onlyPriorRelationship &&
		!input.confirmNoPriorRelationship
	) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"Enviar para quem não tem relação prévia exige confirmação explícita do risco de banimento/spam",
		});
	}
	if (input.channel === "email") {
		if (!input.subject?.trim()) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Campanha de e-mail precisa de assunto",
			});
		}
		if (input.allowTransactionalSmtp && !input.confirmTransactionalSmtp) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message:
					"Usar o SMTP transacional (recuperação) em campanha exige confirmação explícita do risco para a reputação do domínio",
			});
		}
		return { deviceRow: null };
	}
	if (!input.deviceId) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Campanha de WhatsApp precisa de um dispositivo",
		});
	}
	const [deviceRow] = await db
		.select({
			id: device.id,
			provider: device.provider,
			status: device.status,
			name: device.name,
		})
		.from(device)
		.where(
			and(
				eq(device.id, input.deviceId),
				eq(device.tenantId, input.tenantId),
				ne(device.provider, "instagram"),
			),
		)
		.limit(1);
	if (!deviceRow) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Dispositivo não encontrado nesta organização",
		});
	}
	if (ehGrupos) {
		if (deviceRow.provider !== "baileys") {
			throw new TRPCError({ code: "BAD_REQUEST", message: AVISO_META_GRUPOS });
		}
		const groupIds = [...new Set(input.audience.groupIds ?? [])];
		const groupTagIds = [...new Set(input.audience.groupTagIds ?? [])];
		if (
			!input.audience.todosGrupos &&
			groupIds.length === 0 &&
			groupTagIds.length === 0
		) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message:
					"Selecione todos os grupos, grupos específicos ou tags de grupo para a campanha",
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
		if (groupTagIds.length > 0) {
			const owned = await db
				.selectDistinct({ tagId: groupTag.tagId })
				.from(groupTag)
				.innerJoin(chatGroup, eq(groupTag.groupId, chatGroup.id))
				.where(
					and(
						eq(chatGroup.deviceId, input.deviceId),
						inArray(groupTag.tagId, groupTagIds),
					),
				);
			if (owned.length !== groupTagIds.length) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message:
						"Alguma tag selecionada não está em grupos deste dispositivo",
				});
			}
		}
	}
	return { deviceRow };
}

function audienceSummary(
	resolved: Awaited<ReturnType<typeof resolveCampaignAudience>>,
) {
	const optedOut = resolved.recipients.filter((r) => r.optedOut).length;
	return {
		total: resolved.recipients.length,
		enviaveis: resolved.recipients.length - optedOut,
		optOut: optedOut,
		semDestino: resolved.withoutDestination,
	};
}

export const campaignRouter = router({
	/** Padrões e avisos de risco para a tela de nova campanha. */
	defaults: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const setting = await getCampaignEmailSetting(ctx.db, input.tenantId);
			return {
				defaults: CAMPAIGN_DEFAULTS,
				hasCampaignEmailProvider: isCampaignEmailProviderConfigured(setting),
				avisosWhatsapp: campaignRiskWarnings({
					channel: "whatsapp",
					onlyPriorRelationship: true,
				}),
				avisosGrupos: campaignRiskWarnings({
					channel: "whatsapp",
					onlyPriorRelationship: true,
					audienceGrupos: true,
					providerIsBaileys: true,
				}),
				avisosEmail: campaignRiskWarnings({
					channel: "email",
					onlyPriorRelationship: true,
					hasCampaignEmailProvider: isCampaignEmailProviderConfigured(setting),
				}),
			};
		}),

	/** Dispositivos WhatsApp, tags, produtos comprados e contatos p/ lista. */
	audienceOptions: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				searchContacts: z.string().trim().max(100).optional(),
			}),
		)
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
			const tags = await ctx.db
				.select({ id: tag.id, name: tag.name })
				.from(tag)
				.where(eq(tag.userId, ctx.session.user.id))
				.orderBy(asc(tag.name));
			const produtos = await listPurchasedProducts(ctx.db, input.tenantId);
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
			const groupTagRows =
				groups.length === 0
					? []
					: await ctx.db
							.select({ groupId: groupTag.groupId, id: tag.id, name: tag.name })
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
			const groupTagsMap = new Map<string, { id: string; name: string }>();
			for (const row of groupTagRows) {
				const list = tagsByGroup.get(row.groupId) ?? [];
				list.push({ id: row.id, name: row.name });
				tagsByGroup.set(row.groupId, list);
				groupTagsMap.set(row.id, { id: row.id, name: row.name });
			}
			const search = input.searchContacts?.trim();
			const contacts = await ctx.db
				.select({
					id: contact.id,
					deviceId: contact.deviceId,
					name: contact.name,
					pushName: contact.pushName,
					phoneNumber: contact.phoneNumber,
					email: contact.email,
					source: contact.source,
				})
				.from(contact)
				.innerJoin(device, eq(contact.deviceId, device.id))
				.where(
					and(
						eq(device.tenantId, input.tenantId),
						ne(device.provider, "instagram"),
						search
							? sql`(${contact.name} ilike ${`%${search}%`} or ${contact.phoneNumber} ilike ${`%${search}%`} or ${contact.email} ilike ${`%${search}%`})`
							: sql`true`,
					),
				)
				.orderBy(desc(contact.updatedAt))
				.limit(100);
			return {
				devices,
				tags,
				produtos,
				contacts,
				groups: groups.map((row) => ({
					...row,
					tags: tagsByGroup.get(row.id) ?? [],
				})),
				groupTags: [...groupTagsMap.values()].sort((a, b) =>
					a.name.localeCompare(b.name, "pt-BR"),
				),
			};
		}),

	/** Prévia do público: quantos enviáveis, opt-outs e sem destino. */
	previewAudience: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				channel: z.enum(["whatsapp", "email"]),
				deviceId: z.string().min(1).nullable().optional(),
				audience: audienceSchema,
				onlyPriorRelationship: z.boolean().default(true),
				allowTransactionalSmtp: z.boolean().default(false),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			let providerIsBaileys = false;
			if (input.channel === "whatsapp" && input.deviceId) {
				const [deviceRow] = await ctx.db
					.select({ provider: device.provider })
					.from(device)
					.where(
						and(
							eq(device.id, input.deviceId),
							eq(device.tenantId, input.tenantId),
						),
					)
					.limit(1);
				providerIsBaileys = deviceRow?.provider === "baileys";
			}
			const setting = await getCampaignEmailSetting(ctx.db, input.tenantId);
			if (input.audience.tipo === "grupos") {
				if (input.channel !== "whatsapp" || !input.deviceId) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message:
							"Campanha para grupos precisa de um dispositivo WhatsApp por QR (Baileys)",
					});
				}
				const [deviceRow] = await ctx.db
					.select({ provider: device.provider })
					.from(device)
					.where(
						and(
							eq(device.id, input.deviceId),
							eq(device.tenantId, input.tenantId),
						),
					)
					.limit(1);
				if (!deviceRow) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Dispositivo não encontrado nesta organização",
					});
				}
				if (deviceRow.provider !== "baileys") {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: AVISO_META_GRUPOS,
					});
				}
				const resolvedGroups = await resolveGroupCampaignAudience(ctx.db, {
					deviceId: input.deviceId,
					audience: input.audience as CampaignAudience,
				});
				return {
					total: resolvedGroups.recipients.length,
					enviaveis:
						resolvedGroups.recipients.length -
						resolvedGroups.withoutDestination,
					optOut: 0,
					semDestino: resolvedGroups.withoutDestination,
					avisos: campaignRiskWarnings({
						channel: "whatsapp",
						onlyPriorRelationship: true,
						audienceGrupos: true,
						providerIsBaileys: true,
					}),
				};
			}
			const resolved = await resolveCampaignAudience(ctx.db, {
				tenantId: input.tenantId,
				channel: input.channel,
				deviceId: input.deviceId ?? null,
				audience: input.audience as CampaignAudience,
				onlyPriorRelationship: input.onlyPriorRelationship,
			});
			return {
				...audienceSummary(resolved),
				avisos: campaignRiskWarnings({
					channel: input.channel,
					onlyPriorRelationship: input.onlyPriorRelationship,
					allowTransactionalSmtp: input.allowTransactionalSmtp,
					hasCampaignEmailProvider: isCampaignEmailProviderConfigured(setting),
					providerIsBaileys,
				}),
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
				.from(campaign)
				.where(eq(campaign.tenantId, input.tenantId))
				.orderBy(desc(campaign.createdAt))
				.limit(100);
			if (rows.length === 0) return [];
			const totals = await ctx.db
				.select({
					campaignId: campaignRecipient.campaignId,
					status: campaignRecipient.status,
					total: count(),
				})
				.from(campaignRecipient)
				.where(
					inArray(
						campaignRecipient.campaignId,
						rows.map((row) => row.id),
					),
				)
				.groupBy(campaignRecipient.campaignId, campaignRecipient.status);
			const byCampaign = new Map<string, Record<string, number>>();
			for (const total of totals) {
				const entry = byCampaign.get(total.campaignId) ?? {};
				entry[total.status] = Number(total.total);
				byCampaign.set(total.campaignId, entry);
			}
			return rows.map((row) => {
				const porStatus = byCampaign.get(row.id) ?? {};
				const total = Object.values(porStatus).reduce((a, b) => a + b, 0);
				const processados = total - (porStatus.pendente ?? 0);
				return {
					...row,
					porStatus,
					totalDestinatarios: total,
					progresso: total === 0 ? 0 : Math.round((processados / total) * 100),
				};
			});
		}),

	/** Relatório por destinatário. */
	recipients: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				campaignId: z.string().min(1),
				status: z.string().trim().max(30).optional(),
				limit: z.number().int().min(1).max(500).default(200),
				offset: z.number().int().min(0).default(0),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireCampaign(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
				input.campaignId,
			);
			return ctx.db
				.select()
				.from(campaignRecipient)
				.where(
					and(
						eq(campaignRecipient.campaignId, input.campaignId),
						input.status
							? eq(campaignRecipient.status, input.status as never)
							: sql`true`,
					),
				)
				.orderBy(asc(campaignRecipient.createdAt), asc(campaignRecipient.id))
				.limit(input.limit)
				.offset(input.offset);
		}),

	/**
	 * Cria a campanha. `acao`: rascunho (não materializa público),
	 * agendar (scheduledAt futuro) ou iniciar (agora). Agendar/iniciar
	 * materializa os destinatários (opt-outs já entram como opt_out).
	 */
	create: protectedProcedure
		.input(
			campaignInputSchema.extend({
				acao: z.enum(["rascunho", "agendar", "iniciar"]),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await validateCampaignInput(ctx.db, ctx.session.user.id, input);
			const now = new Date();
			if (input.acao === "agendar") {
				if (
					!input.scheduledAt ||
					input.scheduledAt.getTime() <= now.getTime()
				) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "Agendamento precisa de uma data/hora no futuro",
					});
				}
			}
			if (input.channel === "email" && input.acao !== "rascunho") {
				const setting = await getCampaignEmailSetting(ctx.db, input.tenantId);
				if (
					!isCampaignEmailProviderConfigured(setting) &&
					!input.allowTransactionalSmtp
				) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message:
							"Configure o provedor de e-mail de campanhas (subdomínio separado) antes de enviar, ou autorize o SMTP transacional ciente do risco",
					});
				}
			}

			const campaignId = crypto.randomUUID();
			const status =
				input.acao === "rascunho"
					? "rascunho"
					: input.acao === "agendar"
						? "agendada"
						: "enviando";

			// Resolve o público ANTES de gravar e grava campanha +
			// destinatários numa transação: falha no meio não deixa
			// campanha "enviando" sem destinatários (travada).
			let resumo = { total: 0, enviaveis: 0, optOut: 0, semDestino: 0 };
			let recipientRows: (typeof campaignRecipient.$inferInsert)[] = [];
			if (input.acao !== "rascunho" && input.audience.tipo === "grupos") {
				const resolvedGroups = await resolveGroupCampaignAudience(ctx.db, {
					deviceId: input.deviceId ?? "",
					audience: input.audience as CampaignAudience,
				});
				resumo = {
					total: resolvedGroups.recipients.length,
					enviaveis:
						resolvedGroups.recipients.length -
						resolvedGroups.withoutDestination,
					optOut: 0,
					semDestino: resolvedGroups.withoutDestination,
				};
				recipientRows = resolvedGroups.recipients.map((recipient) => ({
					id: crypto.randomUUID(),
					campaignId,
					contactId: null,
					groupId: recipient.groupId,
					channel: "whatsapp" as const,
					destination: recipient.destination,
					name: recipient.name,
					status: recipient.isMember
						? ("pendente" as const)
						: ("ignorado" as const),
					error: recipient.isMember
						? null
						: "O número não é mais membro deste grupo",
				}));
			} else if (input.acao !== "rascunho") {
				const resolved = await resolveCampaignAudience(ctx.db, {
					tenantId: input.tenantId,
					channel: input.channel,
					deviceId: input.deviceId ?? null,
					audience: input.audience as CampaignAudience,
					onlyPriorRelationship: input.onlyPriorRelationship,
				});
				resumo = audienceSummary(resolved);
				recipientRows = resolved.recipients.map((recipient) => ({
					id: crypto.randomUUID(),
					campaignId,
					contactId: recipient.contactId,
					channel: input.channel,
					destination: recipient.destination,
					name: recipient.name,
					status: recipient.optedOut
						? ("opt_out" as const)
						: ("pendente" as const),
					error: recipient.optedOut
						? "Contato em opt-out (pediu para não receber)"
						: null,
				}));
			}

			await ctx.db.transaction(async (tx) => {
				await tx.insert(campaign).values({
					id: campaignId,
					tenantId: input.tenantId,
					createdByUserId: ctx.session.user.id,
					deviceId:
						input.channel === "whatsapp" ? (input.deviceId ?? null) : null,
					channel: input.channel,
					name: input.name,
					status,
					subject: input.channel === "email" ? (input.subject ?? null) : null,
					body: input.body,
					messageType:
						input.channel === "whatsapp" ? input.messageType : "texto",
					mediaUrl:
						input.channel === "whatsapp" && input.messageType !== "texto"
							? (input.mediaUrl ?? null)
							: null,
					audience: input.audience as CampaignAudience,
					onlyPriorRelationship:
						input.audience.tipo === "grupos"
							? false
							: input.onlyPriorRelationship,
					intervalMinSeconds: input.intervalMinSeconds,
					intervalMaxSeconds: input.intervalMaxSeconds,
					dailyLimit: input.dailyLimit,
					dailyLimitGrowth: input.dailyLimitGrowth,
					allowTransactionalSmtp:
						input.channel === "email" ? input.allowTransactionalSmtp : false,
					scheduledAt: input.acao === "agendar" ? input.scheduledAt : null,
				});
				if (recipientRows.length > 0) {
					await tx.insert(campaignRecipient).values(recipientRows);
				}
			});
			if (input.acao !== "rascunho") {
				// Se este enqueue falhar, a varredura de campanhas travadas
				// (sweepStuckCampaigns, 1min) retoma a campanha.
				await enqueueCampaignDispatch(
					campaignId,
					input.acao === "agendar" && input.scheduledAt
						? input.scheduledAt
						: now,
				);
			}
			await writeAuditLog(ctx, {
				action: "campaign.created",
				targetType: "campaign",
				targetId: campaignId,
				targetDisplay: input.name,
				after: {
					channel: input.channel,
					status,
					onlyPriorRelationship: input.onlyPriorRelationship,
					...resumo,
				},
			});
			return { id: campaignId, status, ...resumo };
		}),

	pause: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), campaignId: z.string().min(1) }),
		)
		.mutation(async ({ ctx, input }) => {
			await requireCampaign(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
				input.campaignId,
				true,
			);
			const result = await pauseCampaignById(ctx.db, input.campaignId);
			if (!result.ok)
				throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
			return { success: true };
		}),

	resume: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), campaignId: z.string().min(1) }),
		)
		.mutation(async ({ ctx, input }) => {
			await requireCampaign(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
				input.campaignId,
				true,
			);
			const result = await resumeCampaignById(ctx.db, input.campaignId);
			if (!result.ok)
				throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
			return { success: true };
		}),

	cancel: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), campaignId: z.string().min(1) }),
		)
		.mutation(async ({ ctx, input }) => {
			await requireCampaign(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
				input.campaignId,
				true,
			);
			const result = await cancelCampaignById(ctx.db, input.campaignId);
			if (!result.ok)
				throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
			await writeAuditLog(ctx, {
				action: "campaign.cancelled",
				targetType: "campaign",
				targetId: input.campaignId,
				after: { cancelledRecipients: result.cancelledRecipients ?? 0 },
			});
			return {
				success: true,
				cancelledRecipients: result.cancelledRecipients ?? 0,
			};
		}),

	// ── Opt-out manual / lista ───────────────────────────────────────
	listOptOuts: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				limit: z.number().int().min(1).max(500).default(200),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			return ctx.db
				.select()
				.from(campaignOptOut)
				.where(eq(campaignOptOut.tenantId, input.tenantId))
				.orderBy(desc(campaignOptOut.createdAt))
				.limit(input.limit);
		}),

	addOptOut: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				channel: z.enum(["whatsapp", "email"]),
				destination: z.string().trim().min(3).max(200),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireTenantWriteAccess(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			if (!normalizeDestination(input.channel, input.destination)) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						input.channel === "email" ? "E-mail inválido" : "Telefone inválido",
				});
			}
			await recordCampaignOptOut(ctx.db, {
				tenantId: input.tenantId,
				channel: input.channel,
				destination: input.destination,
				source: "manual",
			});
			return { success: true };
		}),

	removeOptOut: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				channel: z.enum(["whatsapp", "email"]),
				destination: z.string().trim().min(3).max(200),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const membership = await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			if (membership.role !== "owner") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Só o dono da organização pode remover um opt-out",
				});
			}
			const removed = await removeCampaignOptOut(ctx.db, input);
			return { success: removed };
		}),

	// ── Provedor de e-mail de campanhas (subdomínio separado) ────────
	getEmailProvider: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const [row] = await ctx.db
				.select()
				.from(campaignEmailSetting)
				.where(eq(campaignEmailSetting.tenantId, input.tenantId))
				.limit(1);
			if (!row) return { configured: false as const };
			return {
				configured: isCampaignEmailProviderConfigured({
					providerName: row.providerName,
					host: row.host,
					port: row.port,
					secure: row.secure,
					user: row.user,
					password: null,
					fromAddress: row.fromAddress,
					fromName: row.fromName,
				}),
				providerName: row.providerName,
				host: row.host,
				port: row.port,
				secure: row.secure,
				user: row.user,
				hasPassword: Boolean(row.passwordEncrypted),
				fromAddress: row.fromAddress,
				fromName: row.fromName,
			};
		}),

	setEmailProvider: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				providerName: z.string().trim().max(80).nullable().optional(),
				host: z.string().trim().min(1).max(200),
				port: z.number().int().min(1).max(65535),
				secure: z.boolean().default(false),
				user: z.string().trim().max(200).nullable().optional(),
				/** Vazia mantém a senha atual. */
				password: z.string().max(500).optional(),
				fromAddress: z.email(),
				fromName: z.string().trim().max(80).nullable().optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const membership = await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			if (membership.role !== "owner") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message:
						"Só o dono da organização pode configurar o provedor de campanhas",
				});
			}
			const [existing] = await ctx.db
				.select({ id: campaignEmailSetting.id })
				.from(campaignEmailSetting)
				.where(eq(campaignEmailSetting.tenantId, input.tenantId))
				.limit(1);
			const values = {
				providerName: input.providerName ?? null,
				host: input.host,
				port: input.port,
				secure: input.secure,
				user: input.user ?? null,
				fromAddress: input.fromAddress.trim().toLowerCase(),
				fromName: input.fromName ?? null,
				updatedAt: new Date(),
				...(input.password
					? {
							passwordEncrypted: encryptSecret(input.password),
							passwordUpdatedAt: new Date(),
						}
					: {}),
			};
			if (existing) {
				await ctx.db
					.update(campaignEmailSetting)
					.set(values)
					.where(eq(campaignEmailSetting.id, existing.id));
			} else {
				await ctx.db.insert(campaignEmailSetting).values({
					id: crypto.randomUUID(),
					tenantId: input.tenantId,
					...values,
				});
			}
			await writeAuditLog(ctx, {
				action: "campaign.email_provider_updated",
				targetType: "campaign_email_setting",
				targetId: input.tenantId,
				after: { host: input.host, fromAddress: values.fromAddress },
			});
			return { success: true };
		}),
});
