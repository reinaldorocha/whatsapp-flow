import { describe, expect, mock, test } from "bun:test";

process.env.DATABASE_URL ??= "postgres://user:pass@localhost:5432/test";
process.env.AUTH_SECRET ??= "x".repeat(32);
process.env.AUTH_URL ??= "http://localhost:3000";
process.env.CORS_ORIGIN ??= "http://localhost:3001";
process.env.NODE_ENV = "test";

const { sendManualMessageToGroup, friendlySendError } = await import(
	"./service"
);

/**
 * Banco falso mínimo para o caminho de envio manual: select de
 * participantes, upsert da thread, insert da mensagem e update da
 * thread. Registra inserts/updates para conferir o histórico gravado.
 */
function fakeDb(participantJids: string[]) {
	const inserts: { values: Record<string, unknown> }[] = [];
	const updates: { values: Record<string, unknown> }[] = [];
	const db = {
		select: () => ({
			from: () => ({
				where: () => Promise.resolve(participantJids.map((jid) => ({ jid }))),
			}),
		}),
		insert: () => ({
			values: (values: Record<string, unknown>) => {
				inserts.push({ values });
				const chain = {
					onConflictDoUpdate: () => ({
						returning: () => Promise.resolve([{ id: "thread-1" }]),
					}),
					onConflictDoNothing: () => Promise.resolve([]),
				};
				return chain;
			},
		}),
		update: () => ({
			set: (values: Record<string, unknown>) => ({
				where: () => {
					updates.push({ values });
					return Promise.resolve([]);
				},
			}),
		}),
	};
	return { db: db as never, inserts, updates };
}

const group = {
	id: "group-1",
	deviceId: "device-1",
	jid: "120207123456789012@g.us",
	subject: "Grupo A",
};

describe("resposta manual no grupo (Baileys mockado)", () => {
	test("envia com menção e grava no histórico com origem manual", async () => {
		const { db, inserts } = fakeDb([
			"5586999990001@s.whatsapp.net",
			"5586999990002@s.whatsapp.net",
		]);
		const send = mock(async () => ({
			provider: "baileys" as const,
			messageId: "msg-1",
			raw: { key: { id: "msg-1" } },
		}));
		const result = await sendManualMessageToGroup(
			db,
			{
				group,
				message: {
					type: "text",
					text: "Olá, pessoal!",
					mentionMode: "selecionados",
					mentionJids: [
						"5586999990001@s.whatsapp.net",
						"5500000000000@s.whatsapp.net",
					],
				},
				sentByUserId: "user-1",
			},
			{ send: send as never },
		);
		expect(send).toHaveBeenCalledWith("device-1", group.jid, {
			type: "text",
			text: "Olá, pessoal!\n@5586999990001",
			mentions: ["5586999990001@s.whatsapp.net"],
		});
		expect(result.providerMessageId).toBe("msg-1");
		expect(result.mentionsApplied).toEqual(["5586999990001@s.whatsapp.net"]);
		expect(result.warning).toBeNull();

		// Histórico: thread do grupo + mensagem origem manual com menções.
		const threadInsert = inserts[0]?.values;
		expect(threadInsert?.chatType).toBe("group");
		expect(threadInsert?.groupId).toBe("group-1");
		const messageInsert = inserts[1]?.values;
		expect(messageInsert?.direction).toBe("outbound");
		expect(messageInsert?.origin).toBe("manual");
		expect(messageInsert?.sentByUserId).toBe("user-1");
		expect(messageInsert?.mentionedJids).toEqual([
			"5586999990001@s.whatsapp.net",
		]);
		expect(messageInsert?.providerMessageId).toBe("msg-1");
	});

	test("erro de envio propaga com mensagem amigável", async () => {
		const { db } = fakeDb([]);
		const send = mock(async () => {
			throw new Error("Device is not connected");
		});
		await expect(
			sendManualMessageToGroup(
				db,
				{ group, message: { type: "text", text: "oi" }, sentByUserId: "u1" },
				{ send: send as never },
			),
		).rejects.toThrow("not connected");
		expect(friendlySendError("Device is not connected")).toContain(
			"desconectado",
		);
	});
});
