import { describe, expect, test } from "bun:test";

process.env.DATABASE_URL ??= "postgres://user:pass@localhost:5432/test";
process.env.AUTH_SECRET ??= "x".repeat(32);
process.env.AUTH_URL ??= "http://localhost:3000";
process.env.CORS_ORIGIN ??= "http://localhost:3001";
process.env.NODE_ENV = "test";

const {
	deriveMessageOrigin,
	manualReplyBlockReason,
	originLabel,
	resolveReplyJid,
	sendManualWhatsappMessage,
} = await import("./whatsapp-inbox");

type Thread = Parameters<typeof sendManualWhatsappMessage>[1]["thread"];

const privateBaileys: Thread = {
	id: "thread-1",
	deviceId: "device-1",
	chatType: "private",
	chatJid: "5586999990000@s.whatsapp.net",
	contactId: "contact-1",
	contactNumber: "5586999990000",
	provider: "baileys",
};

function fakeDeps(overrides: Record<string, unknown> = {}) {
	const calls = {
		sent: [] as unknown[],
		recorded: [] as Record<string, unknown>[],
		touched: [] as unknown[],
		paused: [] as Record<string, unknown>[],
	};
	const deps = {
		send: async (deviceId: string, jid: string, message: unknown) => {
			calls.sent.push({ deviceId, jid, message });
			return {
				provider: "baileys" as const,
				messageId: "msg-1",
				raw: { ok: true },
			};
		},
		record: async (input: Record<string, unknown>) => {
			calls.recorded.push(input);
		},
		touchThread: async (input: unknown) => {
			calls.touched.push(input);
		},
		pauseContact: async (input: Record<string, unknown>) => {
			calls.paused.push(input);
			return input.pausedUntil as Date;
		},
		now: () => new Date("2026-12-11T12:00:00Z"),
		...overrides,
	};
	return { calls, deps: deps as never };
}

describe("origem da mensagem", () => {
	test("recebida é do contato mesmo sem origem gravada", () => {
		expect(deriveMessageOrigin({ direction: "inbound", origin: null })).toBe(
			"contato",
		);
	});
	test("enviadas novas distinguem automação, manual e campanha", () => {
		expect(
			deriveMessageOrigin({ direction: "outbound", origin: "automacao" }),
		).toBe("automacao");
		expect(
			deriveMessageOrigin({ direction: "outbound", origin: "manual" }),
		).toBe("manual");
		expect(
			deriveMessageOrigin({ direction: "outbound", origin: "campanha" }),
		).toBe("campanha");
	});
	test("enviada antiga sem origem não inventa origem", () => {
		expect(deriveMessageOrigin({ direction: "outbound", origin: null })).toBe(
			"desconhecida",
		);
		expect(originLabel("desconhecida")).toContain("origem não registrada");
	});
});

describe("destino e bloqueios de resposta", () => {
	test("resolve JID do chat ou do número", () => {
		expect(resolveReplyJid(privateBaileys)).toBe(
			"5586999990000@s.whatsapp.net",
		);
		expect(resolveReplyJid({ ...privateBaileys, chatJid: null })).toBe(
			"5586999990000@s.whatsapp.net",
		);
		expect(
			resolveReplyJid({
				...privateBaileys,
				chatJid: null,
				contactNumber: null,
			}),
		).toBeNull();
	});
	test("canal e transmissão são só leitura", () => {
		for (const chatType of ["channel", "broadcast"] as const) {
			expect(
				manualReplyBlockReason({
					thread: { ...privateBaileys, chatType },
					lastInboundAt: new Date(),
				}),
			).toContain("só leitura");
		}
	});
	test("Meta oficial: texto livre só na janela de 24h", () => {
		const meta = { ...privateBaileys, provider: "meta_cloud" as const };
		const now = new Date("2026-12-11T12:00:00Z");
		expect(
			manualReplyBlockReason({
				thread: meta,
				lastInboundAt: new Date("2026-12-11T11:00:00Z"),
				now,
			}),
		).toBeNull();
		expect(
			manualReplyBlockReason({
				thread: meta,
				lastInboundAt: new Date("2026-12-09T11:00:00Z"),
				now,
			}),
		).toContain("Janela de 24h");
		expect(
			manualReplyBlockReason({ thread: meta, lastInboundAt: null, now }),
		).toContain("Janela de 24h");
	});
	test("Baileys não tem janela de 24h", () => {
		expect(
			manualReplyBlockReason({ thread: privateBaileys, lastInboundAt: null }),
		).toBeNull();
	});
});

describe("resposta manual (provedor fake)", () => {
	test("Baileys: envia, registra origem manual e pausa 24h", async () => {
		const { calls, deps } = fakeDeps();
		const result = await sendManualWhatsappMessage(deps, {
			thread: privateBaileys,
			tenantId: "tenant-1",
			userId: "user-1",
			text: "  Olá, posso ajudar?  ",
			lastInboundAt: null,
		});
		expect(calls.sent).toEqual([
			{
				deviceId: "device-1",
				jid: "5586999990000@s.whatsapp.net",
				message: { type: "text", text: "Olá, posso ajudar?" },
			},
		]);
		expect(calls.recorded[0]).toMatchObject({
			threadId: "thread-1",
			providerMessageId: "msg-1",
			deliveryStatus: "sent",
			sentByUserId: "user-1",
		});
		expect(calls.touched).toHaveLength(1);
		expect(calls.paused[0]).toMatchObject({
			contactId: "contact-1",
			tenantId: "tenant-1",
			pausedByUserId: "user-1",
		});
		expect((calls.paused[0]?.pausedUntil as Date).toISOString()).toBe(
			"2026-12-12T12:00:00.000Z",
		);
		expect(result).toMatchObject({
			provider: "baileys",
			recorded: true,
			pauseApplied: true,
			warning: null,
		});
	});

	test("Meta oficial dentro da janela: status aceita", async () => {
		const { calls, deps } = fakeDeps({
			send: async () => ({ provider: "meta_cloud", messageId: "wamid.1" }),
		});
		const result = await sendManualWhatsappMessage(deps, {
			thread: { ...privateBaileys, provider: "meta_cloud" },
			tenantId: "tenant-1",
			userId: "user-1",
			text: "Oi",
			lastInboundAt: new Date("2026-12-11T10:00:00Z"),
		});
		expect(result.deliveryStatus).toBe("accepted");
		expect(calls.recorded[0]?.deliveryStatus).toBe("accepted");
		expect(result.pauseApplied).toBe(true);
	});

	test("Meta fora da janela: não envia, não registra, não pausa", async () => {
		const { calls, deps } = fakeDeps();
		await expect(
			sendManualWhatsappMessage(deps, {
				thread: { ...privateBaileys, provider: "meta_cloud" },
				tenantId: "tenant-1",
				userId: "user-1",
				text: "Oi",
				lastInboundAt: null,
			}),
		).rejects.toThrow("Janela de 24h");
		expect(calls.sent).toHaveLength(0);
		expect(calls.recorded).toHaveLength(0);
		expect(calls.paused).toHaveLength(0);
	});

	test("grupo: envia e registra, sem pausa (sem contato único)", async () => {
		const { calls, deps } = fakeDeps();
		const result = await sendManualWhatsappMessage(deps, {
			thread: {
				...privateBaileys,
				chatType: "group",
				chatJid: "120363@g.us",
				contactId: null,
				contactNumber: null,
			},
			tenantId: "tenant-1",
			userId: "user-1",
			text: "Bom dia, pessoal",
			lastInboundAt: null,
		});
		expect(calls.sent).toHaveLength(1);
		expect(calls.recorded).toHaveLength(1);
		expect(calls.paused).toHaveLength(0);
		expect(result.pauseApplied).toBe(false);
	});

	test("provedor desconectado: erro em pt-BR, nada registrado/pausado", async () => {
		const { calls, deps } = fakeDeps({
			send: async () => {
				throw new Error("Device is not connected");
			},
		});
		await expect(
			sendManualWhatsappMessage(deps, {
				thread: privateBaileys,
				tenantId: "tenant-1",
				userId: "user-1",
				text: "Oi",
				lastInboundAt: null,
			}),
		).rejects.toThrow("desconectado");
		expect(calls.recorded).toHaveLength(0);
		expect(calls.paused).toHaveLength(0);
	});

	test("falha ao registrar depois do envio vira aviso, pausa ainda aplica", async () => {
		const { calls, deps } = fakeDeps({
			record: async () => {
				throw new Error("db fora");
			},
		});
		const result = await sendManualWhatsappMessage(deps, {
			thread: privateBaileys,
			tenantId: "tenant-1",
			userId: "user-1",
			text: "Oi",
			lastInboundAt: null,
		});
		expect(result.recorded).toBe(false);
		expect(result.warning).toContain("não foi possível registrar");
		expect(calls.paused).toHaveLength(1);
		expect(result.pauseApplied).toBe(true);
	});

	test("texto vazio é recusado antes do provedor", async () => {
		const { calls, deps } = fakeDeps();
		await expect(
			sendManualWhatsappMessage(deps, {
				thread: privateBaileys,
				tenantId: "tenant-1",
				userId: "user-1",
				text: "   ",
				lastInboundAt: null,
			}),
		).rejects.toThrow("Escreva uma mensagem");
		expect(calls.sent).toHaveLength(0);
	});
});
