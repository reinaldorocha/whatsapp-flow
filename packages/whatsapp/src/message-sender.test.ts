import { describe, expect, mock, test } from "bun:test";
import { sendWhatsAppMessage } from "./message-sender";

describe("poll sends", () => {
	test("uses only the documented Baileys poll payload", async () => {
		const sendMessage = mock(() => Promise.resolve({ key: { id: "poll-1" } }));
		await sendWhatsAppMessage(
			{ sendMessage } as never,
			"15551234567@s.whatsapp.net",
			{
				type: "poll",
				name: "Choose one",
				values: ["Sales", "Support"],
				selectableCount: 1,
				fallbackText: "Choose one\n1. Sales\n2. Support",
			},
		);
		expect(sendMessage).toHaveBeenCalledWith("15551234567@s.whatsapp.net", {
			poll: {
				name: "Choose one",
				values: ["Sales", "Support"],
				selectableCount: 1,
			},
		});
	});
});

describe("blocos do ZapRei no Baileys (itens 14–16)", () => {
	test("figurinha, cartão de contato e link com prévia (título configurado)", async () => {
		const sendMessage = mock(() => Promise.resolve({ key: { id: "m1" } }));
		const socket = { sendMessage } as never;
		await sendWhatsAppMessage(socket, "5511999@s.whatsapp.net", {
			type: "sticker",
			url: "https://exemplo.com/fig.webp",
		});
		expect(sendMessage).toHaveBeenCalledWith("5511999@s.whatsapp.net", {
			sticker: { url: "https://exemplo.com/fig.webp" },
		});

		await sendWhatsAppMessage(socket, "5511999@s.whatsapp.net", {
			type: "contact-card",
			displayName: "Suporte",
			phone: "5586999990000",
			vcard: "BEGIN:VCARD\nEND:VCARD",
		});
		expect(sendMessage).toHaveBeenCalledWith("5511999@s.whatsapp.net", {
			contacts: {
				displayName: "Suporte",
				contacts: [{ vcard: "BEGIN:VCARD\nEND:VCARD" }],
			},
		});

		await sendWhatsAppMessage(socket, "5511999@s.whatsapp.net", {
			type: "link-preview",
			text: "Veja:\nhttps://exemplo.com",
			url: "https://exemplo.com",
			title: "Exemplo",
			description: "Descrição",
		});
		expect(sendMessage).toHaveBeenCalledWith("5511999@s.whatsapp.net", {
			text: "Veja:\nhttps://exemplo.com",
			linkPreview: {
				"canonical-url": "https://exemplo.com",
				"matched-text": "https://exemplo.com",
				title: "Exemplo",
				description: "Descrição",
			},
		});
	});

	test("botões copiar/link degradam para texto + código separado", async () => {
		const calls: unknown[] = [];
		const sendMessage = mock((_jid: string, content: unknown) => {
			calls.push(content);
			return Promise.resolve({ key: { id: "m" } });
		});
		await sendWhatsAppMessage(
			{ sendMessage } as never,
			"120207123456789012@g.us",
			{
				type: "cta-buttons",
				bodyText: "Pague o Pix",
				buttons: [
					{ kind: "copiar", label: "Copiar código PIX", value: "CODIGO" },
					{ kind: "link", label: "Acessar", value: "https://exemplo.com" },
				],
				fallbackText: "Pague o Pix\n\nAcessar: https://exemplo.com",
				copyCodes: ["CODIGO"],
			},
		);
		expect(calls).toEqual([
			{ text: "Pague o Pix\n\nAcessar: https://exemplo.com" },
			{ text: "CODIGO" },
		]);
	});
});

describe("menções em grupo (frente B)", () => {
	test("texto/imagem com mentions e mentionAll chegam ao sendMessage", async () => {
		const sendMessage = mock((_jid: string, _content: unknown) =>
			Promise.resolve({ key: { id: "m1" } }),
		);
		const socket = { sendMessage } as never;
		const groupJid = "120207123456789012@g.us";
		await sendWhatsAppMessage(socket, groupJid, {
			type: "text",
			text: "oi\n@5586999990001",
			mentions: ["5586999990001@s.whatsapp.net"],
		});
		expect(sendMessage).toHaveBeenCalledWith(groupJid, {
			text: "oi\n@5586999990001",
			mentions: ["5586999990001@s.whatsapp.net"],
		});
		await sendWhatsAppMessage(socket, groupJid, {
			type: "image",
			url: "https://e.com/a.jpg",
			caption: "foto\n@all",
			mentionAll: true,
		});
		expect(sendMessage).toHaveBeenLastCalledWith(groupJid, {
			image: { url: "https://e.com/a.jpg" },
			caption: "foto\n@all",
			mentionAll: true,
		});
		// Áudio/documento/figurinha: sem Mentionable no .d.ts do Baileys,
		// mas o runtime aplica contextInfo (ver message-sender.ts).
		await sendWhatsAppMessage(socket, groupJid, {
			type: "sticker",
			url: "https://e.com/f.webp",
			mentionAll: true,
		});
		expect(sendMessage).toHaveBeenLastCalledWith(groupJid, {
			sticker: { url: "https://e.com/f.webp" },
			mentionAll: true,
		});
		await sendWhatsAppMessage(socket, groupJid, {
			type: "audio",
			url: "https://e.com/a.ogg",
			mentions: ["5586999990001@s.whatsapp.net"],
		});
		expect(sendMessage).toHaveBeenLastCalledWith(groupJid, {
			audio: { url: "https://e.com/a.ogg" },
			ptt: undefined,
			mentions: ["5586999990001@s.whatsapp.net"],
		});
	});
});
