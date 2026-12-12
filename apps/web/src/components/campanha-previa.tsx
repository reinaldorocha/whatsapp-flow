import { CheckCheck, Mail } from "lucide-react";

/**
 * Prévia da mensagem da campanha: moldura de celular estilo WhatsApp ou
 * cartão de e-mail, com as variáveis substituídas por um exemplo e o
 * rodapé de opt-out que o servidor acrescenta no envio real.
 */

const EXEMPLO: Record<string, string> = {
	nome: "Maria Silva",
	primeiro_nome: "Maria",
	telefone: "(86) 99999-0000",
	email: "maria@exemplo.com.br",
	grupo: "Clientes VIP",
	nome_grupo: "Clientes VIP",
};

export function substituirVariaveisExemplo(texto: string): string {
	return texto.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (inteiro, chave) => {
		return EXEMPLO[chave as string] ?? inteiro;
	});
}

function corpoWhatsapp(body: string, semParar = false): string {
	const texto = substituirVariaveisExemplo(body.trim());
	if (!texto) return "Sua mensagem aparece aqui…";
	if (semParar) return texto;
	// Mesmo critério do servidor: acrescenta a instrução se não houver "PARAR".
	return /\bparar\b/i.test(texto)
		? texto
		: `${texto}\n\nResponda PARAR para não receber mais mensagens.`;
}

export function PreviaMensagemCampanha({
	channel,
	body,
	subject,
	senderName,
	fromAddress,
	paraGrupos = false,
	messageType = "texto",
	mediaUrl,
}: {
	channel: "whatsapp" | "email";
	body: string;
	subject: string;
	senderName?: string;
	fromAddress?: string | null;
	/** Campanha de grupos: sem instrução PARAR na prévia. */
	paraGrupos?: boolean;
	messageType?:
		| "texto"
		| "imagem"
		| "link"
		| "video"
		| "audio"
		| "documento"
		| "figurinha";
	mediaUrl?: string;
}) {
	if (channel === "whatsapp") {
		return (
			<div className="mx-auto w-full max-w-72">
				<div className="overflow-hidden rounded-[1.75rem] border-4 border-foreground/70 shadow-sm">
					<div className="flex items-center gap-2 bg-emerald-800 px-3 py-2 text-white dark:bg-emerald-900">
						<span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 font-semibold text-xs">
							{(senderName?.trim()[0] ?? "S").toUpperCase()}
						</span>
						<span className="min-w-0">
							<span className="block truncate font-medium text-xs">
								{senderName?.trim() || "Sua empresa"}
							</span>
							<span className="block text-[10px] text-emerald-100">online</span>
						</span>
					</div>
					<div className="min-h-48 bg-[#ece5dd] p-3 dark:bg-[#0b141a]">
						<div className="ml-auto w-fit max-w-[90%] rounded-lg rounded-tr-none bg-[#d9fdd3] px-2.5 py-2 shadow-sm dark:bg-[#005c4b]">
							<p className="whitespace-pre-wrap break-words text-[13px] text-neutral-900 leading-snug dark:text-neutral-50">
								{messageType === "imagem" && mediaUrl ? (
									<span className="mb-1 block break-all rounded bg-black/5 px-2 py-6 text-center text-[11px] text-neutral-500">
										Imagem: {mediaUrl}
									</span>
								) : null}
								{corpoWhatsapp(body, paraGrupos)}
								{messageType === "link" && mediaUrl ? (
									<span className="mt-1 block break-all text-[11px] text-sky-700 underline">
										{mediaUrl}
									</span>
								) : null}
							</p>
							<p className="mt-1 flex items-center justify-end gap-1 text-[10px] text-neutral-500 dark:text-neutral-300">
								09:41
								<CheckCheck className="size-3.5 text-sky-500" />
							</p>
						</div>
					</div>
				</div>
				<p className="mt-2 text-center text-[11px] text-muted-foreground">
					Prévia com dados de exemplo (Maria Silva). A instrução de PARAR é
					acrescentada automaticamente se não estiver no texto.
				</p>
			</div>
		);
	}

	const assunto = substituirVariaveisExemplo(subject.trim()) || "(sem assunto)";
	const texto =
		substituirVariaveisExemplo(body.trim()) || "Sua mensagem aparece aqui…";
	return (
		<div className="mx-auto w-full max-w-md">
			<div className="overflow-hidden rounded-lg border shadow-sm">
				<div className="flex flex-col gap-1 border-b bg-muted/40 p-3">
					<p className="flex items-center gap-1.5 font-semibold text-sm">
						<Mail className="size-4 shrink-0" />
						<span className="min-w-0 break-words">{assunto}</span>
					</p>
					<p className="break-all text-[11px] text-muted-foreground">
						De: {senderName?.trim() || "Sua empresa"}
						{fromAddress ? ` <${fromAddress}>` : ""} · Para: Maria Silva
						&lt;maria@exemplo.com.br&gt;
					</p>
				</div>
				<div className="bg-background p-3">
					<p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
						{texto}
					</p>
					<p className="mt-4 border-t pt-2 text-[11px] text-muted-foreground">
						---
						<br />
						Você recebeu este e-mail porque já teve contato com a gente. Para
						não receber mais campanhas,{" "}
						<span className="underline underline-offset-2">descadastre-se</span>
						.
					</p>
				</div>
			</div>
			<p className="mt-2 text-center text-[11px] text-muted-foreground">
				Prévia com dados de exemplo (Maria Silva). O link de descadastro é
				acrescentado automaticamente no envio.
			</p>
		</div>
	);
}
