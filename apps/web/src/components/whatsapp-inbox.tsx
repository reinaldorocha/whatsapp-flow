import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import { cn } from "@whatsapp-flow/ui/lib/utils";
import {
	ArrowLeft,
	CheckCheck,
	Clock3,
	Info,
	MessageSquare,
	PauseCircle,
	Search,
	Send,
	Smartphone,
	Tag,
	UserRound,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PausaAutomacaoBotao, pauseLabel } from "@/components/pausa-automacao";
import { useTRPC } from "@/utils/trpc";

/**
 * Caixa de entrada do WhatsApp: lista de conversas por contato/device
 * (busca, não lidas, filtro por device), histórico com origem de cada
 * mensagem (recebida/automação/manual), resposta manual pelo painel
 * (pausa a automação do contato por 24h) e painel do contato (tags,
 * opt-out de campanhas, pausa, canal/device, origem do contato).
 * Responsivo: no celular (~390px) lista e conversa alternam, com botão
 * de voltar; o painel do contato abre por botão e vira coluna no desktop.
 */

type ConversationRow = {
	id: string;
	deviceId: string;
	deviceName: string;
	provider: "baileys" | "meta_cloud";
	deviceStatus: string;
	devicePhone: string | null;
	chatType: "private" | "group" | "channel" | "broadcast";
	chatJid: string | null;
	contactId: string | null;
	title: string;
	contactNumber: string | null;
	contactName: string | null;
	avatarUrl: string | null;
	lastMessageText: string | null;
	lastMessageAt: string | Date;
	unreadCount: number;
	paused: boolean;
};

const SOURCE_LABELS: Record<string, string> = {
	sync: "Sincronizado do WhatsApp",
	manual: "Cadastro manual",
	message: "Mensagem recebida",
	importacao: "Importação CSV",
	getfy: "Getfy (checkout)",
	instagram: "Instagram",
};

const STATUS_LABELS: Record<string, string> = {
	connected: "conectado",
	connecting: "conectando",
	disconnected: "desconectado",
	banned: "banido",
};

function providerLabel(provider: string) {
	return provider === "meta_cloud" ? "Meta oficial" : "WhatsApp QR (Baileys)";
}

function chatTypeLabel(chatType: string) {
	if (chatType === "group") return "Grupo";
	if (chatType === "channel") return "Canal";
	if (chatType === "broadcast") return "Transmissão";
	return "Conversa privada";
}

function formatTime(value: string | Date) {
	const d = new Date(value);
	const now = new Date();
	if (d.toDateString() === now.toDateString()) {
		return d.toLocaleTimeString("pt-BR", {
			hour: "2-digit",
			minute: "2-digit",
		});
	}
	return d.toLocaleDateString("pt-BR", { month: "short", day: "numeric" });
}

function initials(title: string) {
	return title
		.split(/\s+/)
		.slice(0, 2)
		.map((word) => word[0])
		.join("")
		.toUpperCase();
}

function Avatar({
	row,
	size = "size-9",
}: {
	row: ConversationRow;
	size?: string;
}) {
	if (row.avatarUrl) {
		return (
			<img
				src={row.avatarUrl}
				alt=""
				className={cn(size, "shrink-0 rounded-lg border object-cover")}
			/>
		);
	}
	return (
		<span
			className={cn(
				size,
				"flex shrink-0 items-center justify-center rounded-lg border bg-background font-medium text-xs",
			)}
		>
			{initials(row.title)}
		</span>
	);
}

type StoredMedia = {
	url?: string | null;
	fileName?: string | null;
	storage?: { url?: string | null } | null;
};

function messageMedia(raw: unknown): StoredMedia | null {
	if (!raw || typeof raw !== "object" || !("media" in raw)) return null;
	const media = (raw as { media?: unknown }).media;
	return media && typeof media === "object" ? (media as StoredMedia) : null;
}

function templateSummary(raw: unknown) {
	if (!raw || typeof raw !== "object" || !("template" in raw)) return null;
	const template = (raw as { template?: { name?: unknown } }).template;
	return typeof template?.name === "string"
		? `Template: ${template.name}`
		: null;
}

type MessageRow = {
	id: string;
	direction: string;
	origin: string;
	originLabel: string;
	messageType: string;
	text: string | null;
	deliveryStatus: string | null;
	error: string | null;
	raw: unknown;
	createdAt: string | Date;
	flowName: string | null;
	sentByName: string | null;
};

function deliveryLabel(message: MessageRow) {
	if (message.direction !== "outbound") return null;
	if (message.error || message.deliveryStatus === "failed") return "Falhou";
	if (message.deliveryStatus === "read") return "Lida";
	if (message.deliveryStatus === "delivered") return "Entregue";
	if (message.deliveryStatus === "sent") return "Enviada";
	if (message.deliveryStatus === "accepted") return "Aceita pela Meta";
	return message.deliveryStatus;
}

function MessageBubble({ message }: { message: MessageRow }) {
	const outbound = message.direction === "outbound";
	const media = messageMedia(message.raw);
	const mediaUrl = media?.storage?.url ?? media?.url;
	const originDetail =
		message.origin === "automacao" && message.flowName
			? `${message.originLabel} · ${message.flowName}`
			: message.origin === "manual" && message.sentByName
				? `${message.originLabel} · ${message.sentByName}`
				: message.originLabel;
	const delivery = deliveryLabel(message);
	return (
		<div className={cn("flex", outbound ? "justify-end" : "justify-start")}>
			<div
				className={cn(
					"max-w-[85%] rounded-xl border px-3 py-2 text-xs shadow-xs sm:max-w-[72%]",
					outbound
						? "rounded-br-sm bg-primary text-primary-foreground"
						: "rounded-bl-sm bg-card",
				)}
			>
				{mediaUrl && message.messageType === "image" ? (
					<img
						src={mediaUrl}
						alt={media?.fileName ?? "Imagem do WhatsApp"}
						className="mb-1 max-h-64 rounded-lg object-cover"
					/>
				) : mediaUrl && message.messageType === "video" ? (
					<video src={mediaUrl} controls className="mb-1 max-h-64 rounded-lg">
						<track kind="captions" />
					</video>
				) : mediaUrl && message.messageType === "audio" ? (
					<audio src={mediaUrl} controls className="mb-1 w-64 max-w-full">
						<track kind="captions" />
					</audio>
				) : mediaUrl && message.messageType === "document" ? (
					<a
						href={mediaUrl}
						target="_blank"
						rel="noreferrer"
						className="font-medium underline underline-offset-2"
					>
						{media?.fileName ?? message.text ?? "Baixar documento"}
					</a>
				) : null}
				{message.text || templateSummary(message.raw) ? (
					<p className="whitespace-pre-wrap leading-relaxed">
						{templateSummary(message.raw) ?? message.text}
					</p>
				) : !mediaUrl ? (
					<p className="whitespace-pre-wrap leading-relaxed">
						[{message.messageType}]
					</p>
				) : null}
				<div
					className={cn(
						"mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]",
						outbound ? "text-primary-foreground/70" : "text-muted-foreground",
					)}
				>
					<span className="font-medium">{originDetail}</span>
					<span>{formatTime(message.createdAt)}</span>
					{delivery ? (
						<span className="inline-flex items-center gap-1">
							<CheckCheck className="size-3" />
							{delivery}
						</span>
					) : null}
				</div>
				{message.error ? (
					<p className="mt-1 text-[10px] text-destructive">{message.error}</p>
				) : null}
			</div>
		</div>
	);
}

export function WhatsappInbox({
	tenantId,
	initialThreadId,
}: {
	tenantId: string;
	initialThreadId?: string | null;
}) {
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const [selectedId, setSelectedId] = useState<string | null>(
		initialThreadId ?? null,
	);
	const [search, setSearch] = useState("");
	const [deviceId, setDeviceId] = useState<string>("");
	const [onlyUnread, setOnlyUnread] = useState(false);
	const [draft, setDraft] = useState("");
	const [showPanel, setShowPanel] = useState(false);
	const [historyLimit, setHistoryLimit] = useState(100);
	const messagesRef = useRef<HTMLDivElement>(null);
	const markedRef = useRef<string | null>(null);

	const { data: devices = [] } = useQuery(
		trpc.whatsappInbox.listDevices.queryOptions({ tenantId }),
	);
	const { data: conversations = [], isLoading } = useQuery(
		trpc.whatsappInbox.listConversations.queryOptions({
			tenantId,
			search: search.trim() || undefined,
			deviceId: deviceId || undefined,
			onlyUnread,
			limit: 100,
		}),
	);
	const rows = conversations as ConversationRow[];
	const unreadTotal = rows.reduce((total, row) => total + row.unreadCount, 0);

	const { data: conversation } = useQuery({
		...trpc.whatsappInbox.getConversation.queryOptions({
			tenantId,
			threadId: selectedId ?? "",
			limit: historyLimit,
		}),
		enabled: Boolean(selectedId),
	});
	const selected = (conversation?.thread ?? null) as ConversationRow | null;
	const messages = (conversation?.messages ?? []) as MessageRow[];

	const invalidateInbox = useCallback(() => {
		void queryClient.invalidateQueries({
			queryKey: trpc.whatsappInbox.listConversations.queryKey(),
		});
		void queryClient.invalidateQueries({
			queryKey: trpc.whatsappInbox.getConversation.queryKey(),
		});
	}, [queryClient, trpc]);

	// Atualização ao vivo (mesmo canal SSE da caixa antiga).
	useEffect(() => {
		const es = new EventSource(
			`${import.meta.env.VITE_SERVER_URL}/api/events?tenantId=${encodeURIComponent(tenantId)}`,
			{ withCredentials: true },
		);
		es.addEventListener("message", (event) => {
			try {
				const data = JSON.parse(event.data);
				if (data.type === "inbox:message") invalidateInbox();
			} catch {
				// evento que não é JSON: ignora
			}
		});
		return () => es.close();
	}, [tenantId, invalidateInbox]);

	const markRead = useMutation(
		trpc.whatsappInbox.markRead.mutationOptions({
			onSuccess: () =>
				void queryClient.invalidateQueries({
					queryKey: trpc.whatsappInbox.listConversations.queryKey(),
				}),
		}),
	);
	useEffect(() => {
		if (
			selected &&
			selected.unreadCount > 0 &&
			markedRef.current !== `${selected.id}:${selected.unreadCount}`
		) {
			markedRef.current = `${selected.id}:${selected.unreadCount}`;
			markRead.mutate({ tenantId, threadId: selected.id });
		}
	}, [selected, tenantId, markRead]);

	// Rola para a última mensagem ao abrir a conversa e ao chegar mensagem nova.
	const scrollKey = `${selectedId ?? ""}:${messages.length}`;
	useEffect(() => {
		const el = messagesRef.current;
		if (el && scrollKey) el.scrollTop = el.scrollHeight;
	}, [scrollKey]);

	const sendMut = useMutation(
		trpc.whatsappInbox.sendManualMessage.mutationOptions({
			onSuccess: (result) => {
				setDraft("");
				if (result.warning) toast.warning(result.warning);
				else if (result.pauseApplied)
					toast.success("Mensagem enviada · automação pausada por 24h");
				else toast.success("Mensagem enviada");
				invalidateInbox();
				if (selected?.contactId) {
					void queryClient.invalidateQueries({
						queryKey: trpc.contactPause.get.queryKey({
							tenantId,
							contactId: selected.contactId,
						}),
					});
				}
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const openThread = (id: string) => {
		setSelectedId(id);
		setShowPanel(false);
		setHistoryLimit(100);
		setDraft("");
	};

	const contactPanel =
		conversation && selected ? (
			<div className="space-y-3 p-4">
				<div className="flex flex-col items-center rounded-xl border bg-background p-4 text-center">
					<Avatar row={selected} size="size-12" />
					<p className="mt-2 font-semibold text-sm">{selected.title}</p>
					<p className="text-muted-foreground text-xs">
						{chatTypeLabel(selected.chatType)} do WhatsApp
					</p>
					{conversation.contact.optOut ? (
						<Badge variant="destructive" className="mt-2 h-5 px-2 text-[10px]">
							Opt-out de campanhas
						</Badge>
					) : null}
					{conversation.contact.pause ? (
						<Badge variant="outline" className="mt-2 h-5 px-2 text-[10px]">
							{pauseLabel(conversation.contact.pause.pausedUntil)}
						</Badge>
					) : null}
				</div>

				<div className="space-y-2 text-xs">
					{selected.contactNumber ? (
						<p className="flex items-center gap-2">
							<UserRound className="size-3.5 text-muted-foreground" />
							{selected.contactNumber}
						</p>
					) : null}
					{conversation.contact.email ? (
						<p className="truncate">{conversation.contact.email}</p>
					) : null}
					<p className="flex items-center gap-2">
						<Smartphone className="size-3.5 shrink-0 text-muted-foreground" />
						<span className="min-w-0">
							{selected.deviceName} · {providerLabel(selected.provider)} ·{" "}
							{STATUS_LABELS[selected.deviceStatus] ?? selected.deviceStatus}
							{selected.devicePhone ? ` · ${selected.devicePhone}` : ""}
						</span>
					</p>
					{conversation.contact.source ? (
						<p>
							Origem do contato:{" "}
							{SOURCE_LABELS[conversation.contact.source] ??
								conversation.contact.source}
						</p>
					) : null}
					{conversation.contact.optOut ? (
						<p className="text-muted-foreground">
							Pediu para não receber campanhas (
							{conversation.contact.optOut.source === "palavra_chave"
								? "respondeu PARAR"
								: conversation.contact.optOut.source}
							). A conversa manual continua possível.
						</p>
					) : null}
				</div>

				<div>
					<p className="mb-1.5 flex items-center gap-1.5 font-medium text-xs">
						<Tag className="size-3.5" /> Tags
					</p>
					{conversation.contact.tags.length ? (
						<div className="flex flex-wrap gap-1">
							{conversation.contact.tags.map((tag) => (
								<Badge
									key={tag.id}
									variant="secondary"
									className="h-5 px-2 text-[10px]"
								>
									{tag.name}
								</Badge>
							))}
						</div>
					) : (
						<p className="text-muted-foreground text-xs">Sem tags.</p>
					)}
				</div>

				<div>
					<p className="mb-1.5 flex items-center gap-1.5 font-medium text-xs">
						<PauseCircle className="size-3.5" /> Pausa da automação
					</p>
					{conversation.contact.contactId ? (
						<>
							<PausaAutomacaoBotao
								tenantId={tenantId}
								contactId={conversation.contact.contactId}
							/>
							<p className="mt-1.5 text-muted-foreground text-xs">
								Responder manualmente pausa por 24h automaticamente.
							</p>
						</>
					) : (
						<p className="text-muted-foreground text-xs">
							{selected.chatType === "group"
								? "Grupo não tem um contato único para pausar."
								: "Contato ainda não vinculado a esta conversa."}
						</p>
					)}
				</div>

				{conversation.metaWindow.applies ? (
					<p className="flex items-start gap-1.5 text-muted-foreground text-xs">
						<Clock3 className="mt-0.5 size-3.5 shrink-0" />
						{conversation.metaWindow.open && conversation.metaWindow.expiresAt
							? `Janela de 24h da Meta aberta até ${new Date(conversation.metaWindow.expiresAt).toLocaleString("pt-BR")}.`
							: "Janela de 24h da Meta fechada: texto livre bloqueado, só template aprovado."}
					</p>
				) : null}
			</div>
		) : null;

	return (
		<div className="flex h-full min-h-0 flex-col overflow-hidden">
			<div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-3 md:px-5">
				<div>
					<div className="flex items-center gap-2">
						<h1 className="font-semibold text-sm">
							Caixa de entrada do WhatsApp
						</h1>
						{unreadTotal > 0 ? (
							<Badge variant="outline" className="h-5 px-2 text-[10px]">
								{unreadTotal} não lida{unreadTotal === 1 ? "" : "s"}
							</Badge>
						) : null}
					</div>
					<p className="text-muted-foreground text-xs">
						Conversas dos dispositivos conectados. Responder manualmente pausa a
						automação do contato por 24h.
					</p>
				</div>
			</div>

			<div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden bg-muted/30 md:grid-cols-[300px_minmax(0,1fr)] lg:grid-cols-[320px_minmax(0,1fr)_300px]">
				{/* Lista de conversas */}
				<section
					className={cn(
						"min-h-0 flex-col border-r bg-card/80",
						selectedId ? "hidden md:flex" : "flex",
					)}
				>
					<div className="space-y-2 border-b p-3">
						<div className="relative">
							<Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
							<Input
								aria-label="Buscar conversas"
								placeholder="Buscar por nome, número ou mensagem..."
								value={search}
								onChange={(e) => setSearch(e.target.value)}
								className="h-8 pl-8 text-xs"
							/>
						</div>
						<div className="flex items-center gap-2">
							<select
								aria-label="Filtrar por dispositivo"
								value={deviceId}
								onChange={(e) => setDeviceId(e.target.value)}
								className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
							>
								<option value="">Todos os dispositivos</option>
								{devices.map((device) => (
									<option key={device.id} value={device.id}>
										{device.name} ({providerLabel(device.provider)})
									</option>
								))}
							</select>
							<Button
								type="button"
								size="sm"
								variant={onlyUnread ? "default" : "outline"}
								className="h-8 shrink-0 text-xs"
								onClick={() => setOnlyUnread((value) => !value)}
							>
								Não lidas
							</Button>
						</div>
					</div>
					<div className="min-h-0 flex-1 overflow-y-auto p-2">
						{isLoading ? (
							<p className="p-4 text-muted-foreground text-xs">Carregando...</p>
						) : rows.length === 0 ? (
							<div className="flex flex-col items-center gap-2 p-8 text-center">
								<MessageSquare className="size-10 text-muted-foreground/40" />
								<p className="font-medium text-sm">Nenhuma conversa</p>
								<p className="text-muted-foreground text-xs">
									{search || onlyUnread || deviceId
										? "Nada com esse filtro. Limpe a busca ou o filtro."
										: devices.length === 0
											? "Nenhum dispositivo de WhatsApp conectado nesta organização."
											: "As mensagens recebidas do WhatsApp aparecerão aqui."}
								</p>
							</div>
						) : (
							rows.map((row) => (
								<button
									key={row.id}
									type="button"
									onClick={() => openThread(row.id)}
									className={cn(
										"flex w-full items-start gap-3 rounded-lg px-2.5 py-2.5 text-left text-xs hover:bg-muted",
										selectedId === row.id && "bg-muted ring-1 ring-border",
									)}
								>
									<Avatar row={row} />
									<span className="min-w-0 flex-1 space-y-0.5">
										<span className="flex items-center justify-between gap-2">
											<span className="truncate font-medium">{row.title}</span>
											<span className="shrink-0 text-[10px] text-muted-foreground">
												{formatTime(row.lastMessageAt)}
											</span>
										</span>
										<span className="flex items-center justify-between gap-2">
											<span className="truncate text-muted-foreground">
												{row.lastMessageText ?? "Sem mensagens"}
											</span>
											{row.unreadCount > 0 ? (
												<Badge className="h-4 min-w-4 shrink-0 px-1 text-[9px]">
													{row.unreadCount}
												</Badge>
											) : null}
										</span>
										<span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
											<span className="truncate">
												{row.deviceName} · {providerLabel(row.provider)}
											</span>
											{row.paused ? (
												<Badge
													variant="outline"
													className="h-4 shrink-0 px-1 text-[9px]"
												>
													pausado
												</Badge>
											) : null}
										</span>
									</span>
								</button>
							))
						)}
					</div>
				</section>

				{/* Conversa */}
				<section
					className={cn(
						"min-h-0 min-w-0 flex-col bg-card",
						selectedId ? "flex" : "hidden md:flex",
					)}
				>
					{selected && conversation ? (
						<>
							<div className="flex h-16 shrink-0 items-center gap-2 border-b px-3 md:px-4">
								<Button
									type="button"
									variant="ghost"
									size="icon-sm"
									className="shrink-0 md:hidden"
									aria-label="Voltar para a lista"
									onClick={() => setSelectedId(null)}
								>
									<ArrowLeft className="size-4" />
								</Button>
								<Avatar row={selected} />
								<div className="min-w-0 flex-1">
									<p className="truncate font-semibold text-sm">
										{selected.title}
									</p>
									<p className="truncate text-muted-foreground text-xs">
										{selected.contactNumber ?? selected.chatJid ?? ""} ·{" "}
										{selected.deviceName} ({providerLabel(selected.provider)},{" "}
										{STATUS_LABELS[selected.deviceStatus] ??
											selected.deviceStatus}
										)
									</p>
								</div>
								<Button
									type="button"
									variant="ghost"
									size="icon-sm"
									className="shrink-0 lg:hidden"
									aria-label="Dados do contato"
									onClick={() => setShowPanel((value) => !value)}
								>
									<Info className="size-4" />
								</Button>
							</div>

							{showPanel ? (
								<div className="max-h-[45%] shrink-0 overflow-y-auto border-b bg-card/80 lg:hidden">
									{contactPanel}
								</div>
							) : null}

							<div
								ref={messagesRef}
								className="min-h-0 flex-1 overflow-y-auto bg-muted/20"
							>
								<div className="flex flex-col gap-2 p-3 md:p-4">
									{conversation.hasMoreMessages && historyLimit < 500 ? (
										<Button
											type="button"
											variant="outline"
											size="sm"
											className="mx-auto h-7 text-xs"
											onClick={() => setHistoryLimit((limit) => limit + 100)}
										>
											Carregar mensagens anteriores
										</Button>
									) : null}
									{messages.length === 0 ? (
										<p className="p-8 text-center text-muted-foreground text-xs">
											Nenhuma mensagem registrada nesta conversa ainda.
										</p>
									) : (
										messages.map((message) => (
											<MessageBubble key={message.id} message={message} />
										))
									)}
								</div>
							</div>

							<div className="shrink-0 border-t p-3">
								{conversation.canReply ? (
									<>
										{selected.deviceStatus !== "connected" ? (
											<p className="mb-2 text-muted-foreground text-xs">
												Atenção: o dispositivo está{" "}
												{STATUS_LABELS[selected.deviceStatus] ??
													selected.deviceStatus}
												. O envio pode falhar até reconectar.
											</p>
										) : null}
										<div className="flex items-end gap-2">
											<Textarea
												aria-label="Responder manualmente"
												placeholder="Responder manualmente... (Enter envia, Shift+Enter quebra linha)"
												value={draft}
												onChange={(e) => setDraft(e.target.value)}
												onKeyDown={(e) => {
													if (e.key === "Enter" && !e.shiftKey) {
														e.preventDefault();
														if (draft.trim() && !sendMut.isPending) {
															sendMut.mutate({
																tenantId,
																threadId: selected.id,
																text: draft.trim(),
															});
														}
													}
												}}
												rows={2}
												className="min-h-10 flex-1 resize-none text-xs"
											/>
											<Button
												type="button"
												size="sm"
												className="h-10 shrink-0 gap-1.5 text-xs"
												disabled={!draft.trim() || sendMut.isPending}
												onClick={() =>
													sendMut.mutate({
														tenantId,
														threadId: selected.id,
														text: draft.trim(),
													})
												}
											>
												<Send className="size-3.5" />
												{sendMut.isPending ? "Enviando..." : "Enviar"}
											</Button>
										</div>
										<p className="mt-1.5 text-[10px] text-muted-foreground">
											Ao enviar, a automação deste contato pausa por 24h para
											você atender.
										</p>
									</>
								) : (
									<p className="text-muted-foreground text-xs">
										{conversation.replyBlockReason}
									</p>
								)}
							</div>
						</>
					) : (
						<div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
							<MessageSquare className="size-10 text-muted-foreground/40" />
							<div>
								<p className="font-medium text-sm">Selecione uma conversa</p>
								<p className="max-w-xs text-muted-foreground text-xs">
									Abra uma conversa para ler o histórico, ver o contato e
									responder manualmente.
								</p>
							</div>
						</div>
					)}
				</section>

				{/* Painel do contato (desktop) */}
				<aside className="hidden min-h-0 overflow-y-auto border-l bg-card/80 lg:block">
					{contactPanel ?? (
						<div className="flex h-full items-center justify-center p-6 text-center text-muted-foreground text-xs">
							Os dados do contato aparecem depois de selecionar uma conversa.
						</div>
					)}
				</aside>
			</div>
		</div>
	);
}
