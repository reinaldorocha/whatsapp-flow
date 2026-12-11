import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@whatsapp-flow/ui/components/dialog";
import { AlertTriangle, MessagesSquare, Send, UsersRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
	GRUPO_MENSAGEM_INICIAL,
	GrupoMensagemForm,
	type GrupoMensagemValor,
	validarGrupoMensagem,
} from "@/components/grupo-mensagem-form";
import { useTRPC } from "@/utils/trpc";

/**
 * Conversa do grupo (frente B): histórico gravado no painel com o
 * participante remetente e a origem de cada mensagem (recebida,
 * automação, manual), participantes conhecidos e resposta manual com
 * os mesmos tipos/menções do disparo. Sem histórico gravado, o estado
 * vazio é honesto: mensagens antigas do WhatsApp não são importadas.
 */

const TIPO_ROTULOS: Record<string, string> = {
	text: "Texto",
	image: "Imagem",
	video: "Vídeo",
	audio: "Áudio",
	document: "Documento",
	sticker: "Figurinha",
	"link-preview": "Link com prévia",
};

function formatarHora(valor: string | Date) {
	const data = new Date(valor);
	return data.toLocaleString("pt-BR", {
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export function GrupoConversaDialog({
	tenantId,
	groupId,
	groupSubject,
	open,
	onOpenChange,
}: {
	tenantId: string;
	groupId: string | null;
	groupSubject: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const [mensagem, setMensagem] = useState<GrupoMensagemValor>(
		GRUPO_MENSAGEM_INICIAL,
	);
	const fimRef = useRef<HTMLDivElement>(null);

	const conversa = useQuery({
		...trpc.groupConversation.getConversation.queryOptions({
			tenantId,
			groupId: groupId ?? "",
			limit: 200,
		}),
		enabled: open && Boolean(groupId),
		refetchInterval: open ? 15000 : false,
	});

	const markRead = useMutation(
		trpc.groupConversation.markRead.mutationOptions(),
	);
	useEffect(() => {
		if (open && groupId) {
			markRead.mutate({ tenantId, groupId });
		}
		// Só ao abrir a conversa deste grupo.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, groupId, tenantId]);

	const mensagens = conversa.data?.messages ?? [];
	useEffect(() => {
		fimRef.current?.scrollIntoView({ block: "end" });
	}, [mensagens.length, open]);

	const enviar = useMutation(
		trpc.groupConversation.sendManualMessage.mutationOptions({
			onSuccess: (resultado) => {
				toast.success(
					resultado.warning
						? `Mensagem enviada. ${resultado.warning}`
						: "Mensagem enviada para o grupo",
				);
				setMensagem(GRUPO_MENSAGEM_INICIAL);
				void conversa.refetch();
				void queryClient.invalidateQueries({
					queryKey: trpc.groupConversation.listGroups.queryKey({ tenantId }),
				});
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const grupo = conversa.data?.group;
	const participantes = conversa.data?.participants ?? [];

	const handleEnviar = () => {
		if (!groupId) return;
		const erro = validarGrupoMensagem(mensagem);
		if (erro) {
			toast.error(erro);
			return;
		}
		enviar.mutate({ tenantId, groupId, message: mensagem });
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<MessagesSquare className="size-4" />
						{grupo?.subject ?? groupSubject}
					</DialogTitle>
					<DialogDescription>
						{grupo
							? `${grupo.participantCount} participantes · dispositivo ${grupo.deviceName} · ${
									grupo.provider === "meta_cloud"
										? "Meta oficial"
										: "WhatsApp QR (Baileys)"
								}${grupo.deviceStatus === "connected" ? " conectado" : " desconectado"}`
							: "Carregando conversa do grupo…"}
					</DialogDescription>
				</DialogHeader>

				{conversa.isLoading ? (
					<p className="py-10 text-center text-muted-foreground text-xs">
						Carregando histórico…
					</p>
				) : conversa.isError ? (
					<p className="py-10 text-center text-destructive text-xs">
						{conversa.error.message}
					</p>
				) : (
					<>
						<div className="flex max-h-[42vh] flex-col gap-2 overflow-y-auto rounded-md border bg-muted/20 p-3">
							{mensagens.length === 0 ? (
								<div className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
									<UsersRound className="size-7 opacity-40" />
									<p className="max-w-sm text-xs">
										Nenhuma mensagem gravada neste grupo ainda. O histórico
										começa a ser registrado a partir de agora (recebidas,
										automação e respostas manuais); mensagens antigas do
										WhatsApp não são importadas.
									</p>
								</div>
							) : (
								mensagens.map((item) => {
									const recebida = item.direction === "inbound";
									return (
										<div
											key={item.id}
											className={`flex ${recebida ? "justify-start" : "justify-end"}`}
										>
											<div
												className={`max-w-[85%] rounded-lg px-3 py-2 text-xs ${
													recebida ? "bg-background" : "bg-primary/10"
												}`}
											>
												<div className="mb-1 flex flex-wrap items-center gap-1.5">
													{recebida ? (
														<span className="font-medium">
															{item.groupSenderName ??
																item.groupSenderPhone ??
																item.groupSenderJid ??
																"Participante"}
															{item.groupSenderName && item.groupSenderPhone
																? ` · ${item.groupSenderPhone}`
																: ""}
														</span>
													) : (
														<span className="font-medium">
															{item.sentByName ?? "Você"}
															{item.flowName ? ` · fluxo ${item.flowName}` : ""}
														</span>
													)}
													<Badge
														variant="outline"
														className="h-4 px-1 text-[9px]"
													>
														{item.originLabel}
													</Badge>
													{item.messageType !== "text" ? (
														<Badge
															variant="secondary"
															className="h-4 px-1 text-[9px]"
														>
															{TIPO_ROTULOS[item.messageType] ??
																item.messageType}
														</Badge>
													) : null}
													{item.mentionAll ? (
														<Badge
															variant="secondary"
															className="h-4 px-1 text-[9px]"
														>
															Mencionou todos
														</Badge>
													) : item.mentionedJids?.length ? (
														<Badge
															variant="secondary"
															className="h-4 px-1 text-[9px]"
														>
															{item.mentionedJids.length} menção(ões)
														</Badge>
													) : null}
												</div>
												<p className="whitespace-pre-wrap break-words">
													{item.text ??
														`[${TIPO_ROTULOS[item.messageType] ?? item.messageType}]`}
												</p>
												{item.mediaUrl ? (
													<a
														href={item.mediaUrl}
														target="_blank"
														rel="noreferrer"
														className="mt-1 block truncate text-primary underline"
													>
														{item.mediaUrl}
													</a>
												) : null}
												{item.error ? (
													<p className="mt-1 text-destructive">{item.error}</p>
												) : null}
												<p className="mt-1 text-[10px] text-muted-foreground">
													{formatarHora(item.createdAt)}
													{item.groupBroadcastId ? " · disparo manual" : ""}
												</p>
											</div>
										</div>
									);
								})
							)}
							<div ref={fimRef} />
						</div>

						{conversa.data?.hasMoreMessages ? (
							<p className="text-[11px] text-muted-foreground">
								Mostrando as mensagens mais recentes gravadas.
							</p>
						) : null}

						{conversa.data && !conversa.data.canReply ? (
							<div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
								<AlertTriangle className="mt-0.5 size-4 shrink-0" />
								<p>{conversa.data.replyBlockReason}</p>
							</div>
						) : (
							<div className="flex flex-col gap-3">
								<GrupoMensagemForm
									valor={mensagem}
									onChange={setMensagem}
									participantes={participantes}
									idPrefixo="grupo-conversa"
								/>
								<div className="flex justify-end">
									<Button
										type="button"
										size="sm"
										disabled={enviar.isPending}
										onClick={handleEnviar}
									>
										<Send className="size-3.5" />
										{enviar.isPending ? "Enviando…" : "Responder no grupo"}
									</Button>
								</div>
							</div>
						)}
					</>
				)}
			</DialogContent>
		</Dialog>
	);
}
