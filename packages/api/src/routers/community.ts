import { TRPCError } from "@trpc/server";
import { device } from "@whatsapp-flow/db/schema/device";
import {
	whatsappComunidade,
	whatsappComunidadeParticipante,
	whatsappComunidadeSubgrupo,
} from "@whatsapp-flow/db/schema/grupos-comunidades";
import { linkConvite } from "@whatsapp-flow/whatsapp";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
	atualizarMetaGrupo,
	persistirComunidade,
	persistirGrupo,
	persistirSincronizacaoCompleta,
} from "../grupos/persistencia-grupos-comunidades";
import {
	acaoBaileys,
	acaoParticipanteSchema,
	comServico,
	configuracoesSchema,
	exigirComunidadeBaileys,
	exigirComunidadeDoUsuario,
	exigirDeviceBaileys,
	exigirGrupoBaileys,
	MENSAGEM_META_SEM_GRUPOS,
	participantesSchema,
	servicoGruposComunidades,
	tenantIdOpcional,
} from "../grupos/router-ajuda";
import { protectedProcedure, router } from "../index";

const servico = servicoGruposComunidades;
const comunidadeId = z.string().min(1);

/**
 * Comunidades do WhatsApp (Frente A). Só Baileys/QR: a API oficial da Meta
 * não suporta comunidades. A lista/detalhe leem do banco (última
 * sincronização); as ações falam com o WhatsApp pelo serviço mockável em
 * packages/whatsapp/src/group-community-service.ts.
 */
export const communityRouter = router({
	list: protectedProcedure
		.input(
			z.object({
				deviceId: z.string().optional(),
				tenantId: tenantIdOpcional,
				limit: z.number().min(1).max(100).default(50),
			}),
		)
		.query(async ({ ctx, input }) => {
			const condicoes = [eq(device.userId, ctx.session.user.id)];
			if (input.tenantId) condicoes.push(eq(device.tenantId, input.tenantId));
			if (input.deviceId)
				condicoes.push(eq(whatsappComunidade.deviceId, input.deviceId));
			const comunidades = await ctx.db
				.select({
					id: whatsappComunidade.id,
					deviceId: whatsappComunidade.deviceId,
					jid: whatsappComunidade.jid,
					nome: whatsappComunidade.nome,
					descricao: whatsappComunidade.descricao,
					donoJid: whatsappComunidade.donoJid,
					totalParticipantes: whatsappComunidade.totalParticipantes,
					grupoAvisosJid: whatsappComunidade.grupoAvisosJid,
					ehMembro: whatsappComunidade.ehMembro,
					updatedAt: whatsappComunidade.updatedAt,
					provider: device.provider,
				})
				.from(whatsappComunidade)
				.innerJoin(device, eq(whatsappComunidade.deviceId, device.id))
				.where(and(...condicoes))
				.orderBy(desc(whatsappComunidade.updatedAt))
				.limit(input.limit);
			if (comunidades.length === 0) return [];
			const subgrupos = await ctx.db
				.select()
				.from(whatsappComunidadeSubgrupo)
				.where(
					inArray(
						whatsappComunidadeSubgrupo.comunidadeId,
						comunidades.map((c) => c.id),
					),
				)
				.orderBy(asc(whatsappComunidadeSubgrupo.nome));
			return comunidades.map((comunidade) => ({
				...comunidade,
				subgrupos: subgrupos.filter(
					(sub) => sub.comunidadeId === comunidade.id,
				),
				suportaGestao: comunidade.provider === "baileys",
				avisoProvedor:
					comunidade.provider === "baileys" ? null : MENSAGEM_META_SEM_GRUPOS,
			}));
		}),

	detalhe: protectedProcedure
		.input(z.object({ communityId: comunidadeId, tenantId: tenantIdOpcional }))
		.query(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeDoUsuario(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			const [linha] = await ctx.db
				.select()
				.from(whatsappComunidade)
				.where(eq(whatsappComunidade.id, comunidade.id))
				.limit(1);
			const subgrupos = await ctx.db
				.select()
				.from(whatsappComunidadeSubgrupo)
				.where(eq(whatsappComunidadeSubgrupo.comunidadeId, comunidade.id))
				.orderBy(asc(whatsappComunidadeSubgrupo.nome));
			const participantes = await ctx.db
				.select()
				.from(whatsappComunidadeParticipante)
				.where(eq(whatsappComunidadeParticipante.comunidadeId, comunidade.id))
				.orderBy(asc(whatsappComunidadeParticipante.nome));
			return {
				...linha,
				provider: comunidade.provider,
				subgrupos,
				participantes,
				linkConvite: linha?.codigoConvite
					? linkConvite(linha.codigoConvite)
					: null,
				suportaGestao: comunidade.provider === "baileys",
				avisoProvedor:
					comunidade.provider === "baileys" ? null : MENSAGEM_META_SEM_GRUPOS,
			};
		}),

	criar: protectedProcedure
		.input(
			z.object({
				deviceId: z.string().min(1),
				tenantId: tenantIdOpcional,
				nome: z.string().trim().min(1).max(100),
				descricao: z.string().trim().max(512).optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await exigirDeviceBaileys(
				ctx.db,
				ctx.session.user.id,
				input.deviceId,
				input.tenantId,
			);
			const comunidade = await comServico(() =>
				servico.criarComunidade(input.deviceId, {
					nome: input.nome,
					descricao: input.descricao,
				}),
			);
			const id = await persistirComunidade(ctx.db, input.deviceId, comunidade);
			return { id, ...comunidade };
		}),

	sair: protectedProcedure
		.input(z.object({ communityId: comunidadeId, tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			await comServico(() =>
				servico.sairDaComunidade(comunidade.deviceId, comunidade.jid),
			);
			await ctx.db
				.update(whatsappComunidade)
				.set({ ehMembro: false, updatedAt: new Date() })
				.where(eq(whatsappComunidade.id, comunidade.id));
			return { sucesso: true };
		}),

	atualizar: protectedProcedure
		.input(
			z.object({
				communityId: comunidadeId,
				tenantId: tenantIdOpcional,
				nome: z.string().trim().min(1).max(100).optional(),
				descricao: z.string().trim().max(512).optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			await comServico(() =>
				servico.atualizarComunidade(comunidade.deviceId, comunidade.jid, {
					nome: input.nome,
					descricao: input.descricao,
				}),
			);
			await ctx.db
				.update(whatsappComunidade)
				.set({
					...(input.nome !== undefined ? { nome: input.nome } : {}),
					...(input.descricao !== undefined
						? { descricao: input.descricao || null }
						: {}),
					updatedAt: new Date(),
				})
				.where(eq(whatsappComunidade.id, comunidade.id));
			return { sucesso: true };
		}),

	atualizarFoto: protectedProcedure
		.input(
			z
				.object({
					communityId: comunidadeId,
					tenantId: tenantIdOpcional,
					fotoUrl: z.string().url().max(2048).optional(),
					fotoBase64: z.string().min(1).max(7_000_000).optional(),
				})
				.refine(
					(input) => Boolean(input.fotoUrl) !== Boolean(input.fotoBase64),
					"Envie a foto por endereço https:// ou por arquivo, um dos dois.",
				),
		)
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			// A foto da comunidade usa o mesmo updateProfilePicture do grupo
			// (o JID da comunidade também é @g.us).
			await comServico(() =>
				servico.atualizarFotoGrupo(
					comunidade.deviceId,
					comunidade.jid,
					input.fotoUrl
						? { url: input.fotoUrl }
						: { base64: input.fotoBase64 as string },
				),
			);
			await atualizarMetaGrupo(ctx.db, comunidade.deviceId, comunidade.jid, {
				fotoUrl: input.fotoUrl ?? null,
			});
			return { sucesso: true };
		}),

	removerFoto: protectedProcedure
		.input(z.object({ communityId: comunidadeId, tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			await comServico(() =>
				servico.removerFotoGrupo(comunidade.deviceId, comunidade.jid),
			);
			await atualizarMetaGrupo(ctx.db, comunidade.deviceId, comunidade.jid, {
				fotoUrl: null,
			});
			return { sucesso: true };
		}),

	configurar: protectedProcedure
		.input(
			z.object({
				communityId: comunidadeId,
				tenantId: tenantIdOpcional,
				configuracoes: configuracoesSchema,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			await comServico(() =>
				servico.configurarComunidade(
					comunidade.deviceId,
					comunidade.jid,
					input.configuracoes,
				),
			);
			await ctx.db
				.update(whatsappComunidade)
				.set({ ...input.configuracoes, updatedAt: new Date() })
				.where(eq(whatsappComunidade.id, comunidade.id));
			await atualizarMetaGrupo(
				ctx.db,
				comunidade.deviceId,
				comunidade.jid,
				input.configuracoes,
			);
			return { sucesso: true, configuracoes: input.configuracoes };
		}),

	convite: protectedProcedure
		.input(z.object({ communityId: comunidadeId, tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			const convite = await comServico(() =>
				servico.conviteComunidade(comunidade.deviceId, comunidade.jid),
			);
			await ctx.db
				.update(whatsappComunidade)
				.set({ codigoConvite: convite.codigo, updatedAt: new Date() })
				.where(eq(whatsappComunidade.id, comunidade.id));
			return convite;
		}),

	redefinirConvite: protectedProcedure
		.input(z.object({ communityId: comunidadeId, tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			const convite = await comServico(() =>
				servico.redefinirConviteComunidade(comunidade.deviceId, comunidade.jid),
			);
			await ctx.db
				.update(whatsappComunidade)
				.set({ codigoConvite: convite.codigo, updatedAt: new Date() })
				.where(eq(whatsappComunidade.id, comunidade.id));
			return convite;
		}),

	participantesAtualizar: protectedProcedure
		.input(
			z.object({
				communityId: comunidadeId,
				tenantId: tenantIdOpcional,
				participantes: participantesSchema,
				acao: acaoParticipanteSchema,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			const resultados = await comServico(() =>
				servico.atualizarParticipantesComunidade(
					comunidade.deviceId,
					comunidade.jid,
					input.participantes,
					acaoBaileys(input.acao),
				),
			);
			let sincronizado = true;
			try {
				const atualizada = await servico.obterComunidade(
					comunidade.deviceId,
					comunidade.jid,
				);
				await persistirComunidade(ctx.db, comunidade.deviceId, atualizada);
			} catch {
				sincronizado = false;
			}
			return { resultados, sincronizado };
		}),

	criarSubgrupo: protectedProcedure
		.input(
			z.object({
				communityId: comunidadeId,
				tenantId: tenantIdOpcional,
				nome: z.string().trim().min(1).max(100),
				participantes: z.array(z.string().min(3).max(64)).max(512),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			const subgrupo = await comServico(() =>
				servico.criarSubgrupo(comunidade.deviceId, comunidade.jid, {
					nome: input.nome,
					participantes: input.participantes,
				}),
			);
			const groupId = await persistirGrupo(
				ctx.db,
				comunidade.deviceId,
				{ ...subgrupo, comunidadePaiJid: comunidade.jid },
				{ fonte: "manual", reconciliarParticipantes: true },
			);
			// Recarrega a comunidade para o subgrupo entrar na lista vinculada.
			try {
				const atualizada = await servico.obterComunidade(
					comunidade.deviceId,
					comunidade.jid,
				);
				await persistirComunidade(ctx.db, comunidade.deviceId, atualizada);
			} catch {
				await ctx.db
					.insert(whatsappComunidadeSubgrupo)
					.values({
						id: crypto.randomUUID(),
						comunidadeId: comunidade.id,
						grupoJid: subgrupo.jid,
						nome: subgrupo.nome || subgrupo.jid,
						totalParticipantes: subgrupo.totalParticipantes,
						donoJid: subgrupo.donoJid ?? null,
						ehGrupoAvisos: false,
					})
					.onConflictDoNothing();
			}
			return { groupId, ...subgrupo };
		}),

	vincularGrupo: protectedProcedure
		.input(
			z.object({
				communityId: comunidadeId,
				groupId: z.string().min(1),
				tenantId: tenantIdOpcional,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			const grupo = await exigirGrupoBaileys(
				ctx.db,
				ctx.session.user.id,
				input.groupId,
				input.tenantId,
			);
			if (grupo.deviceId !== comunidade.deviceId) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						"O grupo e a comunidade precisam ser do mesmo dispositivo WhatsApp.",
				});
			}
			await comServico(() =>
				servico.vincularGrupo(comunidade.deviceId, comunidade.jid, grupo.jid),
			);
			await atualizarMetaGrupo(ctx.db, grupo.deviceId, grupo.jid, {
				comunidadePaiJid: comunidade.jid,
			});
			try {
				const atualizada = await servico.obterComunidade(
					comunidade.deviceId,
					comunidade.jid,
				);
				await persistirComunidade(ctx.db, comunidade.deviceId, atualizada);
			} catch {
				// Vínculo feito no WhatsApp; a lista local atualiza na sincronização.
			}
			return { sucesso: true };
		}),

	desvincularGrupo: protectedProcedure
		.input(
			z.object({
				communityId: comunidadeId,
				grupoJid: z.string().min(1),
				tenantId: tenantIdOpcional,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			await comServico(() =>
				servico.desvincularGrupo(
					comunidade.deviceId,
					comunidade.jid,
					input.grupoJid,
				),
			);
			await atualizarMetaGrupo(ctx.db, comunidade.deviceId, input.grupoJid, {
				comunidadePaiJid: null,
			});
			await ctx.db
				.delete(whatsappComunidadeSubgrupo)
				.where(
					and(
						eq(whatsappComunidadeSubgrupo.comunidadeId, comunidade.id),
						eq(whatsappComunidadeSubgrupo.grupoJid, input.grupoJid),
					),
				);
			return { sucesso: true };
		}),

	/** Mensagem no grupo de avisos da comunidade. */
	enviarAvisos: protectedProcedure
		.input(
			z.object({
				communityId: comunidadeId,
				tenantId: tenantIdOpcional,
				texto: z.string().trim().min(1).max(4096),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			const resultado = await comServico(() =>
				servico.enviarMensagemAvisos(
					comunidade.deviceId,
					comunidade.jid,
					input.texto,
					comunidade.grupoAvisosJid ?? undefined,
				),
			);
			if (resultado.grupoAvisosJid !== comunidade.grupoAvisosJid) {
				await ctx.db
					.update(whatsappComunidade)
					.set({
						grupoAvisosJid: resultado.grupoAvisosJid,
						updatedAt: new Date(),
					})
					.where(eq(whatsappComunidade.id, comunidade.id));
			}
			return resultado;
		}),

	/** Sincroniza esta comunidade agora (subgrupos, avisos, participantes). */
	sincronizarAgora: protectedProcedure
		.input(z.object({ communityId: comunidadeId, tenantId: tenantIdOpcional }))
		.mutation(async ({ ctx, input }) => {
			const comunidade = await exigirComunidadeBaileys(
				ctx.db,
				ctx.session.user.id,
				input.communityId,
				input.tenantId,
			);
			const atualizada = await comServico(() =>
				servico.obterComunidade(comunidade.deviceId, comunidade.jid),
			);
			await persistirComunidade(ctx.db, comunidade.deviceId, atualizada);
			return atualizada;
		}),

	/** Sincronização completa de grupos + comunidades do dispositivo. */
	sincronizarTudo: protectedProcedure
		.input(
			z.object({ deviceId: z.string().min(1), tenantId: tenantIdOpcional }),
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
