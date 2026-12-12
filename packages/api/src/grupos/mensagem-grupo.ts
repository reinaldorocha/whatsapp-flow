import { renderCampaignTemplate } from "../campaigns/protections";

/**
 * Mensagem para grupo (agendamento e campanha): texto, imagem (URL
 * pública https + legenda) ou link com prévia — os tipos que o envio
 * Baileys existente (`sendDeviceMessage`) já suporta.
 */

export type TipoMensagemGrupo =
	| "texto"
	| "imagem"
	| "link"
	| "video"
	| "audio"
	| "documento"
	| "figurinha";

export type MensagemGrupo = {
	messageType: TipoMensagemGrupo;
	body: string;
	mediaUrl?: string | null;
};

/** Variáveis disponíveis no texto enviado ao grupo. */
export function variaveisDoGrupo(nomeGrupo: string | null | undefined) {
	return {
		grupo: nomeGrupo?.trim() ?? "",
		nome_grupo: nomeGrupo?.trim() ?? "",
	};
}

export function renderizarMensagemGrupo(
	mensagem: MensagemGrupo,
	nomeGrupo: string | null | undefined,
): MensagemGrupo {
	return {
		messageType: mensagem.messageType,
		body: renderCampaignTemplate(mensagem.body, variaveisDoGrupo(nomeGrupo)),
		mediaUrl: mensagem.mediaUrl ?? null,
	};
}

/** Valida tipo/URL; retorna mensagem em pt-BR ou null se estiver ok. */
export function validarMensagemGrupo(mensagem: MensagemGrupo): string | null {
	if (!mensagem.body.trim()) {
		return mensagem.messageType === "imagem"
			? "Escreva a legenda da imagem (pode ser curta)"
			: "Escreva a mensagem";
	}
	if (mensagem.body.trim().length > 4000) {
		return "A mensagem pode ter no máximo 4000 caracteres";
	}
	if (mensagem.messageType !== "texto") {
		const url = mensagem.mediaUrl?.trim() ?? "";
		if (!/^https:\/\//i.test(url)) {
			return mensagem.messageType === "imagem"
				? "Informe a URL pública (https) da imagem"
				: "Informe a URL pública (https) do link";
		}
	}
	return null;
}

/** Avisos de risco obrigatórios nas telas de grupo. */
export const AVISOS_RISCO_GRUPOS = [
	"Enviar para vários grupos pelo WhatsApp pode banir o número, principalmente na conexão não oficial (QR/Baileys). Use intervalo aleatório entre grupos, teto diário baixo e um número separado se o volume for alto.",
	"Só envie para grupos em que você é administrador ou membro legítimo e onde esse tipo de mensagem é bem-vindo. Spam em grupo gera denúncia e remoção, e acelera o banimento.",
	"Grupos só funcionam na conexão por QR (Baileys). A API oficial da Meta não envia mensagens para grupos.",
] as const;

export const AVISO_META_GRUPOS =
	"Este dispositivo usa a API oficial da Meta, que não envia mensagens para grupos do WhatsApp. Selecione um dispositivo conectado por QR (Baileys) para agendar/campanhar em grupos.";
