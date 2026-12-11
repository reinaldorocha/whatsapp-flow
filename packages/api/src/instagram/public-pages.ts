/**
 * Páginas públicas de privacidade e exclusão de dados (frente Instagram,
 * item 10) — URLs exigidas pela Meta para publicar o app. HTML simples,
 * em pt-BR, com nome e contato configuráveis por organização
 * (instagram_public_page_settings). Sem dados pessoais na página.
 */

export type PublicPageInfo = {
	/** Nome da organização/empresa exibido. */
	displayName: string;
	contactEmail: string | null;
	privacyExtra?: string | null;
};

export function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function pageShell(title: string, body: string): string {
	return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; background: #f8fafc; color: #0f172a; }
main { max-width: 760px; margin: 0 auto; padding: 40px 20px 64px; line-height: 1.65; }
h1 { font-size: 28px; margin-bottom: 4px; }
h2 { font-size: 19px; margin-top: 32px; }
p, li { font-size: 16px; }
.muted { color: #475569; }
.card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px 24px; margin-top: 20px; }
a { color: #1d4ed8; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

function contactLine(info: PublicPageInfo): string {
	return info.contactEmail
		? `<p>Para falar sobre privacidade ou pedir a exclusão dos seus dados, escreva para <a href="mailto:${escapeHtml(info.contactEmail)}">${escapeHtml(info.contactEmail)}</a>.</p>`
		: "<p>Para falar sobre privacidade ou pedir a exclusão dos seus dados, responda na conversa do Instagram ou do WhatsApp por onde você falou com a gente.</p>";
}

export function renderPrivacyPage(info: PublicPageInfo): string {
	const name = escapeHtml(info.displayName);
	const extra = info.privacyExtra?.trim()
		? `<div class="card"><h2>Informações adicionais</h2>${info.privacyExtra
				.trim()
				.split(/\n{2,}/)
				.map(
					(paragraph) =>
						`<p>${escapeHtml(paragraph).replaceAll("\n", "<br />")}</p>`,
				)
				.join("")}</div>`
		: "";
	return pageShell(
		`Política de Privacidade — ${info.displayName}`,
		`<h1>Política de Privacidade</h1>
<p class="muted">${name} · atendimento e automações no Instagram e no WhatsApp</p>
<div class="card">
<h2>Quais dados tratamos</h2>
<p>Quando você comenta em uma publicação, responde a um story ou chama no direct do Instagram (ou no WhatsApp), tratamos os dados necessários para responder e dar continuidade ao atendimento:</p>
<ul>
<li>nome de usuário, nome de perfil e foto de perfil públicos da sua conta;</li>
<li>o conteúdo das mensagens e comentários que você envia;</li>
<li>etiquetas (tags) de organização do atendimento, como interesse em um produto;</li>
<li>quando você informa voluntariamente, e-mail e telefone para vincular o atendimento.</li>
</ul>
<h2>Para que usamos</h2>
<ul>
<li>responder suas mensagens e comentários, inclusive com automações que você acionou (por exemplo, ao comentar uma palavra-chave);</li>
<li>organizar o atendimento e o histórico da conversa;</li>
<li>enviar as informações que você pediu (links, catálogos, lembretes dentro da janela permitida pela Meta).</li>
</ul>
<p>Você pode parar de receber mensagens automáticas a qualquer momento enviando <strong>parar</strong> na conversa. Para voltar a receber, envie <strong>começar</strong>.</p>
<h2>Compartilhamento</h2>
<p>Não vendemos seus dados. O tratamento acontece nas plataformas da Meta (Instagram/WhatsApp) e no sistema de atendimento de ${name}. Só compartilhamos dados quando exigido por lei ou para prestar o serviço que você pediu.</p>
<h2>Retenção e segurança</h2>
<p>Mantemos o histórico enquanto durar o relacionamento de atendimento e pelo prazo necessário para cumprir obrigações legais. Tokens de acesso das contas conectadas são guardados cifrados e nunca são exibidos nas telas do sistema.</p>
<h2>Seus direitos</h2>
<p>Você pode pedir acesso, correção ou exclusão dos seus dados, conforme a Lei Geral de Proteção de Dados (LGPD).</p>
${contactLine(info)}
</div>
${extra}`,
	);
}

export function renderDataDeletionPage(info: PublicPageInfo): string {
	const name = escapeHtml(info.displayName);
	return pageShell(
		`Exclusão de dados — ${info.displayName}`,
		`<h1>Exclusão de dados</h1>
<p class="muted">${name} · como pedir a remoção dos seus dados</p>
<div class="card">
<h2>Como pedir</h2>
${contactLine(info)}
<p>Informe seu nome de usuário do Instagram (e/ou o telefone do WhatsApp) e diga que quer a exclusão dos dados. Para confirmar que é você, podemos pedir que a solicitação venha da própria conta/conversa.</p>
<h2>O que é excluído</h2>
<ul>
<li>seu cadastro de contato e etiquetas no sistema de atendimento;</li>
<li>o histórico de conversas e comentários guardado no sistema;</li>
<li>o vínculo entre seu Instagram e outros canais (e-mail/telefone).</li>
</ul>
<p>Dados que precisamos manter por obrigação legal ou fiscal são removidos assim que o prazo legal termina. Mensagens já entregues nas plataformas da Meta seguem as regras da própria Meta — você também pode apagar a conversa no aplicativo.</p>
<h2>Prazo</h2>
<p>Concluímos a exclusão em até 15 dias corridos após a confirmação do pedido e avisamos pelo mesmo canal da solicitação.</p>
<h2>Parar de receber mensagens</h2>
<p>Se você só quer parar de receber mensagens automáticas, envie <strong>parar</strong> na conversa do Instagram. Para voltar, envie <strong>começar</strong>.</p>
</div>`,
	);
}
