import { TRPCError } from "@trpc/server";
import { contact, contactTag, tag } from "@whatsapp-flow/db/schema/contact";
import { device, flow } from "@whatsapp-flow/db/schema/device";
import { inboxThread } from "@whatsapp-flow/db/schema/inbox";
import {
	connectionManager,
	derivePrivateIdentityKey,
	deriveThreadKey,
	toPhoneJid,
} from "@whatsapp-flow/whatsapp";
import {
	and,
	asc,
	desc,
	eq,
	ilike,
	inArray,
	isNull,
	like,
	or,
} from "drizzle-orm";
import { z } from "zod";
import { importContactsCsv, parseContactsCsv } from "../contacts/csv-import";
import { startDeviceResourceSync } from "../engine/device-resource-sync";
import { createTagStore } from "../engine/flow-node-actions";
import { protectedProcedure, router } from "../index";

function normalizeNumber(value: string) {
	return value.replace(/[^\d]/g, "");
}

async function requireDeviceOwnership(
	db: ReturnType<typeof import("@whatsapp-flow/db").createDb>,
	deviceId: string,
	userId: string,
) {
	const rows = await db
		.select({ id: device.id })
		.from(device)
		.where(and(eq(device.id, deviceId), eq(device.userId, userId)))
		.limit(1);
	if (!rows[0]) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Dispositivo não encontrado",
		});
	}
}

function triggerConfigReferencesTag(config: unknown, tagId: string) {
	if (!config || typeof config !== "object" || Array.isArray(config)) {
		return false;
	}
	const data = config as Record<string, unknown>;
	return [data.groupTagIds, data.senderTagIds].some(
		(value) => Array.isArray(value) && value.includes(tagId),
	);
}

async function requireOwnedTagIds(
	db: ReturnType<typeof import("@whatsapp-flow/db").createDb>,
	tagIds: string[],
	userId: string,
) {
	if (tagIds.length === 0) return;
	const rows = await db
		.select({ id: tag.id })
		.from(tag)
		.where(and(eq(tag.userId, userId), inArray(tag.id, tagIds)));
	if (rows.length !== tagIds.length) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Tag não encontrada" });
	}
}

export const contactRouter = router({
	list: protectedProcedure
		.input(
			z.object({
				deviceId: z.string().optional(),
				search: z.string().optional(),
				limit: z.number().min(1).max(100).default(50),
			}),
		)
		.query(async ({ ctx, input }) => {
			const conditions = [eq(device.userId, ctx.session.user.id)];
			if (input.deviceId) conditions.push(eq(contact.deviceId, input.deviceId));
			if (input.search?.trim()) {
				const q = `%${input.search.trim()}%`;
				const searchClause = or(
					ilike(contact.name, q),
					ilike(contact.pushName, q),
					ilike(contact.phoneNumber, q),
					ilike(contact.jid, q),
				);
				if (searchClause) conditions.push(searchClause);
			}

			const contacts = await ctx.db
				.select({
					id: contact.id,
					deviceId: contact.deviceId,
					jid: contact.jid,
					phoneNumber: contact.phoneNumber,
					email: contact.email,
					lid: contact.lid,
					name: contact.name,
					pushName: contact.pushName,
					isWaContact: contact.isWaContact,
					isBlocked: contact.isBlocked,
					source: contact.source,
					avatarUrl: contact.avatarUrl,
					updatedAt: contact.updatedAt,
				})
				.from(contact)
				.innerJoin(device, eq(contact.deviceId, device.id))
				.where(and(...conditions))
				.orderBy(desc(contact.updatedAt))
				.limit(input.limit);
			if (contacts.length === 0) return [];

			const tagRows = await ctx.db
				.select({
					contactId: contactTag.contactId,
					id: tag.id,
					name: tag.name,
				})
				.from(contactTag)
				.innerJoin(tag, eq(contactTag.tagId, tag.id))
				.where(
					and(
						inArray(
							contactTag.contactId,
							contacts.map((row) => row.id),
						),
						eq(tag.userId, ctx.session.user.id),
					),
				)
				.orderBy(asc(tag.name));
			const tagsByContactId = new Map<string, { id: string; name: string }[]>();
			for (const tagRow of tagRows) {
				const tags = tagsByContactId.get(tagRow.contactId) ?? [];
				tags.push({ id: tagRow.id, name: tagRow.name });
				tagsByContactId.set(tagRow.contactId, tags);
			}
			return contacts.map((row) => ({
				...row,
				tags: tagsByContactId.get(row.id) ?? [],
			}));
		}),

	listTags: protectedProcedure.query(async ({ ctx }) => {
		return ctx.db
			.select({ id: tag.id, name: tag.name })
			.from(tag)
			.where(eq(tag.userId, ctx.session.user.id))
			.orderBy(asc(tag.name));
	}),

	createTag: protectedProcedure
		.input(z.object({ name: z.string().trim().min(1).max(64) }))
		.mutation(async ({ ctx, input }) => {
			const [created] = await ctx.db
				.insert(tag)
				.values({
					id: crypto.randomUUID(),
					userId: ctx.session.user.id,
					name: input.name,
				})
				.returning({ id: tag.id, name: tag.name });
			return created;
		}),

	updateTag: protectedProcedure
		.input(
			z.object({
				id: z.string().min(1),
				name: z.string().trim().min(1).max(64),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const [updated] = await ctx.db
				.update(tag)
				.set({ name: input.name, updatedAt: new Date() })
				.where(and(eq(tag.id, input.id), eq(tag.userId, ctx.session.user.id)))
				.returning({ id: tag.id, name: tag.name });
			if (!updated) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Tag não encontrada",
				});
			}
			return updated;
		}),

	deleteTag: protectedProcedure
		.input(z.object({ id: z.string().min(1) }))
		.mutation(async ({ ctx, input }) => {
			const [ownedTag] = await ctx.db
				.select({ id: tag.id })
				.from(tag)
				.where(and(eq(tag.id, input.id), eq(tag.userId, ctx.session.user.id)))
				.limit(1);
			if (!ownedTag) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Tag não encontrada",
				});
			}

			const flows = await ctx.db
				.select({ triggerConfig: flow.triggerConfig })
				.from(flow);
			if (
				flows.some((row) =>
					triggerConfigReferencesTag(row.triggerConfig, input.id),
				)
			) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message: "A tag está em uso no gatilho de um fluxo",
				});
			}

			await ctx.db.delete(tag).where(eq(tag.id, input.id));
			return { success: true };
		}),

	setTags: protectedProcedure
		.input(
			z.object({
				contactId: z.string().min(1),
				tagIds: z.array(z.string().min(1)).max(100),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const tagIds = [...new Set(input.tagIds)];
			const [ownedContact] = await ctx.db
				.select({ id: contact.id })
				.from(contact)
				.innerJoin(device, eq(contact.deviceId, device.id))
				.where(
					and(
						eq(contact.id, input.contactId),
						eq(device.userId, ctx.session.user.id),
					),
				)
				.limit(1);
			if (!ownedContact) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Contato não encontrado",
				});
			}
			await requireOwnedTagIds(ctx.db, tagIds, ctx.session.user.id);
			await ctx.db
				.delete(contactTag)
				.where(eq(contactTag.contactId, input.contactId));
			if (tagIds.length > 0) {
				await ctx.db
					.insert(contactTag)
					.values(
						tagIds.map((tagId) => ({ contactId: input.contactId, tagId })),
					);
			}
			return { success: true };
		}),

	create: protectedProcedure
		.input(
			z.object({
				deviceId: z.string().min(1),
				phoneNumber: z.string().min(3),
				name: z.string().optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireDeviceOwnership(ctx.db, input.deviceId, ctx.session.user.id);
			const number = normalizeNumber(input.phoneNumber);
			const jid = toPhoneJid(number);
			const identityKey = derivePrivateIdentityKey({ jid, number });
			const [row] = await ctx.db
				.insert(contact)
				.values({
					id: crypto.randomUUID(),
					deviceId: input.deviceId,
					jid,
					identityKey,
					phoneNumber: number,
					name: input.name ?? null,
					source: "manual",
				})
				.onConflictDoUpdate({
					target: [contact.deviceId, contact.identityKey],
					set: {
						jid,
						phoneNumber: number,
						name: input.name ?? null,
						source: "manual",
						updatedAt: new Date(),
					},
				})
				.returning();
			return row;
		}),

	update: protectedProcedure
		.input(
			z.object({
				id: z.string().min(1),
				name: z.string().nullable().optional(),
				phoneNumber: z.string().optional(),
				isBlocked: z.boolean().optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const rows = await ctx.db
				.select({ id: contact.id })
				.from(contact)
				.innerJoin(device, eq(contact.deviceId, device.id))
				.where(
					and(eq(contact.id, input.id), eq(device.userId, ctx.session.user.id)),
				)
				.limit(1);
			if (!rows[0])
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Contato não encontrado",
				});

			const updates: Partial<typeof contact.$inferInsert> = {
				updatedAt: new Date(),
			};
			if (input.name !== undefined) updates.name = input.name;
			if (input.phoneNumber !== undefined) {
				updates.phoneNumber = normalizeNumber(input.phoneNumber);
				updates.jid = toPhoneJid(updates.phoneNumber);
				updates.identityKey = derivePrivateIdentityKey({
					jid: updates.jid,
					number: updates.phoneNumber,
				});
			}
			if (input.isBlocked !== undefined) updates.isBlocked = input.isBlocked;

			const [updated] = await ctx.db
				.update(contact)
				.set(updates)
				.where(eq(contact.id, input.id))
				.returning();
			return updated;
		}),

	dedupLidContacts: protectedProcedure
		.input(z.object({ deviceId: z.string().min(1) }))
		.mutation(async ({ ctx, input }) => {
			await requireDeviceOwnership(ctx.db, input.deviceId, ctx.session.user.id);

			const connection = connectionManager.getConnection(input.deviceId);
			if (!connection?.socket) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						"O dispositivo Baileys precisa estar conectado para resolver contatos LID",
				});
			}

			const lidRows = await ctx.db
				.select({
					id: contact.id,
					jid: contact.jid,
					lid: contact.lid,
				})
				.from(contact)
				.where(
					and(
						eq(contact.deviceId, input.deviceId),
						like(contact.jid, "%@lid"),
						isNull(contact.phoneNumber),
					),
				);

			const lidJids = [
				...new Set(
					lidRows
						.map((row) => row.lid ?? row.jid)
						.filter((jid) => jid.endsWith("@lid")),
				),
			];
			const mappings = lidJids.length
				? await connection.socket.signalRepository.lidMapping.getPNsForLIDs(
						lidJids,
					)
				: null;
			const pnByLid = new Map(
				(mappings ?? []).map((mapping) => [
					mapping.lid,
					toPhoneJid(mapping.pn),
				]),
			);

			let resolved = 0;
			let merged = 0;
			let updated = 0;
			const now = new Date();

			for (const row of lidRows) {
				const lid = row.lid ?? row.jid;
				const pnJid = pnByLid.get(lid);
				if (!pnJid) continue;

				resolved += 1;
				const phoneNumber = normalizeNumber(pnJid);
				const identityKey = derivePrivateIdentityKey({
					jid: pnJid,
					number: phoneNumber,
				});
				const threadKey = deriveThreadKey({
					chatType: "private",
					chatJid: pnJid,
					contactIdentityKey: identityKey,
				});
				const [existing] = await ctx.db
					.select({ id: contact.id })
					.from(contact)
					.where(
						and(
							eq(contact.deviceId, input.deviceId),
							or(
								eq(contact.identityKey, identityKey),
								eq(contact.jid, pnJid),
								eq(contact.phoneNumber, phoneNumber),
							),
						),
					)
					.limit(1);

				if (existing && existing.id !== row.id) {
					await ctx.db
						.update(inboxThread)
						.set({
							contactId: existing.id,
							threadKey,
							chatJid: pnJid,
							contactNumber: phoneNumber,
							updatedAt: now,
						})
						.where(eq(inboxThread.contactId, row.id));
					await ctx.db.delete(contact).where(eq(contact.id, row.id));
					merged += 1;
					continue;
				}

				await ctx.db
					.update(contact)
					.set({
						jid: pnJid,
						identityKey,
						phoneNumber,
						lid,
						updatedAt: now,
					})
					.where(eq(contact.id, row.id));
				await ctx.db
					.update(inboxThread)
					.set({
						threadKey,
						chatJid: pnJid,
						contactNumber: phoneNumber,
						updatedAt: now,
					})
					.where(eq(inboxThread.contactId, row.id));
				updated += 1;
			}

			return {
				processed: lidRows.length,
				resolved,
				merged,
				updated,
			};
		}),

	syncOne: protectedProcedure
		.input(
			z.object({
				id: z.string().min(1),
				mode: z.enum(["normal", "repair"]).default("normal"),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const [owned] = await ctx.db
				.select({
					deviceId: contact.deviceId,
					identityKey: contact.identityKey,
					provider: device.provider,
				})
				.from(contact)
				.innerJoin(device, eq(contact.deviceId, device.id))
				.where(
					and(eq(contact.id, input.id), eq(device.userId, ctx.session.user.id)),
				)
				.limit(1);
			if (!owned) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Contato não encontrado",
				});
			}
			if (
				owned.provider !== "baileys" ||
				connectionManager.getConnection(owned.deviceId)?.status !== "connected"
			) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message: "É preciso um dispositivo Baileys conectado",
				});
			}
			return startDeviceResourceSync({
				deviceId: owned.deviceId,
				requestedByUserId: ctx.session.user.id,
				resource: "contacts",
				scopeKey: owned.identityKey,
				mode: input.mode,
				db: ctx.db,
			});
		}),

	delete: protectedProcedure
		.input(z.object({ id: z.string().min(1) }))
		.mutation(async ({ ctx, input }) => {
			const rows = await ctx.db
				.select({ id: contact.id })
				.from(contact)
				.innerJoin(device, eq(contact.deviceId, device.id))
				.where(
					and(eq(contact.id, input.id), eq(device.userId, ctx.session.user.id)),
				)
				.limit(1);
			if (!rows[0])
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Contato não encontrado",
				});
			await ctx.db.delete(contact).where(eq(contact.id, input.id));
			return { success: true };
		}),

	/** Prévia da importação CSV: contagem e linhas com problema, sem gravar. */
	importCsvPreview: protectedProcedure
		.input(z.object({ csv: z.string().min(1).max(2_000_000) }))
		.mutation(async ({ input }) => {
			const parsed = parseContactsCsv(input.csv);
			return {
				totalLinhas: parsed.totalLinhas,
				validos: parsed.rows.length,
				duplicadasNoArquivo: parsed.duplicadasNoArquivo,
				ignoradas: parsed.ignoradas.slice(0, 50),
				exemplos: parsed.rows.slice(0, 5),
			};
		}),

	/**
	 * Importa contatos de um CSV (nome;telefone;email;tags) para um
	 * dispositivo, deduplicando por telefone e aplicando as tags.
	 */
	importCsv: protectedProcedure
		.input(
			z.object({
				deviceId: z.string().min(1),
				csv: z.string().min(1).max(2_000_000),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireDeviceOwnership(ctx.db, input.deviceId, ctx.session.user.id);
			const tagStore = createTagStore(ctx.db);
			return importContactsCsv({
				csv: input.csv,
				deviceId: input.deviceId,
				ownerUserId: ctx.session.user.id,
				store: {
					async upsertContact({ deviceId, telefone, nome, email }) {
						const jid = toPhoneJid(telefone);
						const identityKey = derivePrivateIdentityKey({
							jid,
							number: telefone,
						});
						const [existing] = await ctx.db
							.select({ id: contact.id })
							.from(contact)
							.where(
								and(
									eq(contact.deviceId, deviceId),
									or(
										eq(contact.identityKey, identityKey),
										eq(contact.phoneNumber, telefone),
										eq(contact.jid, jid),
									),
								),
							)
							.limit(1);
						if (existing) {
							await ctx.db
								.update(contact)
								.set({
									phoneNumber: telefone,
									...(nome ? { name: nome } : {}),
									...(email ? { email } : {}),
									updatedAt: new Date(),
								})
								.where(eq(contact.id, existing.id));
							return { id: existing.id, jaExistia: true };
						}
						const [saved] = await ctx.db
							.insert(contact)
							.values({
								id: crypto.randomUUID(),
								deviceId,
								jid,
								identityKey,
								phoneNumber: telefone,
								name: nome,
								email,
								source: "importacao",
							})
							.onConflictDoNothing()
							.returning({ id: contact.id });
						if (saved) return { id: saved.id, jaExistia: false };
						const [raced] = await ctx.db
							.select({ id: contact.id })
							.from(contact)
							.where(
								and(
									eq(contact.deviceId, deviceId),
									eq(contact.identityKey, identityKey),
								),
							)
							.limit(1);
						if (!raced) throw new Error("Não foi possível salvar o contato");
						return { id: raced.id, jaExistia: true };
					},
					async applyTags({ ownerUserId, contactId, tags }) {
						for (const name of tags) {
							const found = await tagStore.findOrCreateTag(ownerUserId, name);
							await tagStore.addContactTag(contactId, found.id);
						}
					},
				},
			});
		}),
});
