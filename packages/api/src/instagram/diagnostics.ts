import type { InstagramClient } from "./client";

/**
 * Diagnóstico da conexão do Instagram (frente Instagram, item 7): um
 * clique testa validade do token, perfil, mídia, assinatura de webhook
 * e menu/ice breakers publicados, com resultado legível em pt-BR.
 * Adaptado da rota de diagnóstico do UaiFlow, com cliente injetável.
 */

export type DiagnosticCheck = {
	key: string;
	label: string;
	status: "ok" | "aviso" | "erro";
	detail: string;
};

export type InstagramDiagnostics = {
	username: string;
	checkedAt: string;
	checks: DiagnosticCheck[];
	summary: { status: "ok" | "aviso" | "erro"; label: string };
};

export function translateMetaError(error: unknown): string {
	const message = error instanceof Error ? error.message : "Erro desconhecido";
	if (
		message.includes("Session has expired") ||
		message.includes("Error validating access token") ||
		message.includes("OAuthException")
	) {
		return "Token expirado ou inválido. Reconecte o perfil do Instagram.";
	}
	if (
		message.includes("Unsupported request") ||
		message.toLowerCase().includes("permission")
	) {
		return "A Meta recusou a chamada. Verifique as permissões do perfil, o modo de teste do app e os escopos concedidos.";
	}
	if (message.includes("User consent is required")) {
		return "A pessoa precisa iniciar a conversa ou tocar em menu/iniciador antes de receber DM.";
	}
	if (
		message.toLowerCase().includes("rate limit") ||
		message.includes("(#4)")
	) {
		return "Limite de chamadas da Meta atingido no momento. Aguarde alguns minutos e teste de novo.";
	}
	return message.replace(/^Instagram Graph v\d+\.\d+:\s*/i, "Meta: ");
}

function formatDate(value: Date): string {
	return new Intl.DateTimeFormat("pt-BR", {
		dateStyle: "short",
		timeStyle: "short",
	}).format(value);
}

export function checkTokenExpiry(
	tokenExpiresAt: Date | null,
	now = new Date(),
): DiagnosticCheck {
	if (!tokenExpiresAt) {
		return {
			key: "token_expiry",
			label: "Validade do token",
			status: "aviso",
			detail: "Sem data de expiração salva para o token desta conta.",
		};
	}
	const days = Math.ceil(
		(tokenExpiresAt.getTime() - now.getTime()) / 86_400_000,
	);
	if (days <= 0) {
		return {
			key: "token_expiry",
			label: "Validade do token",
			status: "erro",
			detail: "Token expirado. Reconecte o perfil do Instagram.",
		};
	}
	if (days <= 7) {
		return {
			key: "token_expiry",
			label: "Validade do token",
			status: "aviso",
			detail: `Expira em ${days} dia(s) (${formatDate(tokenExpiresAt)}). A renovação automática roda a cada 12h; se falhar, reconecte.`,
		};
	}
	return {
		key: "token_expiry",
		label: "Validade do token",
		status: "ok",
		detail: `Válido por mais ${days} dia(s), até ${formatDate(tokenExpiresAt)}.`,
	};
}

async function runCheck(
	key: string,
	label: string,
	action: () => Promise<{ status: "ok" | "aviso"; detail: string }>,
): Promise<DiagnosticCheck> {
	try {
		const result = await action();
		return { key, label, status: result.status, detail: result.detail };
	} catch (error) {
		return { key, label, status: "erro", detail: translateMetaError(error) };
	}
}

export async function runInstagramDiagnostics(input: {
	client: InstagramClient;
	account: {
		igUserId: string;
		username: string;
		tokenExpiresAt: Date | null;
		webhookSubscribedAt: Date | null;
	};
	accessToken: string | null;
	serverConfigured: boolean;
	webhookUrl: string;
	now?: Date;
}): Promise<InstagramDiagnostics> {
	const now = input.now ?? new Date();
	const checks: DiagnosticCheck[] = [
		{
			key: "servidor",
			label: "Configuração do servidor",
			status: input.serverConfigured ? "ok" : "erro",
			detail: input.serverConfigured
				? `App da Meta configurado. Webhook: ${input.webhookUrl}`
				: "INSTAGRAM_APP_ID/INSTAGRAM_APP_SECRET não configurados no servidor.",
		},
		checkTokenExpiry(input.account.tokenExpiresAt, now),
	];

	if (!input.accessToken) {
		checks.push({
			key: "token",
			label: "Token e perfil",
			status: "erro",
			detail:
				"Token da conta indisponível (desconectada ou chave de cifragem trocada). Reconecte o Instagram.",
		});
		return summarize(input.account.username, now, checks);
	}
	const accessToken = input.accessToken;
	const igUserId = input.account.igUserId;

	const [profile, media, webhook, menu, iceBreakers] = await Promise.all([
		runCheck("perfil", "Token e perfil", async () => {
			const result = await input.client.getProfile(accessToken);
			return {
				status: "ok" as const,
				detail: `Conectado como @${result.username}${result.name ? ` (${result.name})` : ""}.`,
			};
		}),
		runCheck("midia", "Posts, reels e stories", async () => {
			const items = await input.client.listMedia({ igUserId, accessToken });
			return items.length
				? {
						status: "ok" as const,
						detail: `${items.length} mídia(s) retornada(s) pela Meta.`,
					}
				: {
						status: "aviso" as const,
						detail:
							"Conexão ok, mas nenhuma mídia retornou (conta sem posts/stories ativos?).",
					};
		}),
		runCheck("webhook", "Webhook (comentários e DMs)", async () => {
			const apps = await input.client.getSubscribedApps({
				igUserId,
				accessToken,
			});
			if (apps.length > 0) {
				return {
					status: "ok" as const,
					detail: input.account.webhookSubscribedAt
						? `Assinatura ativa na Meta (salva localmente desde ${formatDate(input.account.webhookSubscribedAt)}).`
						: "Assinatura ativa na Meta.",
				};
			}
			return {
				status: "aviso" as const,
				detail: input.account.webhookSubscribedAt
					? "Há data local de assinatura, mas a Meta não retornou assinatura ativa. Reconecte a conta para assinar de novo."
					: "Nenhuma assinatura ativa retornada pela Meta. Reconecte a conta para assinar os webhooks.",
			};
		}),
		runCheck("menu", "Menu persistente", async () => {
			const data = await input.client.getMessengerProfile({
				igUserId,
				accessToken,
				fields: "persistent_menu",
			});
			return data[0]?.persistent_menu
				? {
						status: "ok" as const,
						detail: "Menu publicado encontrado na Meta.",
					}
				: {
						status: "aviso" as const,
						detail: "Nenhum menu publicado (opcional — configure abaixo).",
					};
		}),
		runCheck("ice_breakers", "Ice breakers (perguntas iniciais)", async () => {
			const data = await input.client.getMessengerProfile({
				igUserId,
				accessToken,
				fields: "ice_breakers",
			});
			return data[0]?.ice_breakers
				? {
						status: "ok" as const,
						detail: "Perguntas iniciais publicadas encontradas na Meta.",
					}
				: {
						status: "aviso" as const,
						detail:
							"Nenhuma pergunta inicial publicada (opcional — configure abaixo).",
					};
		}),
	]);
	checks.push(profile, media, webhook, menu, iceBreakers);
	return summarize(input.account.username, now, checks);
}

function summarize(
	username: string,
	now: Date,
	checks: DiagnosticCheck[],
): InstagramDiagnostics {
	const errors = checks.filter((check) => check.status === "erro").length;
	const warnings = checks.filter((check) => check.status === "aviso").length;
	return {
		username,
		checkedAt: now.toISOString(),
		checks,
		summary:
			errors > 0
				? {
						status: "erro",
						label: `${errors} erro(s) — corrija para automatizar`,
					}
				: warnings > 0
					? {
							status: "aviso",
							label: `${warnings} aviso(s) — dá para usar, vale revisar`,
						}
					: { status: "ok", label: "Tudo certo" },
	};
}
