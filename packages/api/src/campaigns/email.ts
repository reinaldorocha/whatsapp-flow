import {
	appendUnsubscribeFooter,
	createUnsubscribeToken,
	listUnsubscribeHeaders,
	unsubscribeUrl,
} from "./protections";
import type { CampaignRecipientRecord, CampaignRecord } from "./service";

/**
 * Envio de e-mail de campanha: provedor/subdomínio SEPARADO por padrão.
 * O SMTP transacional (recuperação de Pix/convites) só é usado se a
 * campanha autorizar explicitamente (`allowTransactionalSmtp`), com o
 * aviso de risco mostrado na tela. Todo e-mail sai com link de
 * descadastro no rodapé e cabeçalho List-Unsubscribe (one-click).
 */

export type CampaignEmailSettingRow = {
	providerName: string | null;
	host: string | null;
	port: number | null;
	secure: boolean;
	user: string | null;
	password: string | null;
	fromAddress: string | null;
	fromName: string | null;
};

export type CampaignEmailConfig =
	| {
			kind: "provedor_campanhas";
			host: string;
			port: number;
			secure: boolean;
			user: string | null;
			password: string | null;
			fromAddress: string;
			fromName: string | null;
	  }
	| { kind: "smtp_transacional" }
	| { kind: "erro"; error: string };

export function isCampaignEmailProviderConfigured(
	setting: CampaignEmailSettingRow | null,
): boolean {
	return Boolean(setting?.host && setting?.port && setting?.fromAddress);
}

export function resolveCampaignEmailConfig(
	setting: CampaignEmailSettingRow | null,
	allowTransactionalSmtp: boolean,
): CampaignEmailConfig {
	if (isCampaignEmailProviderConfigured(setting) && setting) {
		return {
			kind: "provedor_campanhas",
			host: setting.host as string,
			port: setting.port as number,
			secure: setting.secure,
			user: setting.user,
			password: setting.password,
			fromAddress: setting.fromAddress as string,
			fromName: setting.fromName,
		};
	}
	if (allowTransactionalSmtp) return { kind: "smtp_transacional" };
	return {
		kind: "erro",
		error:
			"Provedor de e-mail de campanhas não configurado. Configure um subdomínio separado em Campanhas > Provedor de e-mail (ou autorize o SMTP transacional ciente do risco).",
	};
}

export type CampaignEmailMessage = {
	to: string;
	subject: string;
	text: string;
	html: string;
	headers: Record<string, string>;
	fromName?: string;
};

export function buildCampaignEmail(input: {
	campaign: Pick<CampaignRecord, "id" | "tenantId">;
	recipient: Pick<CampaignRecipientRecord, "destination">;
	subject: string;
	body: string;
	baseUrl: string;
	unsubscribeSecret: string;
	fromName?: string | null;
}): CampaignEmailMessage {
	const token = createUnsubscribeToken(
		{
			tenantId: input.campaign.tenantId,
			email: input.recipient.destination,
			campaignId: input.campaign.id,
		},
		input.unsubscribeSecret,
	);
	const url = unsubscribeUrl(input.baseUrl, token);
	const { text, html } = appendUnsubscribeFooter(input.body, url);
	return {
		to: input.recipient.destination,
		subject: input.subject,
		text,
		html,
		headers: listUnsubscribeHeaders(url),
		...(input.fromName ? { fromName: input.fromName } : {}),
	};
}

export type CampaignEmailDeps = {
	getSetting: (tenantId: string) => Promise<CampaignEmailSettingRow | null>;
	/** Envia pelo provedor de campanhas (config explícita). Lança em falha. */
	sendWithProvider: (
		config: Extract<CampaignEmailConfig, { kind: "provedor_campanhas" }>,
		message: CampaignEmailMessage,
	) => Promise<void>;
	/** Envia pelo SMTP transacional existente. Retorna erro ou null. */
	sendTransactional: (message: CampaignEmailMessage) => Promise<string | null>;
	baseUrl: string;
	unsubscribeSecret: string;
};

export async function sendCampaignEmail(
	input: {
		campaign: CampaignRecord;
		recipient: CampaignRecipientRecord;
		subject: string;
		body: string;
	},
	deps: CampaignEmailDeps,
): Promise<{ providerMessageId: null }> {
	const setting = await deps.getSetting(input.campaign.tenantId);
	const config = resolveCampaignEmailConfig(
		setting,
		input.campaign.allowTransactionalSmtp,
	);
	if (config.kind === "erro") throw new Error(config.error);
	const message = buildCampaignEmail({
		campaign: input.campaign,
		recipient: input.recipient,
		subject: input.subject,
		body: input.body,
		baseUrl: deps.baseUrl,
		unsubscribeSecret: deps.unsubscribeSecret,
		fromName: config.kind === "provedor_campanhas" ? config.fromName : null,
	});
	if (config.kind === "provedor_campanhas") {
		await deps.sendWithProvider(config, message);
	} else {
		const error = await deps.sendTransactional(message);
		if (error) throw new Error(error);
	}
	return { providerMessageId: null };
}
