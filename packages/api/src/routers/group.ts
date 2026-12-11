import { TRPCError } from "@trpc/server";
import {
	chatGroup,
	contact,
	groupParticipant,
	groupTag,
	tag,
} from "@whatsapp-flow/db/schema/contact";
import { device } from "@whatsapp-flow/db/schema/device";
import {
	groupAutomationSetting,
	groupModerationLog,
} from "@whatsapp-flow/db/schema/group-automation";
import { grupoComunidadeMeta } from "@whatsapp-flow/db/schema/grupos-comunidades";
import { connectionManager, linkConvite } from "@whatsapp-flow/whatsapp";
import { and, asc, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { startDeviceResourceSync } from "../engine/device-resource-sync";
import {
	atualizarMetaGrupo,
	marcarGrupoComoSaiu,
	persistirGrupo,
	persistirSincronizacaoCompleta,
} from "../grupos/persistencia-grupos-comunidades";
import {
	acaoBaileys,
	acaoParticipanteSchema,
	comServico,
	configuracoesSchema,
	exigirDeviceBaileys,
	exigirGrupoBaileys,
	exigirGrupoDoUsuario,
	MENSAGEM_META_SEM_GRUPOS,
	participantesSchema,
	servicoGruposComunidades,
	tenantIdOpcional,
} from "../grupos/router-ajuda";
import { protectedProcedure, router } from "../index";

const servico = servicoGruposComunidades;

export const groupRouter = router({
	list: protectedProcedure
		.input(
			z.object({
				deviceId: z.string().optional(),
				search: z.string().optional(),
				limit: z.number().min(1).max(100).default(50),
				tenantId: tenantIdOpcional,
			}),
		)
		.query(async ({ ctx, input }) => {
			const conditions = [eq(device.userId, ctx.session.user.id)];
			if (input.tenantId) conditions.push(eq(device.tenantId, input.tenantId));
			if (input.deviceId)
				conditions.push(eq(chatGroup.deviceId, input.deviceId));
			if (input.search?.trim()) {
				const q = `%${input.search.trim()}%`;
				const searchClause = or(
					ilike(chatGroup.subject, q),
					ilike(chatGroup.description, q),
					ilike(chatGroup.jid, q),
				);
				if (searchClause) conditions.push(searchClause);
			}

			const groups = await ctx.db
				.select({
					id: chatGroup.id,
					deviceId: chatGroup.deviceId,
					jid: chatGroup.jid,
					subject: chatGroup.subject,
					description: chatGroup.description,
					ownerJid: chatGroup.ownerJid,
					participantCount: chatGroup.participantCount,
					isMember: chatGroup.isMember,
					source: chatGroup.source,
					updatedAt: chatGroup.updatedAt,
					ehComunidade: grupoComunidadeMeta.ehComunidade,
					ehGrupoAvisos: grupoComunidadeMeta.ehGrupoAvisos,
					comunidadePaiJid: grupoComunidadeMeta.comunidadePaiJid,
					somenteAdminsEnviam: grupoComunidadeMeta.somenteAdminsEnviam,
					somenteAdminsEditam: grupoComunidadeMeta.somenteAdminsEditam,
					membrosAdicionam: grupoComunidadeMeta.membrosAdicionam,
					aprovacaoEntrada: grupoComunidadeMeta.aprovacaoEntrada,
				})
				.from(chatGroup)
				.innerJoin(device, eq(chatGroup.deviceId, device.id))
				.leftJoin(
					grupoComunidadeMeta,
					and(
						eq(grupoComunidadeMeta.deviceId, chatGroup.deviceId),
						eq(grupoComunidadeMeta.grupoJid, chatGroup.jid),
					),
				)
				.where(and(...conditions))
				.orderBy(desc(chatGroup.updatedAt))
				.limit(input.limit);
			if (groups.length === 0) return [];

			const tagRows = await ctx.db
				.select({ groupId: groupTag.groupId, id: tag.id, name: tag.name })
				.from(groupTag)
				.innerJoin(tag, eq(groupTag.tagId, tag.id))
				.where(
					and(
						inArray(
							groupTag.groupId,
							groups.map((row) => row.id),
						),
						eq(tag.userId, ctx.session.user.id),
					),
				)
				.orderBy(asc(tag.name));
			const tagsByGroupId = new Map<string, { id: string; name: string }[]>();
			for (const tagRow of tagRows) {
				const tags = tagsByGroupId.get(tagRow.groupId) ?? [];
				tags.push({ id: tagRow.id, name: tagRow.name });
				tagsByGroupId.set(tagRow.groupId, tags);
			}
			return groups.map((row) => ({
				...row,
				tags: tagsByGroupId.get(row.id) ?? [],
			}));
		}),

	setTags: protectedProcedure
		.input(
			z.object({
				groupId: z.string().min(1),
				tagIds: z.array(z.string().min(1)).max(100),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const tagIds = [...new Set(input.tagIds)];
			const [ownedGroup] = await ctx.db
				.select({ id: chatGroup.id })
				.from(chatGroup)
				.innerJoin(device, eq(chatGroup.deviceId, device.id))
				.where(
					and(
						eq(chatGroup.id, input.groupId),
						eq(device.userId, ctx.session.user.id),
					),
				)
				.limit(1);
			if (!ownedGroup) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Grupo não encontrado",
				});
			}
			if (tagIds.length > 0) {
				const ownedTags = await ctx.db
					.select({ id: tag.id })
					.from(tag)
					.where(
						and(eq(tag.userId, ctx.session.user.id), inArray(tag.id, tagIds)),
					);
				if (ownedTags.length !== tagIds.length) {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Tag não encontrada",
					});
				}
			}
			await ctx.db.delete(groupTag).where(eq(groupTag.groupId, input.groupId));
			if (tagIds.length > 0) {
				await ctx.db
					.insert(groupTag)
					.values(tagIds.map((tagId) => ({ groupId: input.groupId, tagId })));
			}
			return { success: true };
		}),

	syncOne: protectedProcedure
		.input(z.object({ id: z.string().min(1), tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const owned = await exigirGrupoDoUsuario(
				ctx.db,
				ctx.session.user.id,
				input.id,
				input.tenantId,
			);
			if (owned.provider !== "baileys") {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message: MENSAGEM_META_SEM_GRUPOS,
				});
			}
			if (
				connectionManager.getConnection(owned.deviceId)?.status !== "connected"
			) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message:
						"O dispositivo WhatsApp não está conectado. Conecte pelo QR Code e tente de novo.",
				});
			}
			return startDeviceResourceSync({
				deviceId: owned.deviceId,
				requestedByUserId: ctx.session.user.id,
				resource: "groups",
				scopeKey: owned.jid,
				db: ctx.db,
			});
		}),

	/** Boas-vindas + moderação do grupo (null = tudo desligado). */
	automationSettings: protectedProcedure
		.input(z.object({ groupId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			const [row] = await ctx.db
				.select({ setting: groupAutomationSetting })
				.from(groupAutomationSetting)
				.innerJoin(chatGroup, eq(groupAutomationSetting.groupId, chatGroup.id))
				.innerJoin(device, eq(chatGroup.deviceId, device.id))
				.where(
					and(
						eq(groupAutomationSetting.groupId, input.groupId),
						eq(device.userId, ctx.session.user.id),
					),
				)
				.limit(1);
			return row?.setting ?? null;
		}),

	saveAutomationSettings: protectedProcedure
		.input(
			z.object({
				groupId: z.string().min(1),
				welcomeEnabled: z.boolean(),
				welcomeGroupMessage: z.string().max(2000).nullable(),
				welcomeDmMessage: z.string().max(2000).nullable(),
				moderationEnabled: z.boolean(),
				blockLinks: z.boolean(),
				forbiddenWords: z.array(z.string().trim().min(1).max(80)).max(200),
				warnInGroup: z.boolean(),
				warnMessage: z.string().max(2000).nullable(),
				removeRepeatOffender: z.boolean(),
				repeatThreshold: z.number().int().min(2).max(20),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const [owned] = await ctx.db
				.select({ id: chatGroup.id, deviceId: chatGroup.deviceId })
				.from(chatGroup)
				.innerJoin(device, eq(chatGroup.deviceId, device.id))
				.where(
					and(
						eq(chatGroup.id, input.groupId),
						eq(device.userId, ctx.session.user.id),
					),
				)
				.limit(1);
			if (!owned) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Grupo não encontrado",
				});
			}
			const values = {
				groupId: input.groupId,
				deviceId: owned.deviceId,
				welcomeEnabled: input.welcomeEnabled,
				welcomeGroupMessage: input.welcomeGroupMessage?.trim() || null,
				welcomeDmMessage: input.welcomeDmMessage?.trim() || null,
				moderationEnabled: input.moderationEnabled,
				blockLinks: input.blockLinks,
				forbiddenWords: [
					...new Set(input.forbiddenWords.map((w) => w.trim()).filter(Boolean)),
				],
				warnInGroup: input.warnInGroup,
				warnMessage: input.warnMessage?.trim() || null,
				removeRepeatOffender: input.removeRepeatOffender,
				repeatThreshold: input.repeatThreshold,
			};
			const [saved] = await ctx.db
				.insert(groupAutomationSetting)
				.values({ id: crypto.randomUUID(), ...values })
				.onConflictDoUpdate({
					target: groupAutomationSetting.groupId,
					set: { ...values, updatedAt: new Date() },
				})
				.returning();
			return saved;
		}),

	/** Registro das ações de moderação do grupo, mais recentes primeiro. */
	moderationLogs: protectedProcedure
		.input(
			z.object({
				groupId: z.string().min(1),
				limit: z.number().min(1).max(100).default(50),
			}),
		)
		.query(async ({ ctx, input }) => {
			const [owned] = await ctx.db
				.select({ id: chatGroup.id })
				.from(chatGroup)
				.innerJoin(device, eq(chatGroup.deviceId, device.id))
				.where(
					and(
						eq(chatGroup.id, input.groupId),
						eq(device.userId, ctx.session.user.id),
					),
				)
				.limit(1);
			if (!owned) return [];
			return ctx.db
				.select()
				.from(groupModerationLog)
				.where(eq(groupModerationLog.groupId, input.groupId))
				.orderBy(desc(groupModerationLog.createdAt))
				.limit(input.limit);
		}),

	participants: protectedProcedure
		.input(z.object({ groupId: z.string().min(1), tenantId: tenantIdOpcional }))
		.query(async ({ ctx, input }) => {
			const owned = await exigirGrupoDoUsuario(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			).catch(() => null);
			if (!owned) return [];

			const rows = await ctx.db
				.select({
					id: groupParticipant.id,
					jid: groupParticipant.jid,
					role: groupParticipant.role,
					updatedAt: groupParticipant.updatedAt,
					nome: contact.name,
					pushName: contact.pushName,
					telefone: contact.phoneNumber,
				})
				.from(groupParticipant)
				.leftJoin(
					contact,
					and(
						eq(contact.deviceId, owned.deviceId),
						eq(contact.jid, groupParticipant.jid),
					),
				)
				.where(eq(groupParticipant.groupId, input.groupId));
			return rows.map((row) => ({
				...row,
				nome: row.nome ?? row.pushName ?? null,
				telefone:
					row.telefone ??
					(row.jid.endsWith("@s.whatsapp.net") ? row.jid.split("@")[0] : null),
				papel:
					owned.ownerJid && row.jid === owned.ownerJid
						? ("dono" as const)
						: row.role === "superadmin"
							? ("superadmin" as const)
							: row.role === "admin"
								? ("admin" as const)
								: ("membro" as const),
			}));
		}),

	// ---- Gestão de grupo (Frente A, só Baileys/QR) -----------------------
	detalhe: protectedProcedure
		.input(z.object({ groupId: z.string().min(1), tenantId: tenantIdOpcional }))
		.query(async ({ ctx, input }) => {
			const grupo = await exigirGrupoDoUsuario(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			const [meta] = await ctx.db
				.select()
				.from(grupoComunidadeMeta)
				.where(
					and(
						eq(grupoComunidadeMeta.deviceId, grupo.deviceId),
						eq(grupoComunidadeMeta.grupoJid, grupo.jid),
					),
				)
				.limit(1);
			return {
				...grupo,
				meta: meta ?? null,
				linkConvite: meta?.codigoConvite
					? linkConvite(meta.codigoConvite)
					: null,
				suportaGestao: grupo.provider === "baileys",
				avisoProvedor:
					grupo.provider === "baileys" ? null : MENSAGEM_META_SEM_GRUPOS,
			};
		}),

	criar: protectedProcedure
		.input(
			z.object({
				deviceId: z.string().min(1),
				tenantId: tenantIdOpcional,
				nome: z.string().trim().min(1).max(100),
				descricao: z.string().trim().max(512).optional(),
				participantes: participantesSchema,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await exigirDeviceBaileys(
				ctx.db,
				ctx.session.user.id,
				input.deviceId,
				input.tenantId,
			);
			const grupo = await comServico(() =>
				servico.criarGrupo(input.deviceId, {
					nome: input.nome,
					participantes: input.participantes,
				}),
			);
			if (input.descricao) {
				await comServico(() =>
					servico.atualizarGrupo(input.deviceId, grupo.jid, {
						descricao: input.descricao,
					}),
				);
				grupo.descricao = input.descricao;
			}
			const id = await persistirGrupo(ctx.db, input.deviceId, grupo, {
				fonte: "manual",
				reconciliarParticipantes: true,
			});
			return { id, ...grupo };
		}),

	sair: protectedProcedure
		.input(z.object({ groupId: z.string().min(1), tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			await comServico(() => servico.sairDoGrupo(grupo.deviceId, grupo.jid));
			await marcarGrupoComoSaiu(ctx.db, grupo.deviceId, grupo.jid);
			return { sucesso: true };
		}),

	atualizar: protectedProcedure
		.input(
			z.object({
				groupId: z.string().min(1),
				tenantId: tenantIdOpcional,
				nome: z.string().trim().min(1).max(100).optional(),
				descricao: z.string().trim().max(512).optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			await comServico(() =>
				servico.atualizarGrupo(grupo.deviceId, grupo.jid, {
					nome: input.nome,
					descricao: input.descricao,
				}),
			);
			await ctx.db
				.update(chatGroup)
				.set({
					...(input.nome !== undefined ? { subject: input.nome } : {}),
					...(input.descricao !== undefined
						? { description: input.descricao || null }
						: {}),
					updatedAt: new Date(),
				})
				.where(eq(chatGroup.id, grupo.id));
			return { sucesso: true };
		}),

	atualizarFoto: protectedProcedure
		.input(
			z
				.object({
					groupId: z.string().min(1),
					tenantId: tenantIdOpcional,
					fotoUrl: z.string().url().max(2048).optional(),
					// ~5 MB de imagem em base64.
					fotoBase64: z.string().min(1).max(7_000_000).optional(),
				})
				.refine(
					(input) => Boolean(input.fotoUrl) !== Boolean(input.fotoBase64),
					"Envie a foto por endereço https:// ou por arquivo, um dos dois.",
				),
		)
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			await comServico(() =>
				servico.atualizarFotoGrupo(
					grupo.deviceId,
					grupo.jid,
					input.fotoUrl
						? { url: input.fotoUrl }
						: { base64: input.fotoBase64 as string },
				),
			);
			await atualizarMetaGrupo(ctx.db, grupo.deviceId, grupo.jid, {
				fotoUrl: input.fotoUrl ?? null,
			});
			return { sucesso: true };
		}),

	removerFoto: protectedProcedure
		.input(z.object({ groupId: z.string().min(1), tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			await comServico(() =>
				servico.removerFotoGrupo(grupo.deviceId, grupo.jid),
			);
			await atualizarMetaGrupo(ctx.db, grupo.deviceId, grupo.jid, {
				fotoUrl: null,
			});
			return { sucesso: true };
		}),

	configurar: protectedProcedure
		.input(
			z.object({
				groupId: z.string().min(1),
				tenantId: tenantIdOpcional,
				configuracoes: configuracoesSchema,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			await comServico(() =>
				servico.configurarGrupo(grupo.deviceId, grupo.jid, input.configuracoes),
			);
			await atualizarMetaGrupo(
				ctx.db,
				grupo.deviceId,
				grupo.jid,
				input.configuracoes,
			);
			return { sucesso: true, configuracoes: input.configuracoes };
		}),

	convite: protectedProcedure
		.input(z.object({ groupId: z.string().min(1), tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			const convite = await comServico(() =>
				servico.conviteGrupo(grupo.deviceId, grupo.jid),
			);
			await atualizarMetaGrupo(ctx.db, grupo.deviceId, grupo.jid, {
				codigoConvite: convite.codigo,
			});
			return convite;
		}),

	redefinirConvite: protectedProcedure
		.input(z.object({ groupId: z.string().min(1), tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			const convite = await comServico(() =>
				servico.redefinirConviteGrupo(grupo.deviceId, grupo.jid),
			);
			await atualizarMetaGrupo(ctx.db, grupo.deviceId, grupo.jid, {
				codigoConvite: convite.codigo,
			});
			return convite;
		}),

	participantesAtualizar: protectedProcedure
		.input(
			z.object({
				groupId: z.string().min(1),
				tenantId: tenantIdOpcional,
				participantes: participantesSchema,
				acao: acaoParticipanteSchema,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			const resultados = await comServico(() =>
				servico.atualizarParticipantesGrupo(
					grupo.deviceId,
					grupo.jid,
					input.participantes,
					acaoBaileys(input.acao),
				),
			);
			// Atualiza a cópia local com a lista real; se falhar, o resultado
			// da ação continua válido e a tela avisa para sincronizar.
			let sincronizado = true;
			try {
				const atualizado = await servico.obterGrupo(grupo.deviceId, grupo.jid);
				await persistirGrupo(ctx.db, grupo.deviceId, atualizado, {
					reconciliarParticipantes: true,
				});
			} catch {
				sincronizado = false;
			}
			return { resultados, sincronizado };
		}),

	pedidosEntrada: protectedProcedure
		.input(z.object({ groupId: z.string().min(1), tenantId: tenantIdOpcional }))
		.query(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			return comServico(() =>
				servico.pedidosEntradaGrupo(grupo.deviceId, grupo.jid),
			);
		}),

	responderPedidosEntrada: protectedProcedure
		.input(
			z.object({
				groupId: z.string().min(1),
				tenantId: tenantIdOpcional,
				participantes: participantesSchema,
				acao: z.enum(["aprovar", "rejeitar"]),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			const resultados = await comServico(() =>
				servico.responderPedidosEntradaGrupo(
					grupo.deviceId,
					grupo.jid,
					input.participantes,
					input.acao === "aprovar" ? "approve" : "reject",
				),
			);
			return { resultados };
		}),

	enviarMensagem: protectedProcedure
		.input(
			z.object({
				groupId: z.string().min(1),
				tenantId: tenantIdOpcional,
				texto: z.string().trim().min(1).max(4096),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			return comServico(() =>
				servico.enviarTextoGrupo(grupo.deviceId, grupo.jid, input.texto),
			);
		}),

	/** Sincroniza este grupo agora (sem fila) e devolve os dados atualizados. */
	sincronizarAgora: protectedProcedure
		.input(z.object({ groupId: z.string().min(1), tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			const atualizado = await comServico(() =>
				servico.obterGrupo(grupo.deviceId, grupo.jid),
			);
			await persistirGrupo(ctx.db, grupo.deviceId, atualizado, {
				reconciliarParticipantes: true,
			});
			return atualizado;
		}),

	/** Sincronização completa de grupos + comunidades do dispositivo. */
	sincronizarTudo: protectedProcedure
		.input(
			z.object({
				deviceId: z.string().min(1),
				tenantId: tenantIdOpcional,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await exigirDeviceBaileys(
				ctx.db,
				ctx.session.user.id,
				input.deviceId,
				input.tenantId,
			);
			const dados = await comServico(() =>
				servico.sincronizarTudo(input.deviceId),
			);
			const contagens = await persistirSincronizacaoCompleta(
				ctx.db,
				input.deviceId,
				dados,
			);
			return { sucesso: true, ...contagens };
		}),
});
