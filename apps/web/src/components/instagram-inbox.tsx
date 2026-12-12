import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Camera, PauseCircle, PlayCircle, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { pauseLabel } from "@/components/pausa-automacao";
import { useTRPC } from "@/utils/trpc";

/**
 * Caixa de entrada do Instagram (frente Instagram, item 3): conversas,
 * histórico, painel do contato e resposta manual de DM (pausa a
 * automação por 24h). Proteções de envio aparecem no painel: janela de
 * 24h da Meta e DMs enviadas na última hora (teto 200).
 */

const MESSAGE_TYPE_LABELS: Record<string, string> = {
	dm: "DM",
	story: "resposta a story",
	postback: "toque em botão",
	comentario: "comentário",
	"resposta-privada": "resposta privada",
};

export function InstagramInbox({
	tenantId,
	accountId,
	username,
}: {
	tenantId: string;
	accountId: string;
	username: string;
}) {
	const trpc = useTRPC();
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [draft, setDraft] = useState("");
	const [busca, setBusca] = useState("");
	const [filtro, setFiltro] = useState<
		"todas" | "ativas" | "pausadas" | "nao-lidas"
	>("todas");
	const [tagsDraft, setTagsDraft] = useState<string | null>(null);
	const {
		data: conversations = [],
		refetch: refetchConversations,
		isLoading,
	} = useQuery(
		trpc.instagramInbox.listConversations.queryOptions({
			tenantId,
			accountId,
			limit: 50,
		}),
	);
	const { data: conversation, refetch: refetchConversation } = useQuery({
		...trpc.instagramInbox.getConversation.queryOptions({
			tenantId,
			accountId,
			instagramContactId: selectedId ?? "",
			limit: 100,
		}),
		enabled: Boolean(selectedId),
	});
	const sendMut = useMutation(
		trpc.instagramInbox.sendManualMessage.mutationOptions({
			onSuccess: () => {
				toast.success("DM enviada · automação pausada por 24h");
				setDraft("");
				void refetchConversation();
				void refetchConversations();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const pauseMut = useMutation(
		trpc.instagramInbox.setPause.mutationOptions({
			onSuccess: (result) => {
				toast.success(
					result.pause
						? "Automação pausada para este contato"
						: "Automação retomada para este contato",
				);
				void refetchConversation();
				void refetchConversations();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const tagsMut = useMutation(
		trpc.instagramInbox.setContactTags.mutationOptions({
			onSuccess: () => {
				toast.success("Tags do contato atualizadas");
				setTagsDraft(null);
				void refetchConversation();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const conversasFiltradas = conversations.filter((item) => {
		if (filtro === "ativas" && item.pause) return false;
		if (filtro === "pausadas" && !item.pause) return false;
		if (filtro === "nao-lidas" && item.unreadCount === 0) return false;
		const termo = busca.trim().toLowerCase();
		if (!termo) return true;
		return [item.username, item.igsid, item.lastMessageText]
			.filter(Boolean)
			.some((valor) => String(valor).toLowerCase().includes(termo));
	});

	return (
		<div className="grid gap-4 lg:grid-cols-[320px_1fr]">
			<section className="flex flex-col gap-2 rounded-lg border p-3">
				<h2 className="flex items-center gap-2 font-semibold text-sm">
					<Camera className="size-4" /> Conversas de @{username}
				</h2>
				<Input
					aria-label="Buscar conversas"
					placeholder="Buscar conversas"
					value={busca}
					onChange={(event) => setBusca(event.target.value)}
					className="h-8 text-xs"
				/>
				<div className="flex flex-wrap gap-1">
					{(
						[
							["todas", "Todas"],
							["ativas", "Ativas"],
							["pausadas", "Pausadas"],
							["nao-lidas", "Não lidas"],
						] as const
					).map(([valor, rotulo]) => (
						<Button
							key={valor}
							type="button"
							size="sm"
							variant={filtro === valor ? "default" : "outline"}
							className="h-6 px-2 text-[11px]"
							onClick={() => setFiltro(valor)}
						>
							{rotulo}
						</Button>
					))}
				</div>
				{isLoading ? (
					<p className="text-muted-foreground text-xs">Carregando...</p>
				) : conversasFiltradas.length === 0 ? (
					<p className="text-muted-foreground text-xs">
						Nenhuma conversa neste filtro. Elas aparecem quando alguém comenta,
						responde a story ou chama na DM.
					</p>
				) : (
					conversasFiltradas.map((item) => (
						<button
							key={item.id}
							type="button"
							disabled={!item.instagramContactId}
							onClick={() => setSelectedId(item.instagramContactId)}
							className={`flex flex-col gap-0.5 rounded-md border p-2 text-left text-xs ${
								selectedId === item.instagramContactId
									? "border-primary bg-muted"
									: "hover:bg-muted/50"
							}`}
						>
							<span className="flex items-center gap-2 font-medium">
								@{item.username ?? item.igsid ?? "contato"}
								{item.unreadCount > 0 ? (
									<Badge className="h-4 px-1 text-[9px]">
										{item.unreadCount} nova(s)
									</Badge>
								) : null}
								{item.pause ? (
									<Badge variant="outline" className="h-4 px-1 text-[9px]">
										pausado
									</Badge>
								) : null}
								{item.optOut ? (
									<Badge variant="outline" className="h-4 px-1 text-[9px]">
										opt-out
									</Badge>
								) : null}
							</span>
							<span className="truncate text-muted-foreground">
								{item.lastMessageText ?? ""}
							</span>
							<span className="text-[10px] text-muted-foreground">
								{new Date(item.lastMessageAt).toLocaleString("pt-BR")}
							</span>
						</button>
					))
				)}
			</section>

			<section className="flex min-h-96 flex-col gap-3 rounded-lg border p-3">
				{!selectedId || !conversation ? (
					<p className="text-muted-foreground text-xs">
						Selecione uma conversa para ver o histórico, o painel do contato e
						responder manualmente.
					</p>
				) : (
					<>
						<div className="flex flex-wrap items-center gap-2 border-b pb-2 text-xs">
							<span className="font-semibold text-sm">
								@{conversation.contact.username ?? conversation.contact.igsid}
							</span>
							{conversation.contact.name ? (
								<span className="text-muted-foreground">
									{conversation.contact.name}
								</span>
							) : null}
							{conversation.contact.isFollower ? (
								<Badge variant="secondary" className="h-4 px-1 text-[9px]">
									segue o perfil
								</Badge>
							) : null}
							{conversation.contact.optOut ? (
								<Badge variant="outline" className="h-4 px-1 text-[9px]">
									opt-out
								</Badge>
							) : null}
							{conversation.contact.tags.map((tagName) => (
								<Badge
									key={tagName}
									variant="outline"
									className="h-4 px-1 text-[9px]"
								>
									{tagName}
								</Badge>
							))}
							<span className="text-muted-foreground">
								{conversation.contact.email ?? ""}
								{conversation.contact.phoneNumber
									? ` · ${conversation.contact.phoneNumber}`
									: ""}
							</span>
							<span className="ml-auto flex items-center gap-1">
								{conversation.pause ? (
									<>
										<Badge variant="outline" className="h-5 px-1.5 text-[10px]">
											{pauseLabel(conversation.pause.pausedUntil)}
										</Badge>
										<Button
											size="sm"
											variant="outline"
											className="h-7 gap-1 text-xs"
											disabled={pauseMut.isPending}
											onClick={() =>
												pauseMut.mutate({
													tenantId,
													accountId,
													instagramContactId: selectedId,
													hours: 0,
												})
											}
										>
											<PlayCircle className="size-3.5" /> Retomar automação
										</Button>
									</>
								) : (
									<Button
										size="sm"
										variant="outline"
										className="h-7 gap-1 text-xs"
										disabled={pauseMut.isPending}
										onClick={() =>
											pauseMut.mutate({
												tenantId,
												accountId,
												instagramContactId: selectedId,
												hours: 24,
												reason: "Pausa manual na caixa de entrada",
											})
										}
									>
										<PauseCircle className="size-3.5" /> Pausar 24h
									</Button>
								)}
							</span>
						</div>

						<p className="text-[11px] text-muted-foreground">
							{conversation.windowOpen
								? `Janela de 24h da Meta aberta até ${conversation.windowExpiresAt ? new Date(conversation.windowExpiresAt).toLocaleString("pt-BR") : ""}`
								: "Janela de 24h da Meta fechada: a DM só sai depois que a pessoa interagir de novo"}
							{` · ${conversation.outboundLastHour}/200 DMs enviadas na última hora`}
						</p>

						<div className="flex items-center gap-2">
							<Input
								aria-label="Tags do contato (separadas por vírgula)"
								placeholder="Tags separadas por vírgula"
								value={tagsDraft ?? conversation.contact.tags.join(", ")}
								onChange={(event) => setTagsDraft(event.target.value)}
								className="h-8 text-xs"
							/>
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="h-8 text-xs"
								disabled={tagsDraft === null || tagsMut.isPending}
								onClick={() =>
									tagsMut.mutate({
										tenantId,
										accountId,
										instagramContactId: selectedId,
										tagNames: (tagsDraft ?? "")
											.split(",")
											.map((name) => name.trim())
											.filter(Boolean),
									})
								}
							>
								Salvar tags
							</Button>
						</div>

						<div className="flex max-h-[420px] flex-1 flex-col gap-2 overflow-y-auto pr-1">
							{conversation.messages.length === 0 ? (
								<p className="text-muted-foreground text-xs">
									Sem mensagens registradas nesta conversa.
								</p>
							) : (
								conversation.messages.map((message) => (
									<div
										key={message.id}
										className={`max-w-[80%] rounded-lg px-3 py-2 text-xs ${
											message.direction === "outbound"
												? "self-end bg-primary text-primary-foreground"
												: "self-start bg-muted"
										}`}
									>
										<p className="whitespace-pre-wrap">
											{message.text ?? "(sem texto)"}
										</p>
										<p
											className={`mt-1 text-[10px] ${
												message.direction === "outbound"
													? "text-primary-foreground/70"
													: "text-muted-foreground"
											}`}
										>
											{MESSAGE_TYPE_LABELS[message.messageType] ??
												message.messageType}
											{" · "}
											{new Date(message.createdAt).toLocaleString("pt-BR")}
											{message.deliveryStatus === "bloqueada"
												? ` · bloqueada: ${message.error ?? ""}`
												: message.deliveryStatus === "erro"
													? ` · erro: ${message.error ?? ""}`
													: ""}
										</p>
									</div>
								))
							)}
						</div>

						<div className="flex items-center gap-2 border-t pt-2">
							<Input
								aria-label="Responder manualmente na DM"
								placeholder="Responder manualmente na DM (pausa a automação por 24h)"
								value={draft}
								onChange={(event) => setDraft(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter" && draft.trim()) {
										sendMut.mutate({
											tenantId,
											accountId,
											instagramContactId: selectedId,
											text: draft.trim(),
										});
									}
								}}
								className="h-9 text-xs"
							/>
							<Button
								size="sm"
								className="h-9 gap-1.5 text-xs"
								disabled={!draft.trim() || sendMut.isPending}
								onClick={() =>
									sendMut.mutate({
										tenantId,
										accountId,
										instagramContactId: selectedId,
										text: draft.trim(),
									})
								}
							>
								<Send className="size-3.5" /> Enviar
							</Button>
						</div>
					</>
				)}
			</section>
		</div>
	);
}
