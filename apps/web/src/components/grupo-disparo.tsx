import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@whatsapp-flow/ui/components/dialog";
import { Input } from "@whatsapp-flow/ui/components/input";
import {
	AlertTriangle,
	CheckCircle2,
	Loader2,
	Send,
	XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CaixaSelecao, Campo } from "@/components/controles-formulario";
import {
	GRUPO_MENSAGEM_INICIAL,
	GrupoMensagemForm,
	type GrupoMensagemValor,
	validarGrupoMensagem,
} from "@/components/grupo-mensagem-form";
import { useTRPC } from "@/utils/trpc";

/**
 * Disparo manual para grupos (frente B): seleção múltipla de grupos
 * e/ou por tag, mensagem (texto/mídia/figurinha/link/menções),
 * intervalo aleatório entre grupos, revisão com confirmação mostrando
 * quantos grupos recebem, aviso de risco de banimento e relatório de
 * sucesso/erro por grupo (o envio roda em segundo plano, um grupo por
 * vez, e cada envio entra no histórico do grupo).
 */

type Etapa = "montar" | "revisar" | "relatorio";

const STATUS_ROTULOS: Record<string, string> = {
	pendente: "Pendente",
	enviando: "Enviando",
	enviado: "Enviado",
	erro: "Erro",
	concluido: "Concluído",
	concluido_com_erros: "Concluído com erros",
};

export function GrupoDisparoDialog({
	tenantId,
	onConcluido,
}: {
	tenantId: string;
	onConcluido?: () => void;
}) {
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const [etapa, setEtapa] = useState<Etapa>("montar");
	const [busca, setBusca] = useState("");
	const [groupIds, setGroupIds] = useState<string[]>([]);
	const [tagIds, setTagIds] = useState<string[]>([]);
	const [mensagem, setMensagem] = useState<GrupoMensagemValor>(
		GRUPO_MENSAGEM_INICIAL,
	);
	const [intervaloMin, setIntervaloMin] = useState(5);
	const [intervaloMax, setIntervaloMax] = useState(15);
	const [confirmado, setConfirmado] = useState(false);
	const [broadcastId, setBroadcastId] = useState<string | null>(null);

	const grupos = useQuery({
		...trpc.groupConversation.listGroups.queryOptions({
			tenantId,
			limit: 500,
		}),
		enabled: open,
	});
	const tags = useQuery({
		...trpc.groupConversation.listGroupTags.queryOptions({ tenantId }),
		enabled: open,
	});
	const selecaoVazia = groupIds.length === 0 && tagIds.length === 0;
	const preview = useQuery({
		...trpc.groupConversation.previewBroadcast.queryOptions({
			tenantId,
			groupIds,
			tagIds,
		}),
		enabled: open && !selecaoVazia,
	});
	const targetIds = useMemo(
		() => preview.data?.targets.map((group) => group.id) ?? groupIds,
		[preview.data, groupIds],
	);
	const participantes = useQuery({
		...trpc.groupConversation.listParticipants.queryOptions({
			tenantId,
			groupIds: targetIds.slice(0, 200),
		}),
		enabled:
			open && mensagem.mentionMode === "selecionados" && targetIds.length > 0,
	});

	const relatorio = useQuery({
		...trpc.groupConversation.getBroadcast.queryOptions({
			tenantId,
			broadcastId: broadcastId ?? "",
		}),
		enabled: open && etapa === "relatorio" && Boolean(broadcastId),
		refetchInterval: (query) => {
			const status = query.state.data?.broadcast.status;
			return status === "pendente" || status === "enviando" ? 3000 : false;
		},
	});

	const criar = useMutation(
		trpc.groupConversation.createBroadcast.mutationOptions({
			onSuccess: (resultado) => {
				setBroadcastId(resultado.broadcastId);
				setEtapa("relatorio");
				toast.success(
					`Disparo criado para ${resultado.totalGroups} grupo(s): ${resultado.pendingGroups} na fila, ${resultado.rejectedGroups} fora.`,
				);
				void queryClient.invalidateQueries({
					queryKey: trpc.groupConversation.listBroadcasts.queryKey({
						tenantId,
					}),
				});
				onConcluido?.();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const gruposFiltrados = (grupos.data ?? []).filter((grupo) =>
		grupo.subject.toLowerCase().includes(busca.trim().toLowerCase()),
	);
	const totalAlvos = preview.data?.totalTargets ?? 0;
	const totalSelecionados = preview.data?.totalSelected ?? 0;

	const alternar = (
		lista: string[],
		setLista: (lista: string[]) => void,
		id: string,
		checked: boolean,
	) => setLista(checked ? [...lista, id] : lista.filter((item) => item !== id));

	const irParaRevisao = () => {
		if (selecaoVazia) {
			toast.error("Selecione ao menos um grupo ou uma tag de grupo.");
			return;
		}
		const erroMensagem = validarGrupoMensagem(mensagem);
		if (erroMensagem) {
			toast.error(erroMensagem);
			return;
		}
		if (intervaloMin < 2 || intervaloMax < intervaloMin || intervaloMax > 300) {
			toast.error(
				"Intervalo entre grupos: mínimo de 2s, máximo maior ou igual ao mínimo e até 300s.",
			);
			return;
		}
		setConfirmado(false);
		setEtapa("revisar");
	};

	const fechar = (next: boolean) => {
		setOpen(next);
		if (!next) {
			setEtapa("montar");
			setConfirmado(false);
			setBroadcastId(null);
		}
	};

	return (
		<Dialog open={open} onOpenChange={fechar}>
			<DialogTrigger
				render={
					<Button type="button" size="sm">
						<Send className="size-3.5" />
						Disparar para grupos
					</Button>
				}
			/>
			<DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>Disparar mensagem para grupos</DialogTitle>
					<DialogDescription>
						Envio manual avulso para um ou vários grupos do WhatsApp QR
						(Baileys). Grupo não existe na Meta oficial. O envio roda em segundo
						plano, um grupo por vez, e fica registrado no histórico de cada
						grupo.
					</DialogDescription>
				</DialogHeader>

				<div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
					<AlertTriangle className="mt-0.5 size-4 shrink-0" />
					<p>
						<strong>Risco de banimento:</strong> disparar para muitos grupos
						pelo WhatsApp não oficial (QR) pode banir o número, principalmente
						com mensagem repetida ou intervalo curto. Use intervalo aleatório
						entre os grupos e só envie para grupos em que o número participa de
						verdade.
					</p>
				</div>

				{etapa === "montar" ? (
					<div className="flex flex-col gap-4">
						<Campo label="Grupos" hint="Selecione um ou vários grupos.">
							<Input
								className="mb-2 h-8 text-xs"
								aria-label="Buscar grupo"
								placeholder="Buscar grupo…"
								value={busca}
								onChange={(e) => setBusca(e.target.value)}
							/>
							<div className="max-h-48 overflow-y-auto rounded-md border p-2">
								{grupos.isLoading ? (
									<p className="text-muted-foreground text-xs">
										Carregando grupos…
									</p>
								) : gruposFiltrados.length === 0 ? (
									<p className="text-muted-foreground text-xs">
										Nenhum grupo encontrado nesta organização.
									</p>
								) : (
									<div className="flex flex-col gap-1.5">
										{gruposFiltrados.map((grupo) => (
											<CaixaSelecao
												key={grupo.id}
												checked={groupIds.includes(grupo.id)}
												onChange={(checked) =>
													alternar(groupIds, setGroupIds, grupo.id, checked)
												}
											>
												<span className="font-medium">{grupo.subject}</span>
												<span className="text-muted-foreground">
													{" "}
													· {grupo.participantCount} participantes ·{" "}
													{grupo.deviceName} ·{" "}
													{grupo.provider === "meta_cloud"
														? "Meta oficial (sem grupos)"
														: grupo.deviceStatus === "connected"
															? "conectado"
															: "desconectado"}
													{grupo.isMember ? "" : " · saiu do grupo"}
												</span>
											</CaixaSelecao>
										))}
									</div>
								)}
							</div>
						</Campo>

						{(tags.data ?? []).length > 0 ? (
							<Campo
								label="Ou por tag de grupo"
								hint="Entram todos os grupos com alguma das tags marcadas (sem duplicar quem já foi selecionado)."
							>
								<div className="flex flex-wrap gap-x-4 gap-y-1.5">
									{(tags.data ?? []).map((tagRow) => (
										<CaixaSelecao
											key={tagRow.id}
											checked={tagIds.includes(tagRow.id)}
											onChange={(checked) =>
												alternar(tagIds, setTagIds, tagRow.id, checked)
											}
										>
											{tagRow.name} ({tagRow.groupCount})
										</CaixaSelecao>
									))}
								</div>
							</Campo>
						) : null}

						{!selecaoVazia ? (
							<div className="rounded-md border bg-muted/20 p-3 text-xs">
								{preview.isLoading ? (
									<p>Calculando seleção…</p>
								) : (
									<>
										<p>
											<strong>{totalAlvos}</strong> grupo(s) vão receber
											{totalSelecionados !== totalAlvos
												? ` de ${totalSelecionados} selecionado(s)`
												: ""}
											.
										</p>
										{(preview.data?.rejected ?? []).map(({ group, reason }) => (
											<p key={group.id} className="mt-1 text-destructive">
												Fora: {group.subject} — {reason}
											</p>
										))}
										{(preview.data?.warnings ?? []).map(
											({ group, warning }) => (
												<p key={group.id} className="mt-1 text-amber-600">
													{group.subject}: {warning}
												</p>
											),
										)}
									</>
								)}
							</div>
						) : null}

						<GrupoMensagemForm
							valor={mensagem}
							onChange={setMensagem}
							participantes={participantes.data ?? []}
							participantesCarregando={participantes.isLoading}
							idPrefixo="grupo-disparo"
						/>
						{mensagem.mentionMode === "selecionados" ? (
							<p className="text-[11px] text-muted-foreground">
								Num disparo para vários grupos, cada grupo menciona só os
								selecionados que participam dele.
							</p>
						) : null}

						<div className="grid gap-3 sm:grid-cols-2">
							<Campo
								label="Intervalo mínimo entre grupos (segundos)"
								htmlFor="grupo-disparo-intervalo-min"
								hint="O sistema sorteia um intervalo entre o mínimo e o máximo antes de cada grupo."
							>
								<Input
									id="grupo-disparo-intervalo-min"
									type="number"
									min={2}
									max={300}
									className="h-8 text-xs"
									value={intervaloMin}
									onChange={(e) => setIntervaloMin(Number(e.target.value))}
								/>
							</Campo>
							<Campo
								label="Intervalo máximo entre grupos (segundos)"
								htmlFor="grupo-disparo-intervalo-max"
							>
								<Input
									id="grupo-disparo-intervalo-max"
									type="number"
									min={2}
									max={300}
									className="h-8 text-xs"
									value={intervaloMax}
									onChange={(e) => setIntervaloMax(Number(e.target.value))}
								/>
							</Campo>
						</div>
					</div>
				) : null}

				{etapa === "revisar" ? (
					<div className="flex flex-col gap-3 text-xs">
						<p>
							Você está prestes a disparar esta mensagem para{" "}
							<strong>{totalAlvos} grupo(s)</strong>
							{(preview.data?.rejected.length ?? 0) > 0
								? ` (${preview.data?.rejected.length} selecionado(s) ficam fora, ver abaixo)`
								: ""}
							, com intervalo aleatório de {intervaloMin}–{intervaloMax}s entre
							os grupos.
						</p>
						<div className="max-h-40 overflow-y-auto rounded-md border p-2">
							{(preview.data?.targets ?? []).map((group) => (
								<p key={group.id}>• {group.subject}</p>
							))}
							{(preview.data?.rejected ?? []).map(({ group, reason }) => (
								<p key={group.id} className="text-destructive">
									• {group.subject} — fora: {reason}
								</p>
							))}
						</div>
						<div className="rounded-md border bg-muted/20 p-3">
							<p className="font-medium">Mensagem</p>
							<p className="mt-1 whitespace-pre-wrap break-words">
								{mensagem.text ||
									mensagem.mediaUrl ||
									mensagem.linkUrl ||
									"(mídia)"}
							</p>
							<p className="mt-1 text-muted-foreground">
								Menção:{" "}
								{mensagem.mentionMode === "todos"
									? "todos os participantes"
									: mensagem.mentionMode === "selecionados"
										? `${mensagem.mentionJids.length} participante(s) selecionado(s)`
										: "ninguém"}
							</p>
						</div>
						<CaixaSelecao checked={confirmado} onChange={setConfirmado}>
							Confirmo o disparo para {totalAlvos} grupo(s) e entendo o risco de
							banimento do número no WhatsApp não oficial.
						</CaixaSelecao>
					</div>
				) : null}

				{etapa === "relatorio" ? (
					<div className="flex flex-col gap-3 text-xs">
						{relatorio.isLoading || !relatorio.data ? (
							<p className="flex items-center gap-2">
								<Loader2 className="size-4 animate-spin" /> Carregando
								relatório…
							</p>
						) : (
							<>
								<p>
									Status:{" "}
									<Badge variant="outline">
										{STATUS_ROTULOS[relatorio.data.broadcast.status] ??
											relatorio.data.broadcast.status}
									</Badge>{" "}
									· {relatorio.data.broadcast.sentGroups} enviado(s) ·{" "}
									{relatorio.data.broadcast.failedGroups} erro(s) ·{" "}
									{relatorio.data.broadcast.totalGroups} grupo(s) no total
								</p>
								<div className="max-h-64 overflow-y-auto rounded-md border p-2">
									<div className="flex flex-col gap-1.5">
										{relatorio.data.recipients.map((recipient) => (
											<div
												key={recipient.id}
												className="flex items-start gap-2"
											>
												{recipient.status === "enviado" ? (
													<CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-green-600" />
												) : recipient.status === "erro" ? (
													<XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
												) : (
													<Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-muted-foreground" />
												)}
												<p className="min-w-0">
													<span className="font-medium">
														{recipient.groupSubject ?? recipient.groupJid}
													</span>{" "}
													—{" "}
													{STATUS_ROTULOS[recipient.status] ?? recipient.status}
													{recipient.error ? (
														<span className="text-destructive">
															{" "}
															· {recipient.error}
														</span>
													) : null}
												</p>
											</div>
										))}
									</div>
								</div>
								<p className="text-muted-foreground">
									Cada envio bem-sucedido entrou no histórico do grupo como
									mensagem manual. Você pode fechar esta janela: o disparo
									continua em segundo plano.
								</p>
							</>
						)}
					</div>
				) : null}

				<DialogFooter>
					{etapa === "montar" ? (
						<>
							<Button
								type="button"
								variant="outline"
								onClick={() => fechar(false)}
							>
								Cancelar
							</Button>
							<Button type="button" onClick={irParaRevisao}>
								Revisar disparo
								{totalAlvos > 0 ? ` (${totalAlvos} grupo(s))` : ""}
							</Button>
						</>
					) : null}
					{etapa === "revisar" ? (
						<>
							<Button
								type="button"
								variant="outline"
								onClick={() => setEtapa("montar")}
							>
								Voltar
							</Button>
							<Button
								type="button"
								disabled={!confirmado || criar.isPending || totalAlvos === 0}
								onClick={() =>
									criar.mutate({
										tenantId,
										groupIds,
										tagIds,
										message: mensagem,
										intervalMinSeconds: intervaloMin,
										intervalMaxSeconds: intervaloMax,
										confirmado: true,
									})
								}
							>
								<Send className="size-3.5" />
								{criar.isPending
									? "Criando disparo…"
									: `Disparar para ${totalAlvos} grupo(s)`}
							</Button>
						</>
					) : null}
					{etapa === "relatorio" ? (
						<Button type="button" onClick={() => fechar(false)}>
							Fechar
						</Button>
					) : null}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
