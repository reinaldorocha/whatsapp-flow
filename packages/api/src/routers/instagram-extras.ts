import { TRPCError } from "@trpc/server";
import { flow } from "@whatsapp-flow/db/schema/device";
import { instagramAccount } from "@whatsapp-flow/db/schema/instagram";
import {
	instagramPublication,
	instagramPublicPageSettings,
} from "@whatsapp-flow/db/schema/instagram-extras";
import { env } from "@whatsapp-flow/env/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { requireTenantMembership } from "../authorization/tenant-access";
import { enqueueJob } from "../engine/job-queue";
import { instagramPublicationJobIdempotencyKey } from "../engine/job-types";
import { protectedProcedure, router } from "../index";
import {
	buildClonedFlowValues,
	buildCopiedSettingsPatch,
} from "../instagram/copy-profile";
import { runInstagramDiagnostics } from "../instagram/diagnostics";
import { buildFlowExport, parseFlowImport } from "../instagram/flow-transfer";
import {
	processInstagramPublication,
	validatePublicationInput,
} from "../instagram/publishing";
import {
	requireInstagramAccount,
	requireInstagramOwner,
	requireInstagramToken,
} from "../instagram/router-helpers";
import {
	createInstagramClientFromEnv,
	decryptInstagramToken,
} from "../instagram/service";
import {
	loadInstagramSettings,
	normalizeIceBreakers,
	normalizeMenuItems,
	normalizeOptWords,
	parseRemoteIceBreakers,
	parseRemotePersistentMenu,
	publishMessengerProfile,
	removeMessengerProfile,
	saveInstagramSettings,
	setDefaultInstagramAccount,
} from "../instagram/settings";
import {
	buildInstagramTemplate,
	listInstagramTemplates,
} from "../instagram/templates";
import { validateFlowGraph } from "./flow";

/**
 * Frente Instagram: configurações da conta (fluxo padrão, opt-in/opt-out,
 * menu persistente e ice breakers), diagnóstico, modelos prontos,
 * exportar/importar fluxo, publicação de conteúdo e páginas públicas.
 * Arquivo novo para minimizar conflito com as outras frentes.
 */

const menuItemInput = z.object({
	title: z.string().trim().min(1).max(30),
	type: z.enum(["postback", "web_url"]),
	payload: z.string().trim().max(1000).optional(),
	url: z.string().trim().max(2000).optional(),
});
const iceBreakerInput = z.object({
	question: z.string().trim().min(1).max(80),
	payload: z.string().trim().min(1).max(1000),
});

async function requireFlowInTenant(
	db: Parameters<typeof requireTenantMembership>[0],
	tenantId: string,
	flowId: string | null | undefined,
) {
	if (!flowId) return null;
	const [row] = await db
		.select({ id: flow.id, deviceId: flow.deviceId, status: flow.status })
		.from(flow)
		.where(and(eq(flow.id, flowId), eq(flow.tenantId, tenantId)))
		.limit(1);
	if (!row) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Fluxo não encontrado nesta organização",
		});
	}
	return row;
}

export const instagramExtrasRouter = router({
	/** Configurações da conta (fluxo padrão, opt, menu, ice breakers). */
	getSettings: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), accountId: z.string().min(1) }),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			return loadInstagramSettings(ctx.db, account.id);
		}),

	updateSettings: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				channelActive: z.boolean().optional(),
				isDefault: z.boolean().optional(),
				defaultFlowId: z.string().min(1).nullable().optional(),
				defaultFlowEnabled: z.boolean().optional(),
				optInFlowId: z.string().min(1).nullable().optional(),
				optOutFlowId: z.string().min(1).nullable().optional(),
				optOutWords: z.array(z.string()).max(30).optional(),
				optInWords: z.array(z.string()).max(30).optional(),
				useDefaultOptWords: z.boolean().optional(),
				optOutReply: z.string().max(1000).nullable().optional(),
				optInReply: z.string().max(1000).nullable().optional(),
				persistentMenu: z.array(menuItemInput).max(5).optional(),
				iceBreakers: z.array(iceBreakerInput).max(4).optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			for (const flowId of [
				input.defaultFlowId,
				input.optInFlowId,
				input.optOutFlowId,
			]) {
				const flowRow = await requireFlowInTenant(
					ctx.db,
					input.tenantId,
					flowId,
				);
				if (flowRow && flowRow.deviceId !== account.deviceId) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message:
							"O fluxo escolhido precisa estar publicado nesta conta do Instagram",
					});
				}
			}
			if (input.isDefault) {
				const accounts = await ctx.db
					.select({ id: instagramAccount.id })
					.from(instagramAccount)
					.where(eq(instagramAccount.tenantId, input.tenantId));
				await setDefaultInstagramAccount(
					ctx.db,
					accounts.map((a) => a.id),
					account.id,
				);
			}
			return saveInstagramSettings(ctx.db, account.id, {
				channelActive: input.channelActive,
				...(input.isDefault === false ? { isDefault: false } : {}),
				defaultFlowId: input.defaultFlowId,
				defaultFlowEnabled: input.defaultFlowEnabled,
				optInFlowId: input.optInFlowId,
				optOutFlowId: input.optOutFlowId,
				optOutWords:
					input.optOutWords !== undefined
						? normalizeOptWords(input.optOutWords)
						: undefined,
				optInWords:
					input.optInWords !== undefined
						? normalizeOptWords(input.optInWords)
						: undefined,
				useDefaultOptWords: input.useDefaultOptWords,
				optOutReply: input.optOutReply,
				optInReply: input.optInReply,
				persistentMenu:
					input.persistentMenu !== undefined
						? normalizeMenuItems(input.persistentMenu)
						: undefined,
				iceBreakers:
					input.iceBreakers !== undefined
						? normalizeIceBreakers(input.iceBreakers)
						: undefined,
			});
		}),

	publishMenu: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				kind: z.enum(["menu", "ice-breakers"]),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			try {
				return await publishMessengerProfile({
					db: ctx.db,
					client: createInstagramClientFromEnv(),
					account,
					accessToken: requireInstagramToken(account),
					kind: input.kind,
				});
			} catch (error) {
				if (error instanceof TRPCError) throw error;
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error
							? error.message
							: "Não foi possível publicar na Meta",
				});
			}
		}),

	removeMenu: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				kind: z.enum(["menu", "ice-breakers"]),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			try {
				return await removeMessengerProfile({
					db: ctx.db,
					client: createInstagramClientFromEnv(),
					account,
					accessToken: requireInstagramToken(account),
					kind: input.kind,
				});
			} catch (error) {
				if (error instanceof TRPCError) throw error;
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error
							? error.message
							: "Não foi possível remover na Meta",
				});
			}
		}),

	/**
	 * Busca o menu/ice breakers já publicados na Meta para preencher o
	 * rascunho (paridade UaiFlow "Buscar atual"). Não salva: a tela mostra
	 * e a pessoa salva/publica quando quiser.
	 */
	loadMenuFromMeta: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				kind: z.enum(["menu", "ice-breakers"]),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			try {
				const data = await createInstagramClientFromEnv().getMessengerProfile({
					igUserId: account.igUserId,
					accessToken: requireInstagramToken(account),
					fields: input.kind === "menu" ? "persistent_menu" : "ice_breakers",
				});
				return input.kind === "menu"
					? { persistentMenu: parseRemotePersistentMenu(data) }
					: { iceBreakers: parseRemoteIceBreakers(data) };
			} catch (error) {
				if (error instanceof TRPCError) throw error;
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error
							? error.message
							: "Não foi possível buscar a configuração atual da Meta",
				});
			}
		}),

	/**
	 * Copia a configuração de outra conta conectada para esta (paridade
	 * UaiFlow "Usar outro perfil como modelo"): fluxo padrão, opt-in/out,
	 * menu e ice breakers; com includeFlows, duplica os fluxos da origem
	 * em rascunho nesta conta e remapeia os ids. Sem duplicar fluxos, os
	 * fluxos de sistema copiados são limpos (apontavam para a outra conta).
	 */
	copySettings: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				sourceAccountId: z.string().min(1),
				includeFlows: z.boolean().default(true),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			if (input.sourceAccountId === input.accountId) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Escolha contas diferentes para copiar as configurações",
				});
			}
			const target = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			const source = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.sourceAccountId,
			);
			const sourceSettings = await loadInstagramSettings(ctx.db, source.id);
			const idMap = new Map<string, string>();
			if (input.includeFlows) {
				const sourceFlows = await ctx.db
					.select()
					.from(flow)
					.where(
						and(
							eq(flow.deviceId, source.deviceId),
							eq(flow.tenantId, input.tenantId),
							eq(flow.triggerType, "instagram"),
						),
					);
				for (const sourceFlow of sourceFlows) {
					idMap.set(sourceFlow.id, crypto.randomUUID());
				}
				for (const sourceFlow of sourceFlows) {
					await ctx.db.insert(flow).values(
						buildClonedFlowValues({
							source: sourceFlow,
							newId: idMap.get(sourceFlow.id) as string,
							userId: ctx.session.user.id,
							tenantId: input.tenantId,
							deviceId: target.deviceId,
							idMap,
						}),
					);
				}
			}
			const settings = await saveInstagramSettings(
				ctx.db,
				target.id,
				buildCopiedSettingsPatch(sourceSettings, idMap),
			);
			return { clonedFlows: idMap.size, settings };
		}),

	/** Diagnóstico de um clique: token, perfil, mídia, webhook, menu. */
	diagnostics: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), accountId: z.string().min(1) }),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			return runInstagramDiagnostics({
				client: createInstagramClientFromEnv(),
				account,
				accessToken: account.isActive ? decryptInstagramToken(account) : null,
				serverConfigured: Boolean(
					env.INSTAGRAM_APP_ID && env.INSTAGRAM_APP_SECRET,
				),
				webhookUrl: `${env.AUTH_URL.replace(/\/$/, "")}/api/instagram/webhook`,
			});
		}),

	/** Galeria de modelos prontos de automação. */
	listTemplates: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			return listInstagramTemplates();
		}),

	/** Cria fluxo em rascunho a partir do modelo, já na conta escolhida. */
	createFromTemplate: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				templateId: z.string().min(1),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			const built = buildInstagramTemplate(input.templateId);
			if (!built) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Modelo de automação não encontrado",
				});
			}
			const graphError = validateFlowGraph(
				built.nodes as never,
				built.edges as never,
			);
			if (graphError) {
				throw new TRPCError({
					code: "INTERNAL_SERVER_ERROR",
					message: `Modelo inválido: ${graphError}`,
				});
			}
			const id = crypto.randomUUID();
			const [created] = await ctx.db
				.insert(flow)
				.values({
					id,
					userId: ctx.session.user.id,
					tenantId: input.tenantId,
					deviceId: account.deviceId,
					name: built.nome,
					description: built.descricao,
					nodes: built.nodes,
					edges: built.edges,
					triggerType: "instagram",
					triggerConfig: built.triggerConfig,
					status: "draft",
				})
				.returning({ id: flow.id, name: flow.name });
			return created;
		}),

	/** Exporta o fluxo em JSON (formato do CRM, sem segredos). */
	exportFlow: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1), flowId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const [row] = await ctx.db
				.select()
				.from(flow)
				.where(
					and(eq(flow.id, input.flowId), eq(flow.tenantId, input.tenantId)),
				)
				.limit(1);
			if (!row) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Fluxo não encontrado nesta organização",
				});
			}
			const exported = buildFlowExport(row);
			return {
				fileName: `${row.name.replace(/[^\p{L}\p{N}-]+/gu, "-").replace(/^-+|-+$/g, "") || "fluxo"}.json`,
				json: JSON.stringify(exported, null, 2),
			};
		}),

	/** Importa fluxo do JSON exportado; nasce em rascunho, sem dispositivo. */
	importFlow: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1), json: z.string().min(2) }))
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const parsed = parseFlowImport(input.json, (nodes, edges) =>
				validateFlowGraph(nodes as never, edges as never),
			);
			if (!parsed.ok) {
				throw new TRPCError({ code: "BAD_REQUEST", message: parsed.erro });
			}
			const id = crypto.randomUUID();
			const [created] = await ctx.db
				.insert(flow)
				.values({
					id,
					userId: ctx.session.user.id,
					tenantId: input.tenantId,
					deviceId: null,
					name: parsed.nome,
					description: parsed.descricao,
					nodes: parsed.nodes,
					edges: parsed.edges,
					triggerType: parsed.triggerType as
						| "keyword"
						| "any_message"
						| "webhook"
						| "schedule"
						| "instagram",
					triggerConfig: parsed.triggerConfig,
					status: "draft",
				})
				.returning({ id: flow.id, name: flow.name });
			return { ...created, avisos: parsed.avisos };
		}),

	/** Publicações da conta (agendadas, publicadas, com erro). */
	listPublications: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				limit: z.number().int().min(1).max(100).default(30),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			await requireInstagramAccount(ctx.db, input.tenantId, input.accountId);
			return ctx.db
				.select()
				.from(instagramPublication)
				.where(
					and(
						eq(instagramPublication.tenantId, input.tenantId),
						eq(instagramPublication.accountId, input.accountId),
					),
				)
				.orderBy(desc(instagramPublication.createdAt))
				.limit(input.limit);
		}),

	/**
	 * Cria publicação: sem horário (ou horário passado) publica já pela
	 * fila; com horário futuro, agenda o job para aquele momento.
	 */
	createPublication: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				kind: z.enum([
					"feed",
					"reel",
					"story-imagem",
					"story-video",
					"carrossel",
				]),
				caption: z.string().max(2200).optional(),
				mediaItems: z
					.array(
						z.object({
							type: z.enum(["image", "video"]),
							url: z.string().min(1),
							coverUrl: z.string().optional(),
						}),
					)
					.min(1)
					.max(10),
				scheduledAt: z.string().datetime().nullable().optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const account = await requireInstagramAccount(
				ctx.db,
				input.tenantId,
				input.accountId,
			);
			requireInstagramToken(account);
			let validated: ReturnType<typeof validatePublicationInput>;
			try {
				validated = validatePublicationInput({
					kind: input.kind,
					mediaItems: input.mediaItems,
					caption: input.caption,
				});
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error ? error.message : "Publicação inválida",
				});
			}
			const scheduledAt = input.scheduledAt
				? new Date(input.scheduledAt)
				: new Date();
			const id = crypto.randomUUID();
			const [created] = await ctx.db
				.insert(instagramPublication)
				.values({
					id,
					tenantId: input.tenantId,
					accountId: account.id,
					kind: validated.kind,
					caption: input.caption?.trim() || null,
					mediaItems: validated.mediaItems,
					status: "agendada",
					scheduledAt,
					createdByUserId: ctx.session.user.id,
				})
				.returning();
			await enqueueJob(
				{
					kind: "instagram.publication",
					payload: { publicationId: id },
					idempotencyKey: instagramPublicationJobIdempotencyKey(id),
					runAt: scheduledAt,
				},
				ctx.db,
			);
			return created;
		}),

	cancelPublication: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				publicationId: z.string().min(1),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const [updated] = await ctx.db
				.update(instagramPublication)
				.set({ status: "cancelada", updatedAt: new Date() })
				.where(
					and(
						eq(instagramPublication.id, input.publicationId),
						eq(instagramPublication.tenantId, input.tenantId),
						eq(instagramPublication.status, "agendada"),
					),
				)
				.returning({ id: instagramPublication.id });
			if (!updated) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Só dá para cancelar publicação ainda agendada",
				});
			}
			return { ok: true };
		}),

	/** Tenta publicar agora uma publicação agendada ou com erro. */
	publishNow: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				publicationId: z.string().min(1),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const [row] = await ctx.db
				.select()
				.from(instagramPublication)
				.where(
					and(
						eq(instagramPublication.id, input.publicationId),
						eq(instagramPublication.tenantId, input.tenantId),
					),
				)
				.limit(1);
			if (!row) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Publicação não encontrada nesta organização",
				});
			}
			if (row.status === "erro" || row.status === "cancelada") {
				await ctx.db
					.update(instagramPublication)
					.set({ status: "agendada", error: null, updatedAt: new Date() })
					.where(eq(instagramPublication.id, row.id));
			}
			await processInstagramPublication({
				db: ctx.db,
				publicationId: row.id,
				client: createInstagramClientFromEnv(),
				decryptToken: decryptInstagramToken,
			});
			const [after] = await ctx.db
				.select()
				.from(instagramPublication)
				.where(eq(instagramPublication.id, row.id))
				.limit(1);
			return after;
		}),

	/** Nome/contato das páginas públicas de privacidade e exclusão. */
	getPublicPageSettings: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const [row] = await ctx.db
				.select()
				.from(instagramPublicPageSettings)
				.where(eq(instagramPublicPageSettings.tenantId, input.tenantId))
				.limit(1);
			const serverBase = env.AUTH_URL.replace(/\/$/, "");
			return {
				displayName: row?.displayName ?? null,
				contactEmail: row?.contactEmail ?? null,
				privacyExtra: row?.privacyExtra ?? null,
				privacyUrl: `${serverBase}/privacidade/${input.tenantId}`,
				dataDeletionUrl: `${serverBase}/exclusao-de-dados/${input.tenantId}`,
			};
		}),

	updatePublicPageSettings: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				displayName: z.string().trim().max(120).nullable().optional(),
				contactEmail: z
					.string()
					.trim()
					.email("E-mail de contato inválido")
					.nullable()
					.optional(),
				privacyExtra: z.string().max(5000).nullable().optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireInstagramOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const values = {
				tenantId: input.tenantId,
				displayName: input.displayName?.trim() || null,
				contactEmail: input.contactEmail?.trim() || null,
				privacyExtra: input.privacyExtra?.trim() || null,
			};
			const [saved] = await ctx.db
				.insert(instagramPublicPageSettings)
				.values({ id: crypto.randomUUID(), ...values })
				.onConflictDoUpdate({
					target: instagramPublicPageSettings.tenantId,
					set: { ...values, updatedAt: new Date() },
				})
				.returning();
			return saved;
		}),
});
