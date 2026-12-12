import type { createDb } from "@whatsapp-flow/db";
import { inboxMessage, inboxThread } from "@whatsapp-flow/db/schema/inbox";
import { instagramContact } from "@whatsapp-flow/db/schema/instagram";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import type { InstagramClient } from "./client";

/**
 * Proteções de envio do Instagram (frente Instagram, item 5) + registro
 * da conversa na caixa de entrada (item 3).
 *
 * Toda DM enviada pela automação, pela resposta manual ou pelo sistema
 * (confirmação de opt-in/opt-out) passa por `createGuardedInstagramClient`,
 * que:
 * - respeita a janela de 24h da Meta: DM normal só sai se a pessoa
 *   interagiu (DM, resposta a story, toque em botão ou comentário) nas
 *   últimas 24h. A resposta privada a comentário é isenta da janela
 *   (é o mecanismo da Meta para abrir a conversa a partir do comentário),
 *   mas conta no teto.
 * - respeita o teto de 200 DMs/hora por conta (limite da Meta): conta as
 *   DMs enviadas/enviando da última hora na caixa de entrada; a reserva da
 *   linha "enviando" acontece numa transação com advisory lock por conta,
 *   então envios simultâneos não furam o teto.
 * - bloqueia envio de automação para contato em opt-out (resposta manual
 *   humana e confirmação de opt-out são isentas dessa regra, mas não da
 *   janela nem do teto).
 * - registra a mensagem (recebida/enviada/bloqueada/erro) na conversa do
 *   device-sombra, reaproveitando inbox_thread/inbox_message.
 */

export const INSTAGRAM_DM_HOURLY_LIMIT = 200;
export const INSTAGRAM_WINDOW_MS = 24 * 3600 * 1000;

export type InstagramSendKind = "automacao" | "manual" | "sistema";

export type InstagramGuardDecision =
	| { allowed: true }
	| {
			allowed: false;
			code: "janela_24h" | "limite_hora" | "opt_out";
			message: string;
	  };

export function evaluateInstagramSendGuard(input: {
	kind: InstagramSendKind;
	/** Resposta privada a comentário: isenta da janela de 24h. */
	privateReply?: boolean;
	lastInboundAt: Date | null;
	outboundLastHour: number;
	optOut: boolean;
	now?: Date;
	limit?: number;
}): InstagramGuardDecision {
	const now = input.now ?? new Date();
	if (input.kind === "automacao" && input.optOut) {
		return {
			allowed: false,
			code: "opt_out",
			message:
				"Envio bloqueado: o contato pediu para parar de receber mensagens (opt-out)",
		};
	}
	if (!input.privateReply) {
		const last = input.lastInboundAt?.getTime();
		if (!last || now.getTime() - last > INSTAGRAM_WINDOW_MS) {
			return {
				allowed: false,
				code: "janela_24h",
				message:
					"Envio bloqueado pela janela de 24h da Meta: a pessoa não interagiu nas últimas 24h",
			};
		}
	}
	const limit = input.limit ?? INSTAGRAM_DM_HOURLY_LIMIT;
	if (input.outboundLastHour >= limit) {
		return {
			allowed: false,
			code: "limite_hora",
			message: `Envio bloqueado: teto de ${limit} DMs por hora da conta atingido`,
		};
	}
	return { allowed: true };
}

export class InstagramSendBlockedError extends Error {
	code: "janela_24h" | "limite_hora" | "opt_out";
	constructor(decision: Extract<InstagramGuardDecision, { allowed: false }>) {
		super(decision.message);
		this.code = decision.code;
	}
}

type Db = ReturnType<typeof createDb>;

export function instagramThreadKey(igsid: string) {
	return `instagram:${igsid}`;
}

export async function ensureInstagramThread(
	db: Db,
	input: {
		deviceId: string;
		igsid: string;
		contactId?: string | null;
		contactName?: string | null;
	},
): Promise<string> {
	const threadKey = instagramThreadKey(input.igsid);
	const [saved] = await db
		.insert(inboxThread)
		.values({
			id: crypto.randomUUID(),
			deviceId: input.deviceId,
			chatType: "private",
			threadKey,
			chatJid: `${input.igsid}@instagram`,
			contactId: input.contactId ?? null,
			contactName: input.contactName ?? null,
		})
		.onConflictDoUpdate({
			target: [inboxThread.deviceId, inboxThread.threadKey],
			set: {
				contactId: input.contactId ?? undefined,
				contactName: input.contactName ?? undefined,
				updatedAt: new Date(),
			},
		})
		.returning({ id: inboxThread.id });
	if (!saved) throw new Error("Não foi possível abrir a conversa do Instagram");
	return saved.id;
}

async function touchThread(
	db: Db,
	threadId: string,
	input: { text: string | null; unreadDelta?: number },
) {
	await db
		.update(inboxThread)
		.set({
			lastMessageText: input.text?.slice(0, 300) ?? undefined,
			lastMessageAt: new Date(),
			unreadCount: input.unreadDelta
				? sql`${inboxThread.unreadCount} + ${input.unreadDelta}`
				: undefined,
			updatedAt: new Date(),
		})
		.where(eq(inboxThread.id, threadId));
}

/** Registra mensagem recebida (DM/story/postback/comentário) na conversa. */
export async function recordInstagramInbound(
	db: Db,
	input: {
		deviceId: string;
		igsid: string;
		contactId?: string | null;
		username?: string | null;
		eventType: string;
		text: string;
		providerMessageId?: string | null;
	},
): Promise<void> {
	const threadId = await ensureInstagramThread(db, {
		deviceId: input.deviceId,
		igsid: input.igsid,
		contactId: input.contactId,
		contactName: input.username,
	});
	await db
		.insert(inboxMessage)
		.values({
			id: crypto.randomUUID(),
			threadId,
			direction: "inbound",
			messageType: input.eventType,
			text: input.text || null,
			providerMessageId: input.providerMessageId ?? null,
			deliveryStatus: "recebida",
			raw: { canal: "instagram", eventType: input.eventType },
		})
		.onConflictDoNothing();
	await touchThread(db, threadId, { text: input.text, unreadDelta: 1 });
}

export async function getInstagramSendState(
	db: Db,
	input: { accountId: string; deviceId: string; igsid: string },
	now = new Date(),
): Promise<{
	threadId: string | null;
	lastInboundAt: Date | null;
	outboundLastHour: number;
	optOut: boolean;
}> {
	const [thread] = await db
		.select({ id: inboxThread.id })
		.from(inboxThread)
		.where(
			and(
				eq(inboxThread.deviceId, input.deviceId),
				eq(inboxThread.threadKey, instagramThreadKey(input.igsid)),
			),
		)
		.limit(1);
	const [contactRow] = await db
		.select({ optOut: instagramContact.optOut })
		.from(instagramContact)
		.where(
			and(
				eq(instagramContact.accountId, input.accountId),
				eq(instagramContact.igsid, input.igsid),
			),
		)
		.limit(1);
	let lastInboundAt: Date | null = null;
	if (thread) {
		const [lastInbound] = await db
			.select({ createdAt: inboxMessage.createdAt })
			.from(inboxMessage)
			.where(
				and(
					eq(inboxMessage.threadId, thread.id),
					eq(inboxMessage.direction, "inbound"),
				),
			)
			.orderBy(desc(inboxMessage.createdAt))
			.limit(1);
		lastInboundAt = lastInbound?.createdAt ?? null;
	}
	const since = new Date(now.getTime() - 3600 * 1000);
	const [countRow] = await db
		.select({ total: sql<number>`count(*)::int` })
		.from(inboxMessage)
		.innerJoin(inboxThread, eq(inboxMessage.threadId, inboxThread.id))
		.where(
			and(
				eq(inboxThread.deviceId, input.deviceId),
				eq(inboxMessage.direction, "outbound"),
				inArray(inboxMessage.deliveryStatus, ["enviando", "enviada"]),
				gt(inboxMessage.createdAt, since),
			),
		);
	return {
		threadId: thread?.id ?? null,
		lastInboundAt,
		outboundLastHour: countRow?.total ?? 0,
		optOut: contactRow?.optOut ?? false,
	};
}

/**
 * Cliente Graph com proteções + registro na caixa de entrada. Métodos que
 * não são DM (comentário público, reação, mídia da conta, menu, publicação)
 * passam direto para o cliente base.
 */
export function createGuardedInstagramClient(input: {
	db: Db;
	base: InstagramClient;
	accountId: string;
	deviceId: string;
	igsid: string;
	contactId?: string | null;
	username?: string | null;
	kind: InstagramSendKind;
	now?: () => Date;
}): InstagramClient {
	const now = input.now ?? (() => new Date());

	async function guardedSend<T extends { messageId: string | null }>(args: {
		privateReply?: boolean;
		messageType: string;
		text: string | null;
		send: () => Promise<T>;
	}): Promise<T> {
		// Reserva atômica: advisory lock por conta + recontagem + linha
		// "enviando" na mesma transação. Sem isso, N envios simultâneos
		// liam o mesmo contador e todos passavam do teto de 200/hora.
		const reservation = await input.db.transaction(async (tx) => {
			const txDb = tx as unknown as Db;
			await tx.execute(
				sql`select pg_advisory_xact_lock(hashtext(${`instagram-dm:${input.deviceId}`}))`,
			);
			const state = await getInstagramSendState(
				txDb,
				{
					accountId: input.accountId,
					deviceId: input.deviceId,
					igsid: input.igsid,
				},
				now(),
			);
			const decision = evaluateInstagramSendGuard({
				kind: input.kind,
				privateReply: args.privateReply,
				lastInboundAt: state.lastInboundAt,
				outboundLastHour: state.outboundLastHour,
				optOut: state.optOut,
				now: now(),
			});
			const threadId =
				state.threadId ??
				(await ensureInstagramThread(txDb, {
					deviceId: input.deviceId,
					igsid: input.igsid,
					contactId: input.contactId,
					contactName: input.username,
				}));
			if (!decision.allowed) {
				await tx.insert(inboxMessage).values({
					id: crypto.randomUUID(),
					threadId,
					direction: "outbound",
					messageType: args.messageType,
					text: args.text,
					deliveryStatus: "bloqueada",
					error: decision.message,
					raw: {
						canal: "instagram",
						origem: input.kind,
						codigo: decision.code,
					},
				});
				return { decision, threadId, messageRowId: null as string | null };
			}
			const messageRowId = crypto.randomUUID();
			await tx.insert(inboxMessage).values({
				id: messageRowId,
				threadId,
				direction: "outbound",
				messageType: args.messageType,
				text: args.text,
				deliveryStatus: "enviando",
				raw: { canal: "instagram", origem: input.kind },
			});
			return { decision, threadId, messageRowId };
		});
		const { decision, threadId } = reservation;
		if (!decision.allowed || !reservation.messageRowId) {
			throw new InstagramSendBlockedError(
				decision as Extract<InstagramGuardDecision, { allowed: false }>,
			);
		}
		const messageRowId = reservation.messageRowId;
		try {
			const result = await args.send();
			await input.db
				.update(inboxMessage)
				.set({
					deliveryStatus: "enviada",
					providerMessageId: result.messageId,
					sentAt: now(),
					updatedAt: now(),
				})
				.where(eq(inboxMessage.id, messageRowId));
			await touchThread(input.db, threadId, { text: args.text });
			return result;
		} catch (error) {
			await input.db
				.update(inboxMessage)
				.set({
					deliveryStatus: "erro",
					error: error instanceof Error ? error.message : "Erro ao enviar a DM",
					updatedAt: now(),
				})
				.where(eq(inboxMessage.id, messageRowId));
			throw error;
		}
	}

	return {
		...input.base,
		sendDirectMessage(args) {
			return guardedSend({
				messageType: "dm",
				text: args.text,
				send: () => input.base.sendDirectMessage(args),
			});
		},
		sendPrivateReply(args) {
			return guardedSend({
				privateReply: true,
				messageType: "resposta-privada",
				text: args.text,
				send: () => input.base.sendPrivateReply(args),
			});
		},
		sendDirectMediaMessage(args) {
			return guardedSend({
				messageType: `midia-${args.mediaType}`,
				text: args.url,
				send: () => input.base.sendDirectMediaMessage(args),
			});
		},
	};
}
