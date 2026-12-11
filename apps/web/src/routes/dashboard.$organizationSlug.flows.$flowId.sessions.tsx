import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@whatsapp-flow/ui/components/alert-dialog";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button, buttonVariants } from "@whatsapp-flow/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@whatsapp-flow/ui/components/card";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@whatsapp-flow/ui/components/table";
import { cn } from "@whatsapp-flow/ui/lib/utils";
import { ArrowLeft, CheckCircle, Clock, Loader2, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useActiveOrganization } from "@/components/active-organization";
import { useFlowSessionSSE } from "@/hooks/use-flow-session-sse";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute(
	"/dashboard/$organizationSlug/flows/$flowId/sessions",
)({
	component: FlowSessionsPage,
});

type SessionRow = {
	id: string;
	contactNumber: string;
	status: string;
	waitingNodeId: string;
	executionLogId: string;
	expiresAt: string | null;
	createdAt: string;
	completedAt: string | null;
	variables: unknown;
	nodeResults: unknown;
};

type TimelineEvent = {
	id: string;
	type: string;
	nodeId: string | null;
	message: string | null;
	payload: unknown;
	createdAt: string;
};

const activeStatuses = new Set(["waiting", "running"]);

const statusLabels: Record<string, string> = {
	waiting: "Aguardando",
	running: "Executando",
	completed: "Concluída",
	expired: "Expirada",
	failed: "Falhou",
	success: "Sucesso",
	error: "Erro",
	cancelled: "Cancelada",
};

const statusVariants: Record<
	string,
	"default" | "secondary" | "destructive" | "outline"
> = {
	waiting: "secondary",
	running: "default",
	completed: "default",
	expired: "outline",
	failed: "destructive",
};

function isActiveSession(status: string) {
	return activeStatuses.has(status);
}

function resolveNodeLabel(
	nodeId: string,
	nodes: { id: string; type?: string; data?: Record<string, unknown> }[],
) {
	const node = nodes.find((n) => n.id === nodeId);
	if (!node) return nodeId;
	const data = node.data ?? {};
	const label =
		(typeof data.label === "string" && data.label) ||
		(typeof data.nodeType === "string" && data.nodeType) ||
		node.type;
	return label ?? nodeId;
}

function normalizePayload(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function formatEventType(type: string) {
	return type.replaceAll(".", " ");
}

function SessionTimeline({
	sessionId,
	flowNodes,
}: {
	sessionId: string;
	flowNodes: { id: string; type?: string; data?: Record<string, unknown> }[];
}) {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const { data } = useSuspenseQuery(
		trpc.flowSession.timeline.queryOptions({
			id: sessionId,
			tenantId: organization.id,
		}),
	);
	const events = data as TimelineEvent[];

	if (events.length === 0) {
		return (
			<div className="rounded-lg border bg-background p-3 text-muted-foreground text-xs">
				Nenhum evento da linha do tempo registrado ainda.
			</div>
		);
	}

	return (
		<div>
			<p className="mb-2 font-medium text-xs">Linha do tempo da execução</p>
			<div className="space-y-1.5">
				{events.map((event) => {
					const payload = normalizePayload(event.payload);
					const maskedPreview =
						typeof payload.maskedPreview === "string"
							? payload.maskedPreview
							: null;
					return (
						<div
							key={event.id}
							className="rounded-lg border bg-background p-2.5 text-xs"
						>
							<div className="flex items-center justify-between gap-2">
								<span className="font-medium capitalize">
									{formatEventType(event.type)}
								</span>
								<span className="text-[10px] text-muted-foreground">
									{new Date(event.createdAt).toLocaleTimeString("pt-BR")}
								</span>
							</div>
							{event.nodeId && (
								<p className="mt-0.5 text-muted-foreground">
									{resolveNodeLabel(event.nodeId, flowNodes)}
								</p>
							)}
							{event.message && (
								<p className="mt-1 text-muted-foreground">{event.message}</p>
							)}
							{maskedPreview && (
								<p className="mt-1 font-mono text-muted-foreground">
									Resposta: {maskedPreview}
								</p>
							)}
						</div>
					);
				})}
			</div>
		</div>
	);
}

function SessionDetails({
	session,
	nodeLabel,
	flowNodes,
	onCancel,
	isCancelling,
}: {
	session: SessionRow;
	nodeLabel: string;
	flowNodes: { id: string; type?: string; data?: Record<string, unknown> }[];
	onCancel: () => void;
	isCancelling: boolean;
}) {
	const variables = useMemo(() => {
		if (!session.variables || typeof session.variables !== "object") return {};
		return session.variables as Record<string, string>;
	}, [session.variables]);

	const nodeResults = useMemo(() => {
		if (!Array.isArray(session.nodeResults)) return [];
		return session.nodeResults as {
			nodeId: string;
			status: string;
			output?: string;
			error?: string;
		}[];
	}, [session.nodeResults]);
	const canCancel = isActiveSession(session.status);

	return (
		<Card className="h-full rounded-none border-0 border-l bg-card/80 py-0 ring-0">
			<CardHeader className="border-b px-4 py-4">
				<CardTitle className="text-sm">Detalhes da sessão</CardTitle>
				<CardDescription className="font-mono text-xs">
					{session.contactNumber}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4 p-4">
				<div className="space-y-2">
					<div className="flex items-center justify-between rounded-lg border bg-background p-3">
						<span className="text-muted-foreground text-xs">Status</span>
						<Badge variant={statusVariants[session.status] ?? "outline"}>
							{statusLabels[session.status] ?? session.status}
						</Badge>
					</div>
					<div className="rounded-lg border bg-background p-3">
						<p className="text-[10px] text-muted-foreground uppercase tracking-wide">
							Bloco atual
						</p>
						<p className="mt-1 font-medium text-sm">{nodeLabel}</p>
						<p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
							{session.waitingNodeId}
						</p>
					</div>
					<div className="rounded-lg border bg-background p-3">
						<p className="text-[10px] text-muted-foreground uppercase tracking-wide">
							Iniciada em
						</p>
						<p className="mt-1 text-xs">
							{new Date(session.createdAt).toLocaleString("pt-BR")}
						</p>
					</div>
					{session.completedAt && (
						<div className="rounded-lg border bg-background p-3">
							<p className="text-[10px] text-muted-foreground uppercase tracking-wide">
								Concluída em
							</p>
							<p className="mt-1 text-xs">
								{new Date(session.completedAt).toLocaleString("pt-BR")}
							</p>
						</div>
					)}
					{session.expiresAt && canCancel && (
						<div className="rounded-lg border bg-background p-3">
							<p className="text-[10px] text-muted-foreground uppercase tracking-wide">
								Expira em
							</p>
							<p className="mt-1 text-xs">
								{new Date(session.expiresAt).toLocaleString("pt-BR")}
							</p>
						</div>
					)}
				</div>

				{Object.keys(variables).length > 0 && (
					<div>
						<p className="mb-2 font-medium text-xs">Variáveis mascaradas</p>
						<div className="space-y-1 rounded-lg border bg-background p-3">
							{Object.entries(variables).map(([key, value]) => (
								<div key={key} className="flex gap-2 text-xs">
									<span className="font-mono text-muted-foreground">{key}</span>
									<span className="truncate font-mono">{value}</span>
								</div>
							))}
						</div>
					</div>
				)}

				<SessionTimeline sessionId={session.id} flowNodes={flowNodes} />

				{nodeResults.length > 0 && (
					<div>
						<p className="mb-2 font-medium text-xs">
							Resumo do progresso dos blocos
						</p>
						<div className="space-y-1.5">
							{nodeResults.map((result, index) => (
								<div
									key={`${result.nodeId}-${index}`}
									className="rounded-lg border bg-background p-2.5 text-xs"
								>
									<div className="flex items-center justify-between gap-2">
										<span className="truncate font-medium">
											{resolveNodeLabel(result.nodeId, flowNodes)}
										</span>
										<Badge
											variant={
												result.status === "success" ? "default" : "destructive"
											}
											className="h-4 px-1.5 text-[9px]"
										>
											{statusLabels[result.status] ?? result.status}
										</Badge>
									</div>
									{result.output && (
										<p className="mt-1 truncate text-muted-foreground">
											{result.output}
										</p>
									)}
									{result.error && (
										<p className="mt-1 truncate text-destructive">
											{result.error}
										</p>
									)}
								</div>
							))}
						</div>
					</div>
				)}

				{canCancel && (
					<Button
						variant="destructive"
						size="sm"
						className="w-full text-xs"
						onClick={onCancel}
						disabled={isCancelling}
					>
						<XCircle className="size-3.5" />
						{isCancelling ? "Cancelando..." : "Cancelar sessão"}
					</Button>
				)}
			</CardContent>
		</Card>
	);
}

function FlowSessionsPage() {
	const organization = useActiveOrganization();
	const { flowId } = Route.useParams();
	const trpc = useTRPC();
	const { data: flow } = useSuspenseQuery(
		trpc.flow.getById.queryOptions({ id: flowId, tenantId: organization.id }),
	);
	const { data: sessions, refetch } = useSuspenseQuery(
		trpc.flowSession.list.queryOptions({
			flowId,
			tenantId: organization.id,
			status: "all",
			limit: 100,
		}),
	);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [cancelId, setCancelId] = useState<string | null>(null);
	const [tab, setTab] = useState<"active" | "history">("active");
	useFlowSessionSSE(flowId);

	const cancelMut = useMutation(
		trpc.flowSession.cancel.mutationOptions({
			onSuccess: () => {
				toast.success("Sessão cancelada");
				setCancelId(null);
				setSelectedId(null);
				refetch();
			},
			onError: (err) => toast.error(err.message),
		}),
	);

	const flowNodes = (flow.nodes ?? []) as {
		id: string;
		type?: string;
		data?: Record<string, unknown>;
	}[];
	const typedSessions = sessions as SessionRow[];
	const activeSessions = typedSessions.filter((session) =>
		isActiveSession(session.status),
	);
	const historySessions = typedSessions.filter(
		(session) => !isActiveSession(session.status),
	);
	const visibleSessions = tab === "active" ? activeSessions : historySessions;
	const selectedSession = selectedId
		? typedSessions.find((s) => s.id === selectedId)
		: null;

	return (
		<div className="flex h-full min-h-0 flex-col overflow-hidden">
			<div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b bg-background px-4 md:px-5">
				<div>
					<h1 className="font-semibold text-sm">
						{flow.name} · Sessões do fluxo
					</h1>
					<p className="text-muted-foreground text-xs">
						{activeSessions.length} ativa
						{activeSessions.length === 1 ? "" : "s"} · {historySessions.length}{" "}
						no histórico sessões com atualizações em tempo real.
					</p>
				</div>
				<Link
					to="/dashboard/$organizationSlug/flows/$flowId"
					params={{ organizationSlug: organization.slug, flowId }}
					className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
				>
					<ArrowLeft className="size-3.5" />
					Voltar ao editor
				</Link>
			</div>

			<div className="grid min-h-0 flex-1 grid-cols-[1fr_360px] overflow-hidden bg-muted/30">
				<Card className="rounded-none border-0 bg-card/80 py-0 ring-0">
					<CardHeader className="border-b px-4 py-3">
						<div className="flex gap-2">
							<Button
								variant={tab === "active" ? "default" : "outline"}
								size="sm"
								className="h-8 text-xs"
								onClick={() => setTab("active")}
							>
								<Loader2 className="size-3.5" />
								Ativas ({activeSessions.length})
							</Button>
							<Button
								variant={tab === "history" ? "default" : "outline"}
								size="sm"
								className="h-8 text-xs"
								onClick={() => setTab("history")}
							>
								<CheckCircle className="size-3.5" />
								Histórico ({historySessions.length})
							</Button>
						</div>
					</CardHeader>
					<CardContent className="p-0">
						{visibleSessions.length === 0 ? (
							<div className="flex flex-col items-center gap-3 py-16">
								<Clock className="size-10 text-muted-foreground/50" />
								<div className="space-y-1 text-center">
									<p className="font-medium text-sm">
										Nenhuma sessão {tab === "active" ? "ativa" : "no histórico"}
									</p>
									<p className="text-muted-foreground text-xs">
										As sessões aparecem quando um contato chega a este fluxo.
									</p>
								</div>
							</div>
						) : (
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Contato</TableHead>
										<TableHead>Status</TableHead>
										<TableHead>Bloco atual</TableHead>
										<TableHead>Iniciada em</TableHead>
										<TableHead>
											{tab === "active" ? "Expira em" : "Concluída em"}
										</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{visibleSessions.map((session) => (
										<TableRow
											key={session.id}
											className={cn(
												"cursor-pointer",
												selectedId === session.id && "bg-muted/50",
											)}
											onClick={() => setSelectedId(session.id)}
										>
											<TableCell className="font-medium font-mono">
												{session.contactNumber}
											</TableCell>
											<TableCell>
												<Badge
													variant={statusVariants[session.status] ?? "outline"}
												>
													{session.status === "running" && (
														<Loader2 className="size-3 animate-spin" />
													)}
													{statusLabels[session.status] ?? session.status}
												</Badge>
											</TableCell>
											<TableCell className="text-muted-foreground">
												{resolveNodeLabel(session.waitingNodeId, flowNodes)}
											</TableCell>
											<TableCell className="text-muted-foreground">
												{new Date(session.createdAt).toLocaleString("pt-BR")}
											</TableCell>
											<TableCell className="text-muted-foreground">
												{tab === "active"
													? session.expiresAt
														? new Date(session.expiresAt).toLocaleString(
																"pt-BR",
															)
														: "—"
													: session.completedAt
														? new Date(session.completedAt).toLocaleString(
																"pt-BR",
															)
														: "—"}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						)}
					</CardContent>
				</Card>

				<div className="min-h-0 overflow-y-auto">
					{selectedSession ? (
						<SessionDetails
							session={selectedSession}
							nodeLabel={resolveNodeLabel(
								selectedSession.waitingNodeId,
								flowNodes,
							)}
							flowNodes={flowNodes}
							onCancel={() => setCancelId(selectedSession.id)}
							isCancelling={cancelMut.isPending}
						/>
					) : (
						<div className="flex h-full items-center justify-center p-6 text-center text-muted-foreground text-xs">
							Selecione uma sessão para ver respostas mascaradas, variáveis e a
							linha do tempo.
						</div>
					)}
				</div>
			</div>

			<AlertDialog
				open={!!cancelId}
				onOpenChange={(open) => {
					if (!open) setCancelId(null);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Cancelar a sessão?</AlertDialogTitle>
						<AlertDialogDescription>
							Isso vai expirar a sessão ativa. O contato não ficará mais
							aguardando uma resposta neste fluxo.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Manter a sessão</AlertDialogCancel>
						<AlertDialogAction
							onClick={() => {
								if (cancelId)
									cancelMut.mutate({ id: cancelId, tenantId: organization.id });
							}}
						>
							Cancelar a sessão
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
