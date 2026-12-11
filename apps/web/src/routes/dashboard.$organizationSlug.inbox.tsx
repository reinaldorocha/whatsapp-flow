import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Card,
	CardContent,
	CardHeader,
	CardTitle,
} from "@whatsapp-flow/ui/components/card";
import { Input } from "@whatsapp-flow/ui/components/input";
import { ScrollArea } from "@whatsapp-flow/ui/components/scroll-area";
import { Tabs, TabsList, TabsTrigger } from "@whatsapp-flow/ui/components/tabs";
import { cn } from "@whatsapp-flow/ui/lib/utils";
import {
	CheckCheck,
	Clock3,
	Inbox,
	Megaphone,
	MessageSquare,
	MoreHorizontal,
	Search,
	Smartphone,
	UsersRound,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { useInboxSSE } from "@/hooks/use-inbox-sse";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute("/dashboard/$organizationSlug/inbox")({
	validateSearch: z.object({
		thread: z.string().optional(),
	}),
	component: InboxPage,
});

type ChatType = "private" | "group" | "channel" | "broadcast";

type ThreadRow = {
	id: string;
	deviceId: string;
	chatType: ChatType;
	chatJid: string | null;
	contactId: string | null;
	groupId: string | null;
	groupJid: string | null;
	channelId: string | null;
	channelJid: string | null;
	contactNumber: string | null;
	contactName: string | null;
	lastMessageText: string | null;
	lastMessageAt: string;
	unreadCount: number;
};

function getThreadTitle(thread: ThreadRow) {
	if (thread.chatType === "private") {
		return (
			thread.contactNumber ??
			thread.contactName ??
			thread.chatJid ??
			"Conversa desconhecida"
		);
	}
	if (thread.chatType === "group")
		return thread.groupJid ?? thread.chatJid ?? "Grupo desconhecido";
	if (thread.chatType === "channel") {
		return thread.channelJid ?? thread.chatJid ?? "Canal desconhecido";
	}
	return thread.chatJid ?? "Transmissão desconhecida";
}

function getThreadSubtitle(thread: ThreadRow) {
	if (thread.chatType === "private")
		return thread.contactNumber ?? thread.chatJid;
	if (thread.chatType === "group") return thread.groupJid ?? thread.chatJid;
	if (thread.chatType === "channel") return thread.channelJid ?? thread.chatJid;
	return thread.chatJid;
}

function getThreadTypeLabel(chatType: ChatType) {
	if (chatType === "channel") return "Canal";
	if (chatType === "group") return "Grupo";
	if (chatType === "broadcast") return "Transmissão";
	return "Privada";
}

function getInitials(name: string | null, fallback: string | null) {
	const source = name || fallback || "?";
	return source
		.split(/\s+/)
		.slice(0, 2)
		.map((word) => word[0])
		.join("")
		.toUpperCase();
}

function formatTime(dateStr: string) {
	const d = new Date(dateStr);
	const now = new Date();
	const isToday = d.toDateString() === now.toDateString();
	if (isToday) {
		return d.toLocaleTimeString("pt-BR", {
			hour: "2-digit",
			minute: "2-digit",
		});
	}
	return d.toLocaleDateString("pt-BR", { month: "short", day: "numeric" });
}

type DeliveryStatusInput = {
	direction: string;
	deliveryStatus?: string | null;
	error?: string | null;
	sentAt?: Date | string | null;
	deliveredAt?: Date | string | null;
	readAt?: Date | string | null;
};

function getDeliveryStatusLabel(message: DeliveryStatusInput) {
	if (message.direction !== "outbound") return null;
	if (message.error || message.deliveryStatus === "failed") return "Falhou";
	if (message.readAt || message.deliveryStatus === "read") return "Lida";
	if (message.deliveredAt || message.deliveryStatus === "delivered") {
		return "Entregue";
	}
	if (message.sentAt || message.deliveryStatus === "sent") return "Enviada";
	if (message.deliveryStatus === "accepted") return "Aceita";
	return message.deliveryStatus ?? null;
}

type StoredMedia = {
	url?: string | null;
	mimeType?: string | null;
	fileName?: string | null;
	storage?: { url?: string | null } | null;
};

type MessageContentInput = {
	messageType: string;
	text?: string | null;
	raw?: unknown;
};

function getMessageMedia(raw: unknown): StoredMedia | null {
	if (!raw || typeof raw !== "object" || !("media" in raw)) return null;
	const media = (raw as { media?: unknown }).media;
	return media && typeof media === "object" ? (media as StoredMedia) : null;
}

function getTemplateSummary(raw: unknown) {
	if (!raw || typeof raw !== "object" || !("template" in raw)) return null;
	const template = (
		raw as { template?: { name?: unknown; languageCode?: unknown } }
	).template;
	if (!template || typeof template.name !== "string") return null;
	return `Template: ${template.name}${
		typeof template.languageCode === "string"
			? ` (${template.languageCode})`
			: ""
	}`;
}

function MessageContent({ message }: { message: MessageContentInput }) {
	const media = getMessageMedia(message.raw);
	const mediaUrl = media?.storage?.url ?? media?.url;
	const templateSummary = getTemplateSummary(message.raw);
	if (mediaUrl && message.messageType === "image") {
		return (
			<div className="space-y-1">
				<img
					src={mediaUrl}
					alt={media?.fileName ?? "Imagem do WhatsApp"}
					className="max-h-64 rounded-lg object-cover"
				/>
				{message.text && <p className="whitespace-pre-wrap">{message.text}</p>}
			</div>
		);
	}
	if (mediaUrl && message.messageType === "video") {
		return (
			<div className="space-y-1">
				<video src={mediaUrl} controls className="max-h-64 rounded-lg">
					<track kind="captions" />
				</video>
				{message.text && <p className="whitespace-pre-wrap">{message.text}</p>}
			</div>
		);
	}
	if (mediaUrl && message.messageType === "audio") {
		return (
			<audio src={mediaUrl} controls className="w-64 max-w-full">
				<track kind="captions" />
			</audio>
		);
	}
	if (mediaUrl && message.messageType === "document") {
		return (
			<a
				href={mediaUrl}
				target="_blank"
				rel="noreferrer"
				className="font-medium underline underline-offset-2"
			>
				{media?.fileName ?? message.text ?? "Baixar documento"}
			</a>
		);
	}
	return (
		<p className="whitespace-pre-wrap leading-relaxed">
			{templateSummary ?? message.text ?? `[${message.messageType}]`}
		</p>
	);
}

function ThreadList({
	threads,
	selectedId,
	onSelect,
}: {
	threads: ThreadRow[];
	selectedId: string | null;
	onSelect: (id: string) => void;
}) {
	const [search, setSearch] = useState("");

	const filtered = useMemo(() => {
		if (!search) return threads;
		const q = search.toLowerCase();
		return threads.filter((thread) => {
			const title = getThreadTitle(thread).toLowerCase();
			const subtitle = getThreadSubtitle(thread)?.toLowerCase() ?? "";
			return (
				title.includes(q) ||
				subtitle.includes(q) ||
				thread.lastMessageText?.toLowerCase().includes(q)
			);
		});
	}, [search, threads]);

	if (threads.length === 0) {
		return (
			<div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
				<MessageSquare className="size-10 text-muted-foreground/40" />
				<div>
					<p className="font-medium text-sm">Nenhuma conversa ainda</p>
					<p className="text-muted-foreground text-xs">
						As mensagens recebidas do WhatsApp aparecerão aqui.
					</p>
				</div>
			</div>
		);
	}

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<div className="space-y-3 border-b p-4">
				<div className="flex items-center justify-between gap-3">
					<div>
						<p className="font-semibold text-sm">Conversas</p>
						<p className="text-muted-foreground text-xs">
							{threads.length} conversa{threads.length === 1 ? "" : "s"} ativa
							{threads.length === 1 ? "" : "s"}
						</p>
					</div>
					<Badge variant="secondary" className="h-5 px-2 text-[10px]">
						Ao vivo
					</Badge>
				</div>
				<div className="relative">
					<Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
					<Input
						placeholder="Buscar conversas..."
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						className="h-8 pl-8 text-xs"
					/>
				</div>
			</div>

			<ScrollArea className="flex-1">
				<div className="p-2">
					{filtered.map((thread) => (
						<Button
							key={thread.id}
							type="button"
							variant="ghost"
							className={cn(
								"h-auto w-full justify-start gap-3 rounded-lg px-2.5 py-2.5 text-left text-xs hover:bg-muted",
								selectedId === thread.id && "bg-muted ring-1 ring-border",
							)}
							onClick={() => onSelect(thread.id)}
						>
							<span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background font-medium text-xs shadow-xs">
								{getInitials(thread.contactName, getThreadSubtitle(thread))}
							</span>
							<span className="min-w-0 flex-1 space-y-1">
								<span className="flex items-center justify-between gap-2">
									<span className="truncate font-medium">
										{getThreadTitle(thread)}
									</span>
									<span className="shrink-0 text-[10px] text-muted-foreground">
										{formatTime(thread.lastMessageAt)}
									</span>
								</span>
								<span className="flex items-center justify-between gap-2">
									<span className="truncate text-muted-foreground">
										{thread.lastMessageText ?? "Sem mensagens"}
									</span>
									{thread.unreadCount > 0 && (
										<Badge className="h-4 min-w-4 px-1 text-[9px]">
											{thread.unreadCount}
										</Badge>
									)}
								</span>
							</span>
						</Button>
					))}
				</div>
			</ScrollArea>
		</div>
	);
}

function ThreadHeader({ thread }: { thread: ThreadRow }) {
	return (
		<div className="flex h-16 shrink-0 items-center justify-between gap-3 border-b px-4">
			<div className="flex min-w-0 items-center gap-3">
				<div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted font-medium text-xs">
					{getInitials(thread.contactName, getThreadSubtitle(thread))}
				</div>
				<div className="min-w-0 flex-1">
					<p className="truncate font-semibold text-sm">
						{getThreadTitle(thread)}
					</p>
					<p className="truncate text-muted-foreground text-xs">
						{getThreadSubtitle(thread)}
					</p>
				</div>
			</div>
			<Button variant="ghost" size="icon-sm" aria-label="Ações da conversa">
				<MoreHorizontal className="size-4" />
			</Button>
		</div>
	);
}

function ThreadView({ thread }: { thread: ThreadRow }) {
	const trpc = useTRPC();
	const { data: messages } = useSuspenseQuery(
		trpc.inbox.messages.queryOptions({ threadId: thread.id }),
	);
	const { mutate: markRead } = useMutation(
		trpc.inbox.markRead.mutationOptions(),
	);
	const markedThreadId = useRef<string | null>(null);

	useEffect(() => {
		if (thread.unreadCount > 0 && markedThreadId.current !== thread.id) {
			markedThreadId.current = thread.id;
			markRead({ id: thread.id });
		}
	}, [thread.unreadCount, thread.id, markRead]);

	if (messages.length === 0) {
		return (
			<div className="flex flex-1 items-center justify-center p-8 text-center">
				<div>
					<MessageSquare className="mx-auto mb-3 size-10 text-muted-foreground/30" />
					<p className="font-medium text-sm">Nenhuma mensagem ainda</p>
					<p className="text-muted-foreground text-xs">
						Esta conversa está pronta para a primeira mensagem.
					</p>
				</div>
			</div>
		);
	}

	return (
		<ScrollArea className="flex-1 bg-muted/20">
			<div className="flex flex-col gap-2 p-4">
				{messages.map((msg) => {
					const deliveryStatus = getDeliveryStatusLabel(msg);
					return (
						<div
							key={msg.id}
							className={cn(
								"flex",
								msg.direction === "outbound" ? "justify-end" : "justify-start",
							)}
						>
							<div
								className={cn(
									"max-w-[72%] rounded-xl border px-3 py-2 text-xs shadow-xs",
									msg.direction === "outbound"
										? "rounded-br-sm bg-primary text-primary-foreground"
										: "rounded-bl-sm bg-card",
								)}
							>
								<MessageContent message={msg} />
								<div
									className={cn(
										"mt-1 flex items-center justify-between gap-2 text-[10px]",
										msg.direction === "outbound"
											? "text-primary-foreground/70"
											: "text-muted-foreground",
									)}
								>
									<span>{formatTime(msg.createdAt.toString())}</span>
									{deliveryStatus && (
										<span className="inline-flex items-center gap-1">
											<CheckCheck className="size-3" />
											{deliveryStatus}
										</span>
									)}
								</div>
								{msg.error && (
									<p className="mt-1 text-[10px] text-destructive">
										{msg.error}
									</p>
								)}
							</div>
						</div>
					);
				})}
			</div>
		</ScrollArea>
	);
}

function ThreadDetails({ thread }: { thread: ThreadRow }) {
	const ChatIcon =
		thread.chatType === "group"
			? UsersRound
			: thread.chatType === "channel"
				? Megaphone
				: Inbox;
	const details = [
		{
			label: "Tipo",
			value: getThreadTypeLabel(thread.chatType),
			icon: ChatIcon,
		},
		{ label: "JID", value: getThreadSubtitle(thread) ?? "-", icon: Inbox },
		{ label: "Dispositivo", value: thread.deviceId, icon: Smartphone },
		{
			label: "Última mensagem",
			value: formatTime(thread.lastMessageAt),
			icon: Clock3,
		},
	];

	return (
		<Card className="h-full rounded-none border-0 bg-card/80 py-0 ring-0">
			<CardHeader className="border-b px-4 py-4">
				<CardTitle className="text-sm">Detalhes da conversa</CardTitle>
			</CardHeader>
			<CardContent className="space-y-4 p-4">
				<div className="flex flex-col items-center rounded-xl border bg-background p-4 text-center">
					<div className="mb-3 flex size-12 items-center justify-center rounded-xl border bg-muted font-semibold text-sm">
						{getInitials(thread.contactName, getThreadSubtitle(thread))}
					</div>
					<p className="font-semibold text-sm">{getThreadTitle(thread)}</p>
					<p className="text-muted-foreground text-xs">
						{getThreadTypeLabel(thread.chatType)} do WhatsApp
					</p>
				</div>

				<div className="space-y-2">
					{details.map(({ label, value, icon: Icon }) => (
						<div
							key={label}
							className="flex items-start gap-3 rounded-lg border bg-background p-3"
						>
							<Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
							<div className="min-w-0 flex-1">
								<p className="text-[10px] text-muted-foreground uppercase tracking-wide">
									{label}
								</p>
								<p className="truncate font-medium text-xs">{value}</p>
							</div>
						</div>
					))}
				</div>

				<Button
					variant="outline"
					size="sm"
					className="w-full justify-start text-xs"
				>
					<CheckCheck className="size-3.5" />
					Marcada como lida
				</Button>
			</CardContent>
		</Card>
	);
}

function EmptyThread() {
	return (
		<div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
			<div className="flex size-12 items-center justify-center rounded-2xl border bg-muted">
				<MessageSquare className="size-6 text-muted-foreground/50" />
			</div>
			<div>
				<p className="font-medium text-sm">Selecione uma conversa</p>
				<p className="max-w-xs text-muted-foreground text-xs">
					Abra uma conversa para ler as mensagens e ver os dados do contato.
				</p>
			</div>
		</div>
	);
}

function InboxPage() {
	const trpc = useTRPC();
	const { thread: threadFromUrl } = Route.useSearch();
	const { data: threads } = useSuspenseQuery(trpc.inbox.list.queryOptions({}));
	const [selectedId, setSelectedId] = useState<string | null>(
		threadFromUrl ?? null,
	);
	useInboxSSE();

	useEffect(() => {
		if (threadFromUrl) setSelectedId(threadFromUrl);
	}, [threadFromUrl]);

	const typedThreads = threads as ThreadRow[];
	const selectedThread = selectedId
		? typedThreads.find((thread) => thread.id === selectedId)
		: null;

	return (
		<div className="flex h-full min-h-0 flex-col overflow-hidden">
			<div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b bg-background px-4 md:px-5">
				<div>
					<div className="flex items-center gap-2">
						<h1 className="font-semibold text-sm">Caixa de entrada</h1>
						<Badge variant="outline" className="h-5 px-2 text-[10px]">
							{typedThreads.reduce(
								(total, thread) => total + thread.unreadCount,
								0,
							)}{" "}
							não lidas
						</Badge>
					</div>
					<p className="text-muted-foreground text-xs">
						Acompanhe as conversas do WhatsApp capturadas dos dispositivos
						conectados.
					</p>
				</div>
				<Tabs defaultValue="all">
					<TabsList className="hidden h-8 md:inline-flex">
						<TabsTrigger value="all" className="px-3 text-xs">
							Todas
						</TabsTrigger>
						<TabsTrigger value="unread" className="px-3 text-xs">
							Não lidas
						</TabsTrigger>
					</TabsList>
				</Tabs>
			</div>

			<div className="grid min-h-0 flex-1 grid-cols-[320px_minmax(0,1fr)_280px] overflow-hidden bg-muted/30">
				<Card className="rounded-none border-0 border-r bg-card/80 py-0 ring-0">
					<CardContent className="flex h-full min-h-0 flex-col p-0">
						<ThreadList
							threads={typedThreads}
							selectedId={selectedId}
							onSelect={setSelectedId}
						/>
					</CardContent>
				</Card>

				<Card className="flex min-w-0 rounded-none border-0 bg-card py-0 ring-0">
					<CardContent className="flex min-h-0 flex-1 flex-col p-0">
						{selectedThread ? (
							<>
								<ThreadHeader thread={selectedThread} />
								<ThreadView thread={selectedThread} />
							</>
						) : (
							<EmptyThread />
						)}
					</CardContent>
				</Card>

				<div className="min-h-0 border-l bg-card/80">
					{selectedThread ? (
						<ThreadDetails thread={selectedThread} />
					) : (
						<div className="flex h-full items-center justify-center p-6 text-center text-muted-foreground text-xs">
							Os detalhes do contato aparecem depois de selecionar uma conversa.
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
