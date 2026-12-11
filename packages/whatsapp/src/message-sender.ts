import { getUrlInfo, type WAMessageKey, type WASocket } from "baileys";

export type TemplateHeaderParameter =
	| { type: "text"; text: string }
	| { type: "image" | "video"; url: string }
	| { type: "document"; url: string; fileName?: string };

export type OutgoingMessage =
	| { type: "text"; text: string }
	| { type: "image"; url: string; caption?: string }
	| { type: "video"; url: string; caption?: string }
	| { type: "audio"; url: string; ptt?: boolean }
	| {
			type: "document";
			url: string;
			fileName: string;
			mimetype?: string;
			caption?: string;
	  }
	| { type: "location"; latitude: number; longitude: number; name?: string }
	| {
			type: "reaction";
			text: string;
			messageKey?: WAMessageKey;
			providerMessageId?: string;
	  }
	| {
			type: "template";
			name: string;
			languageCode: string;
			bodyParameters?: string[];
			header?: TemplateHeaderParameter;
	  }
	| {
			type: "poll";
			name: string;
			values: string[];
			selectableCount: 1;
			fallbackText: string;
	  }
	// Blocos do ZapRei (itens 14–16): figurinha, cartão de contato, link
	// com prévia e botões copiar/link (com degradação por provedor).
	| { type: "sticker"; url: string }
	| { type: "contact-card"; displayName: string; phone: string; vcard: string }
	| {
			type: "link-preview";
			text: string;
			url: string;
			title?: string;
			description?: string;
	  }
	| {
			type: "cta-buttons";
			bodyText: string;
			footerText?: string;
			buttons: { kind: "copiar" | "link"; label: string; value: string }[];
			/** Texto usado quando o provedor não tem botão nativo. */
			fallbackText: string;
			/** Códigos enviados como mensagem separada (copiar fácil). */
			copyCodes: string[];
	  };

export async function sendWhatsAppMessage(
	socket: WASocket,
	jid: string,
	message: OutgoingMessage,
) {
	switch (message.type) {
		case "text":
			return socket.sendMessage(jid, { text: message.text });
		case "image":
			return socket.sendMessage(jid, {
				image: { url: message.url },
				caption: message.caption,
			});
		case "video":
			return socket.sendMessage(jid, {
				video: { url: message.url },
				caption: message.caption,
			});
		case "audio":
			return socket.sendMessage(jid, {
				audio: { url: message.url },
				ptt: message.ptt,
			});
		case "document":
			return socket.sendMessage(jid, {
				document: { url: message.url },
				fileName: message.fileName,
				mimetype: message.mimetype ?? "application/octet-stream",
			});
		case "location":
			return socket.sendMessage(jid, {
				location: {
					degreesLatitude: message.latitude,
					degreesLongitude: message.longitude,
					name: message.name,
				},
			});
		case "reaction":
			if (!message.messageKey) {
				throw new Error("Baileys reactions require a message key");
			}
			return socket.sendMessage(jid, {
				react: { text: message.text, key: message.messageKey },
			});
		case "poll":
			return socket.sendMessage(jid, {
				poll: {
					name: message.name,
					values: message.values,
					selectableCount: message.selectableCount,
				},
			});
		case "template":
			throw new Error(
				"Template messages are only supported by Meta Cloud API devices",
			);
		case "sticker":
			return socket.sendMessage(jid, { sticker: { url: message.url } });
		case "contact-card":
			return socket.sendMessage(jid, {
				contacts: {
					displayName: message.displayName,
					contacts: [{ vcard: message.vcard }],
				},
			});
		case "link-preview": {
			const linkPreview = await resolveBaileysLinkPreview(message);
			return socket.sendMessage(jid, {
				text: message.text,
				...(linkPreview ? { linkPreview } : {}),
			});
		}
		case "cta-buttons": {
			// Baileys não tem mensagem interativa de botões no
			// AnyMessageContent (só respostas): degrada para texto, com
			// cada código de copiar em mensagem separada.
			let last = await socket.sendMessage(jid, {
				text: message.fallbackText,
			});
			for (const code of message.copyCodes) {
				last = await socket.sendMessage(jid, { text: code });
			}
			return last;
		}
	}
}

/**
 * Prévia de link no Baileys: usa título/descrição configurados ou busca
 * os metadados da página (getUrlInfo). Só https público; qualquer falha
 * cai para texto puro (o WhatsApp ainda pode gerar a prévia sozinho).
 */
async function resolveBaileysLinkPreview(
	message: Extract<OutgoingMessage, { type: "link-preview" }>,
) {
	if (message.title?.trim()) {
		return {
			"canonical-url": message.url,
			"matched-text": message.url,
			title: message.title.trim(),
			...(message.description?.trim()
				? { description: message.description.trim() }
				: {}),
		};
	}
	if (!isPublicHttpsUrl(message.url)) return undefined;
	try {
		return await getUrlInfo(message.text);
	} catch {
		return undefined;
	}
}

function isPublicHttpsUrl(value: string): boolean {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	if (url.protocol !== "https:") return false;
	const host = url.hostname.toLowerCase();
	if (host === "localhost" || host.endsWith(".local")) return false;
	// IP literal privado/loopback/link-local: não buscar.
	if (
		/^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
	) {
		return false;
	}
	if (
		host === "::1" ||
		host.startsWith("fe80:") ||
		host.startsWith("fc") ||
		host.startsWith("fd")
	) {
		return false;
	}
	return true;
}
