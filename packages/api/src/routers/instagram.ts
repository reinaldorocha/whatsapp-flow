import { TRPCError } from "@trpc/server";
import { contact, contactTag, tag } from "@whatsapp-flow/db/schema/contact";
import { flow } from "@whatsapp-flow/db/schema/device";
import {
	instagramAccount,
	instagramContact,
	instagramEvent,
} from "@whatsapp-flow/db/schema/instagram";
import { env } from "@whatsapp-flow/env/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { requireTenantMembership } from "../authorization/tenant-access";
import { protectedProcedure, router } from "../index";
import {
	createInstagramClientFromEnv,
	createInstagramStore,
	decryptInstagramToken,
	refreshInstagramAccountToken,
} from "../instagram/service";

/**
 * Tela do Instagram: contas conectadas, automações (fluxos IG), contatos,
 * eventos recentes e vínculo com contato unificado. Conectar/desconectar
 * passa pelas rotas HTTP de OAuth em apps/server.
 */

async function requireOwner(
	db: Parameters<typeof requireTenantMembership>[0],
	tenantId: string,
	userId: string,
) {
	const membership = await requireTenantMembership(db, tenantId, userId);
	if (membership.role !== "owner") {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Só o dono da organização pode alterar o Instagram",
		});
	}
	return membership;
}

export const instagramRouter = router({
	/** Estado da configuração do servidor (sem expor segredos). */
	status: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const serverBase = env.AUTH_URL.replace(/\/$/, "");
			return {
				configurado: Boolean(env.INSTAGRAM_APP_ID && env.INSTAGRAM_APP_SECRET),
				webhookUrl: `${serverBase}/api/instagram/webhook`,
				redirectUri:
					env.INSTAGRAM_REDIRECT_URI ??
					`${serverBase}/api/instagram/oauth/callback`,
				verifyTokenConfigurado: Boolean(env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN),
			};
		}),

	listAccounts: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			return ctx.db
				.select({
					id: instagramAccount.id,
					deviceId: instagramAccount.deviceId,
					igUserId: instagramAccount.igUserId,
					username: instagramAccount.username,
					name: instagramAccount.name,
					profilePictureUrl: instagramAccount.profilePictureUrl,
					status: instagramAccount.status,
					isActive: instagramAccount.isActive,
					tokenExpiresAt: instagramAccount.tokenExpiresAt,
					lastTokenRefreshAt: instagramAccount.lastTokenRefreshAt,
					webhookSubscribedAt: instagramAccount.webhookSubscribedAt,
					lastError: instagramAccount.lastError,
					createdAt: instagramAccount.createdAt,
				})
				.from(instagramAccount)
				.where(eq(instagramAccount.tenantId, input.tenantId))
				.orderBy(desc(instagramAccount.createdAt));
		}),

	disconnect: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), accountId: z.string().min(1) }),
		)
		.mutation(async ({ ctx, input }) => {
			await requireOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const [account] = await ctx.db
				.select({ id: instagramAccount.id })
				.from(instagramAccount)
				.where(
					and(
						eq(instagramAccount.id, input.accountId),
						eq(instagramAccount.tenantId, input.tenantId),
					),
				)
				.limit(1);
			if (!account) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Conta do Instagram não encontrada nesta organização",
				});
			}
			await createInstagramStore(ctx.db).disconnectAccount(account.id);
			return { ok: true };
		}),

	refreshToken: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), accountId: z.string().min(1) }),
		)
		.mutation(async ({ ctx, input }) => {
			await requireOwner(ctx.db, input.tenantId, ctx.session.user.id);
			const store = createInstagramStore(ctx.db);
			const account = await store.findAccountById(input.accountId);
			if (!account || account.tenantId !== input.tenantId) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Conta do Instagram não encontrada nesta organização",
				});
			}
			try {
				const ok = await refreshInstagramAccountToken({
					store,
					client: createInstagramClientFromEnv(),
					account,
				});
				if (!ok) throw new Error("Token indisponível para renovação");
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error
							? `Não foi possível renovar o token: ${error.message}`
							: "Não foi possível renovar o token",
				});
			}
			return { ok: true };
		}),

	/**
	 * Mídias da conta (posts/reels/stories) para o seletor do gatilho.
	 * Aceita o dispositivo do fluxo (device-sombra) ou a conta. Sem conta
	 * conectada, devolve lista vazia com o motivo — a UI mantém o campo
	 * manual de ID.
	 */
	listMedia: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				deviceId: z.string().min(1).nullable().optional(),
				accountId: z.string().min(1).nullable().optional(),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const conditions = [eq(instagramAccount.tenantId, input.tenantId)];
			if (input.accountId) {
				conditions.push(eq(instagramAccount.id, input.accountId));
			} else if (input.deviceId) {
				conditions.push(eq(instagramAccount.deviceId, input.deviceId));
			} else {
				return {
					conectado: false,
					username: null,
					midias: [],
					erro: "Vincule o fluxo à conta do Instagram para listar as mídias",
				};
			}
			const [account] = await ctx.db
				.select()
				.from(instagramAccount)
				.where(and(...conditions))
				.limit(1);
			if (!account || !account.isActive) {
				return {
					conectado: false,
					username: account?.username ?? null,
					midias: [],
					erro: "Conta do Instagram não conectada neste fluxo",
				};
			}
			const accessToken = decryptInstagramToken(account);
			if (!accessToken) {
				return {
					conectado: false,
					username: account.username,
					midias: [],
					erro: "Token da conta indisponível; reconecte o Instagram",
				};
			}
			try {
				const midias = await createInstagramClientFromEnv().listMedia({
					igUserId: account.igUserId,
					accessToken,
				});
				return {
					conectado: true,
					username: account.username,
					midias,
					erro: null,
				};
			} catch (error) {
				return {
					conectado: true,
					username: account.username,
					midias: [],
					erro:
						error instanceof Error
							? error.message
							: "Não consegui carregar posts, reels e stories",
				};
			}
		}),

	/** Automações = fluxos com gatilho do Instagram da conta. */
	listAutomations: protectedProcedure
		.input(
			z.object({ tenantId: z.string().min(1), accountId: z.string().min(1) }),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const [account] = await ctx.db
				.select({ deviceId: instagramAccount.deviceId })
				.from(instagramAccount)
				.where(
					and(
						eq(instagramAccount.id, input.accountId),
						eq(instagramAccount.tenantId, input.tenantId),
					),
				)
				.limit(1);
			if (!account) return [];
			return ctx.db
				.select({
					id: flow.id,
					name: flow.name,
					status: flow.status,
					triggerConfig: flow.triggerConfig,
					updatedAt: flow.updatedAt,
				})
				.from(flow)
				.where(
					and(
						eq(flow.deviceId, account.deviceId),
						eq(flow.triggerType, "instagram"),
					),
				)
				.orderBy(desc(flow.updatedAt));
		}),

	listContacts: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				accountId: z.string().min(1),
				limit: z.number().int().min(1).max(200).default(50),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			const rows = await ctx.db
				.select({
					id: instagramContact.id,
					igsid: instagramContact.igsid,
					username: instagramContact.username,
					name: instagramContact.name,
					isFollower: instagramContact.isFollower,
					optOut: instagramContact.optOut,
					unifiedContactId: instagramContact.unifiedContactId,
					contactId: instagramContact.contactId,
					email: contact.email,
					phoneNumber: contact.phoneNumber,
					lastInteractionAt: instagramContact.lastInteractionAt,
				})
				.from(instagramContact)
				.innerJoin(
					instagramAccount,
					eq(instagramContact.accountId, instagramAccount.id),
				)
				.innerJoin(contact, eq(instagramContact.contactId, contact.id))
				.where(
					and(
						eq(instagramContact.accountId, input.accountId),
						eq(instagramAccount.tenantId, input.tenantId),
					),
				)
				.orderBy(desc(instagramContact.lastInteractionAt))
				.limit(input.limit);
			if (!rows.length) return [];
			const tagRows = await ctx.db
				.select({ contactId: contactTag.contactId, name: tag.name })
				.from(contactTag)
				.innerJoin(tag, eq(contactTag.tagId, tag.id))
				.where(
					inArray(
						contactTag.contactId,
						rows.map((row) => row.contactId),
					),
				);
			const tagsByContact = new Map<string, string[]>();
			for (const row of tagRows) {
				const list = tagsByContact.get(row.contactId) ?? [];
				list.push(row.name);
				tagsByContact.set(row.contactId, list);
			}
			return rows.map((row) => ({
				...row,
				tags: tagsByContact.get(row.contactId) ?? [],
			}));
		}),

	/** Vincula ao contato unificado por e-mail/telefone e funde as tags. */
	linkContact: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				instagramContactId: z.string().min(1),
				email: z.string().trim().optional(),
				phone: z.string().trim().optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireOwner(ctx.db, input.tenantId, ctx.session.user.id);
			if (!input.email && !input.phone) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Informe o e-mail ou o telefone do contato",
				});
			}
			const result = await createInstagramStore(ctx.db).linkUnifiedContact({
				instagramContactId: input.instagramContactId,
				tenantId: input.tenantId,
				email: input.email || null,
				phone: input.phone || null,
			});
			if (!result) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Nenhum contato com esse e-mail/telefone nesta organização",
				});
			}
			return result;
		}),

	recentEvents: protectedProcedure
		.input(
			z.object({
				tenantId: z.string().min(1),
				limit: z.number().int().min(1).max(100).default(20),
			}),
		)
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			return ctx.db
				.select({
					id: instagramEvent.id,
					eventType: instagramEvent.eventType,
					username: instagramEvent.username,
					text: instagramEvent.text,
					status: instagramEvent.status,
					resultDetail: instagramEvent.resultDetail,
					attempts: instagramEvent.attempts,
					createdAt: instagramEvent.createdAt,
					flowName: flow.name,
					accountUsername: instagramAccount.username,
				})
				.from(instagramEvent)
				.innerJoin(
					instagramAccount,
					eq(instagramEvent.accountId, instagramAccount.id),
				)
				.leftJoin(flow, eq(instagramEvent.flowId, flow.id))
				.where(eq(instagramAccount.tenantId, input.tenantId))
				.orderBy(desc(instagramEvent.createdAt))
				.limit(input.limit);
		}),
});
