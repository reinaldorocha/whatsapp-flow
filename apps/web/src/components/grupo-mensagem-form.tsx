import { Input } from "@whatsapp-flow/ui/components/input";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import {
	CaixaSelecao,
	Campo,
	Selecao,
} from "@/components/controles-formulario";
import { MediaUpload } from "@/components/media-upload";

/**
 * Formulário compartilhado da mensagem manual para grupo (frente B):
 * usado na resposta da conversa do grupo e no disparo para vários
 * grupos. Tipos: texto, imagem, vídeo, áudio, documento, figurinha e
 * link com prévia; menções a todos ou a participantes selecionados.
 */

export type GrupoMensagemTipo =
	| "text"
	| "image"
	| "video"
	| "audio"
	| "document"
	| "sticker"
	| "link-preview";

export type GrupoMensagemValor = {
	type: GrupoMensagemTipo;
	text: string;
	mediaUrl: string;
	fileName: string;
	mimetype: string;
	linkUrl: string;
	linkTitle: string;
	linkDescription: string;
	mentionMode: "nenhuma" | "todos" | "selecionados";
	mentionJids: string[];
};

export const GRUPO_MENSAGEM_INICIAL: GrupoMensagemValor = {
	type: "text",
	text: "",
	mediaUrl: "",
	fileName: "",
	mimetype: "",
	linkUrl: "",
	linkTitle: "",
	linkDescription: "",
	mentionMode: "nenhuma",
	mentionJids: [],
};

export type GrupoParticipanteOpcao = {
	jid: string;
	name: string | null;
	phone: string | null;
};

const TIPO_OPCOES = [
	{ value: "text", label: "Texto" },
	{ value: "image", label: "Imagem" },
	{ value: "video", label: "Vídeo" },
	{ value: "audio", label: "Áudio" },
	{ value: "document", label: "Documento" },
	{ value: "sticker", label: "Figurinha" },
	{ value: "link-preview", label: "Link com prévia" },
];

const ACCEPT: Partial<Record<GrupoMensagemTipo, string>> = {
	image: "image/*",
	video: "video/*",
	audio: "audio/*",
	sticker: "image/webp,image/png,image/jpeg",
	document: "*/*",
};

/** Erro em pt-BR para mostrar antes de enviar, ou null. */
export function validarGrupoMensagem(valor: GrupoMensagemValor): string | null {
	if (valor.type === "text" && !valor.text.trim()) {
		return "Escreva uma mensagem antes de enviar.";
	}
	if (
		["image", "video", "audio", "document", "sticker"].includes(valor.type) &&
		!valor.mediaUrl.trim()
	) {
		return "Envie o arquivo ou informe a URL da mídia.";
	}
	if (valor.type === "link-preview" && !valor.linkUrl.trim()) {
		return "Informe a URL do link com prévia.";
	}
	if (valor.mentionMode === "selecionados" && valor.mentionJids.length === 0) {
		return "Selecione ao menos um participante para mencionar.";
	}
	return null;
}

export function GrupoMensagemForm({
	valor,
	onChange,
	participantes,
	participantesCarregando = false,
	idPrefixo = "grupo-mensagem",
}: {
	valor: GrupoMensagemValor;
	onChange: (valor: GrupoMensagemValor) => void;
	/** Participantes conhecidos para menção selecionada (pode ser vazio). */
	participantes: GrupoParticipanteOpcao[];
	participantesCarregando?: boolean;
	idPrefixo?: string;
}) {
	const set = (patch: Partial<GrupoMensagemValor>) =>
		onChange({ ...valor, ...patch });
	const comMidia = ["image", "video", "audio", "document", "sticker"].includes(
		valor.type,
	);
	const comLegenda = [
		"text",
		"image",
		"video",
		"document",
		"link-preview",
	].includes(valor.type);

	return (
		<div className="flex flex-col gap-3">
			<Campo label="Tipo de mensagem" htmlFor={`${idPrefixo}-tipo`}>
				<Selecao
					id={`${idPrefixo}-tipo`}
					value={valor.type}
					onChange={(type) => set({ type: type as GrupoMensagemTipo })}
					options={TIPO_OPCOES}
				/>
			</Campo>

			{comMidia ? (
				<Campo
					label="Arquivo"
					hint="Envie o arquivo ou cole uma URL pública https."
				>
					<MediaUpload
						accept={ACCEPT[valor.type]}
						label="Arquivo da mensagem"
						value={valor.mediaUrl}
						onUrlChange={(mediaUrl) => set({ mediaUrl })}
						onUploaded={(media) =>
							set({
								mediaUrl: media.url,
								fileName: media.fileName,
								mimetype: media.mimeType,
							})
						}
					/>
				</Campo>
			) : null}

			{valor.type === "document" ? (
				<Campo label="Nome do arquivo" htmlFor={`${idPrefixo}-arquivo`}>
					<Input
						id={`${idPrefixo}-arquivo`}
						className="h-8 text-xs"
						placeholder="catalogo.pdf"
						value={valor.fileName}
						onChange={(e) => set({ fileName: e.target.value })}
					/>
				</Campo>
			) : null}

			{valor.type === "link-preview" ? (
				<>
					<Campo label="URL do link" htmlFor={`${idPrefixo}-link`}>
						<Input
							id={`${idPrefixo}-link`}
							className="h-8 text-xs"
							placeholder="https://exemplo.com/oferta"
							value={valor.linkUrl}
							onChange={(e) => set({ linkUrl: e.target.value })}
						/>
					</Campo>
					<div className="grid gap-3 sm:grid-cols-2">
						<Campo
							label="Título da prévia (opcional)"
							htmlFor={`${idPrefixo}-titulo`}
						>
							<Input
								id={`${idPrefixo}-titulo`}
								className="h-8 text-xs"
								value={valor.linkTitle}
								onChange={(e) => set({ linkTitle: e.target.value })}
							/>
						</Campo>
						<Campo
							label="Descrição da prévia (opcional)"
							htmlFor={`${idPrefixo}-descricao`}
						>
							<Input
								id={`${idPrefixo}-descricao`}
								className="h-8 text-xs"
								value={valor.linkDescription}
								onChange={(e) => set({ linkDescription: e.target.value })}
							/>
						</Campo>
					</div>
				</>
			) : null}

			{comLegenda ? (
				<Campo
					label={valor.type === "text" ? "Mensagem" : "Legenda (opcional)"}
					htmlFor={`${idPrefixo}-texto`}
				>
					<Textarea
						id={`${idPrefixo}-texto`}
						className="min-h-20 text-xs"
						placeholder="Escreva a mensagem para o grupo…"
						value={valor.text}
						onChange={(e) => set({ text: e.target.value })}
					/>
				</Campo>
			) : null}

			<Campo
				label="Mencionar participantes"
				htmlFor={`${idPrefixo}-mencao`}
				hint="A menção notifica a pessoa mesmo com o grupo silenciado. Em áudio, documento e figurinha a menção vai no contexto da mensagem, sem texto visível."
			>
				<Selecao
					id={`${idPrefixo}-mencao`}
					value={valor.mentionMode}
					onChange={(mentionMode) =>
						set({
							mentionMode: mentionMode as GrupoMensagemValor["mentionMode"],
						})
					}
					options={[
						{ value: "nenhuma", label: "Não mencionar ninguém" },
						{ value: "todos", label: "Mencionar todos (@all)" },
						{ value: "selecionados", label: "Mencionar selecionados" },
					]}
				/>
			</Campo>

			{valor.mentionMode === "selecionados" ? (
				participantesCarregando ? (
					<p className="text-muted-foreground text-xs">
						Carregando participantes…
					</p>
				) : participantes.length === 0 ? (
					<p className="text-muted-foreground text-xs">
						Nenhum participante conhecido ainda. Sincronize o grupo pelo
						WhatsApp ou use “Mencionar todos”.
					</p>
				) : (
					<div className="max-h-40 overflow-y-auto rounded-md border p-2">
						<div className="flex flex-col gap-1.5">
							{participantes.map((participante) => (
								<CaixaSelecao
									key={participante.jid}
									checked={valor.mentionJids.includes(participante.jid)}
									onChange={(checked) =>
										set({
											mentionJids: checked
												? [...valor.mentionJids, participante.jid]
												: valor.mentionJids.filter(
														(jid) => jid !== participante.jid,
													),
										})
									}
								>
									{participante.name ?? participante.phone ?? participante.jid}
									{participante.name && participante.phone
										? ` · ${participante.phone}`
										: ""}
								</CaixaSelecao>
							))}
						</div>
					</div>
				)
			) : null}
		</div>
	);
}
