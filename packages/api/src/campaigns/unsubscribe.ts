import type { createDb } from "@whatsapp-flow/db";
import { verifyUnsubscribeToken } from "./protections";
import { recordCampaignOptOut, unsubscribeSecret } from "./store";

type Database = ReturnType<typeof createDb>;

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

function page(title: string, body: string): string {
	return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeHtml(title)}</title></head><body style="margin:0;background:#f6f7f9;font-family:Arial,sans-serif;color:#111827"><main style="max-width:480px;margin:48px auto;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:28px">${body}</main></body></html>`;
}

/**
 * Página pública de descadastro (link no rodapé + List-Unsubscribe).
 * GET só mostra a confirmação (não descadastra, para pré-visualização de
 * link de provedor de e-mail não descadastrar ninguém sem querer);
 * POST confirma — inclusive o one-click RFC 8058 dos provedores.
 */
export function renderUnsubscribeConfirmation(token: string): {
	status: 200 | 400;
	html: string;
} {
	const payload = verifyUnsubscribeToken(token, unsubscribeSecret());
	if (!payload) {
		return {
			status: 400,
			html: page(
				"Link inválido",
				`<h1 style="font-size:20px;margin:0 0 12px">Link inválido</h1><p style="color:#4b5563;line-height:1.5">Este link de descadastro não é válido. Confira se copiou o endereço completo do e-mail.</p>`,
			),
		};
	}
	return {
		status: 200,
		html: page(
			"Descadastrar-se das campanhas",
			`<h1 style="font-size:20px;margin:0 0 12px">Descadastrar-se das campanhas</h1>
<p style="color:#4b5563;line-height:1.5">Confirma que <strong>${escapeHtml(payload.email)}</strong> não deve mais receber e-mails de campanha? E-mails transacionais (ex.: confirmação de compra) continuam sendo enviados.</p>
<form method="post" action="/api/campanhas/descadastrar">
<input type="hidden" name="token" value="${escapeHtml(token)}" />
<button type="submit" style="background:#111827;color:#fff;border:none;border-radius:8px;padding:12px 18px;font-weight:600;cursor:pointer">Confirmar descadastro</button>
</form>`,
		),
	};
}

export async function confirmUnsubscribe(
	db: Database,
	token: string,
): Promise<{ status: 200 | 400; html: string }> {
	const payload = verifyUnsubscribeToken(token, unsubscribeSecret());
	if (!payload) {
		return {
			status: 400,
			html: page(
				"Link inválido",
				`<h1 style="font-size:20px;margin:0 0 12px">Link inválido</h1><p style="color:#4b5563;line-height:1.5">Este link de descadastro não é válido.</p>`,
			),
		};
	}
	await recordCampaignOptOut(db, {
		tenantId: payload.tenantId,
		channel: "email",
		destination: payload.email,
		source: "link_descadastro",
	});
	return {
		status: 200,
		html: page(
			"Descadastro confirmado",
			`<h1 style="font-size:20px;margin:0 0 12px">Descadastro confirmado</h1><p style="color:#4b5563;line-height:1.5"><strong>${escapeHtml(payload.email)}</strong> não receberá mais e-mails de campanha. Se mudar de ideia, fale com a gente pelos canais habituais.</p>`,
		),
	};
}
