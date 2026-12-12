import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@whatsapp-flow/ui/components/dropdown-menu";
import { Input } from "@whatsapp-flow/ui/components/input";
import {
	NativeSelect,
	NativeSelectOption,
} from "@whatsapp-flow/ui/components/native-select";
import {
	CalendarClock,
	Megaphone,
	MessagesSquare,
	MoreHorizontal,
	Plus,
	RefreshCw,
	Search,
	Send,
	Settings2,
	ShieldCheck,
	UsersRound,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { useActiveOrganization } from "@/components/active-organization";
import { AgendamentosGrupo } from "@/components/agendamentos-grupo";
import { DataTable } from "@/components/data-table";
import { GrupoAutomacaoDialog } from "@/components/grupo-automacao";
import { GrupoConversaDialog } from "@/components/grupo-conversa";
import { GrupoDisparoDialog } from "@/components/grupo-disparo";
import {
	AVISO_META_GRUPOS,
	ComunidadeDetalheDialog,
	CriarComunidadeDialog,
	CriarGrupoDialog,
	dispositivosBaileysConectados,
	GrupoDetalheDialog,
} from "@/components/grupos-comunidades";
import {
	ResourceSyncControls,
	useResourceSyncCompletion,
} from "@/components/resource-sync-controls";
import { TagBadges, TagPicker } from "@/components/tag-picker";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute("/dashboard/$organizationSlug/groups")({
	component: GroupsPage,
	validateSearch: z.object({ aba: z.string().optional() }),
});

const ABAS = [
	{ value: "grupos", label: "Grupos" },
	{ value: "comunidades", label: "Comunidades" },
	{ value: "agendamentos", label: "Agendamentos" },
	{ value: "campanhas", label: "Campanhas" },
] as const;
type Aba = (typeof ABAS)[number]["value"];

function GroupsPage() {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const searchParams = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const aba: Aba = ABAS.some((item) => item.value === searchParams.aba)
		? (searchParams.aba as Aba)
		: "grupos";
	const trocarAba = (value: Aba) => {
		void navigate({
			search: { aba: value === "grupos" ? undefined : value },
		});
	};
	const trackSyncCompletion = useResourceSyncCompletion("groups");
	const [search, setSearch] = useState("");
	const [filtroDeviceId, setFiltroDeviceId] = useState("");
	const [filtroTagId, setFiltroTagId] = useState("");
	const [criarGrupoAberto, setCriarGrupoAberto] = useState(false);
	const [criarComunidadeAberta, setCriarComunidadeAberta] = useState(false);
	const [grupoAberto, setGrupoAberto] = useState<{
		id: string;
		deviceId: string;
	} | null>(null);
	const [comunidadeAberta, setComunidadeAberta] = useState<{
		id: string;
		deviceId: string;
	} | null>(null);
	const [conversa, setConversa] = useState<{
		id: string;
		subject: string;
	} | null>(null);
	const [automacaoGrupo, setAutomacaoGrupo] = useState<{
		id: string;
		subject: string;
	} | null>(null);
	const [deviceSyncId, setDeviceSyncId] = useState("");

	// Lista principal por organização (com última mensagem/não lidas) +
	// metadados de comunidade/avisos da gestão, cruzados pelo id do grupo.
	const { data: groups = [], refetch } = useSuspenseQuery(
		trpc.groupConversation.listGroups.queryOptions({
			tenantId: organization.id,
			search: search || undefined,
			deviceId: filtroDeviceId || undefined,
			limit: 200,
		}),
	);
	const { data: gruposMeta = [], refetch: refetchMeta } = useQuery(
		trpc.group.list.queryOptions({
			search: search || undefined,
			limit: 100,
			tenantId: organization.id,
		}),
	);
	const { data: devices = [] } = useSuspenseQuery(
		trpc.device.list.queryOptions({ tenantId: organization.id }),
	);
	const comunidades = useQuery(
		trpc.community.list.queryOptions({
			tenantId: organization.id,
			limit: 100,
		}),
	);
	const { data: disparos = [], refetch: refetchDisparos } = useQuery(
		trpc.groupConversation.listBroadcasts.queryOptions({
			tenantId: organization.id,
			limit: 10,
		}),
	);
	const campanhas = useQuery({
		...trpc.campaign.list.queryOptions({ tenantId: organization.id }),
		enabled: aba === "campanhas",
	});
	const metaPorId = useMemo(
		() => new Map(gruposMeta.map((grupo) => [grupo.id, grupo])),
		[gruposMeta],
	);
	const tagsDisponiveis = useMemo(() => {
		const mapa = new Map<string, string>();
		for (const grupo of groups)
			for (const tag of grupo.tags) mapa.set(tag.id, tag.name);
		return [...mapa.entries()]
			.map(([id, name]) => ({ id, name }))
			.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
	}, [groups]);
	const gruposFiltrados = filtroTagId
		? groups.filter((grupo) => grupo.tags.some((tag) => tag.id === filtroTagId))
		: groups;
	const devicesById = new Map(devices.map((device) => [device.id, device]));
	const baileysConectados = dispositivosBaileysConectados(devices);
	const temDispositivoMeta = devices.some(
		(device) => device.provider === "meta_cloud",
	);

	const recarregarTudo = () => {
		void refetch();
		void refetchMeta();
		void comunidades.refetch();
	};

	const syncOneMut = useMutation(
		trpc.group.syncOne.mutationOptions({
			onSuccess: (result) => {
				trackSyncCompletion(result);
				toast.success("Sincronização do grupo enfileirada");
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const sincronizarTudoMut = useMutation(
		trpc.group.sincronizarTudo.mutationOptions({
			onSuccess: (resultado) => {
				toast.success(
					`Sincronização completa: ${resultado.grupos} grupo(s), ${resultado.comunidades} comunidade(s) e ${resultado.subgrupos} subgrupo(s).`,
				);
				recarregarTudo();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const columns = [
		{
			key: "subject",
			header: "Nome do grupo",
			cell: (row: (typeof groups)[0]) => {
				const meta = metaPorId.get(row.id);
				return (
					<div className="flex min-w-0 flex-col">
						<span className="truncate font-medium text-xs">{row.subject}</span>
						{row.description && (
							<span className="max-w-xs truncate text-[10px] text-muted-foreground">
								{row.description}
							</span>
						)}
						<span className="text-[10px] text-muted-foreground md:hidden">
							{row.participantCount} membro(s)
							{row.isMember ? "" : " · saiu"}
						</span>
						<div className="flex flex-wrap gap-1 pt-0.5">
							{meta?.ehGrupoAvisos && (
								<Badge className="h-4 px-1 text-[9px]">Grupo de avisos</Badge>
							)}
							{meta?.comunidadePaiJid && !meta.ehGrupoAvisos && (
								<Badge variant="outline" className="h-4 px-1 text-[9px]">
									Subgrupo de comunidade
								</Badge>
							)}
							{meta?.somenteAdminsEnviam && (
								<Badge variant="secondary" className="h-4 px-1 text-[9px]">
									Só admins enviam
								</Badge>
							)}
						</div>
					</div>
				);
			},
		},
		{
			key: "participants",
			header: "Membros",
			className: "hidden md:table-cell",
			headClassName: "hidden md:table-cell",
			cell: (row: (typeof groups)[0]) => (
				<span className="text-xs">{row.participantCount}</span>
			),
		},
		{
			key: "device",
			header: "Dispositivo",
			className: "hidden lg:table-cell",
			headClassName: "hidden lg:table-cell",
			cell: (row: (typeof groups)[0]) => (
				<span className="text-xs">
					{devicesById.get(row.deviceId)?.name ?? "—"}
				</span>
			),
		},
		{
			key: "isMember",
			header: "Membro",
			className: "hidden md:table-cell",
			headClassName: "hidden md:table-cell",
			cell: (row: (typeof groups)[0]) => (
				<Badge
					variant={row.isMember ? "default" : "secondary"}
					className="h-4 px-1 text-[9px]"
				>
					{row.isMember ? "✓" : "Saiu"}
				</Badge>
			),
		},
		{
			key: "tags",
			header: "Tags",
			className: "hidden lg:table-cell",
			headClassName: "hidden lg:table-cell",
			cell: (row: (typeof groups)[0]) => (
				<div className="flex items-center gap-1">
					<TagBadges tags={row.tags} />
					<TagPicker
						resource="group"
						resourceId={row.id}
						tags={row.tags}
						onSaved={recarregarTudo}
					/>
				</div>
			),
		},
		{
			key: "lastMessage",
			header: "Última mensagem",
			className: "hidden xl:table-cell",
			headClassName: "hidden xl:table-cell",
			cell: (row: (typeof groups)[0]) => (
				<div className="flex max-w-[220px] flex-col">
					<span className="truncate text-xs">
						{row.lastMessageText ?? "Sem histórico gravado"}
					</span>
					{row.unreadCount > 0 && (
						<Badge className="mt-0.5 h-4 w-fit px-1 text-[9px]">
							{row.unreadCount} não lida{row.unreadCount === 1 ? "" : "s"}
						</Badge>
					)}
				</div>
			),
		},
		{
			key: "actions",
			header: "",
			cell: (row: (typeof groups)[0]) => {
				const device = devicesById.get(row.deviceId);
				const canSync =
					device?.provider === "baileys" && device?.status === "connected";
				return (
					<div className="flex items-center justify-end gap-1">
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="h-7 text-[11px]"
							onClick={() => setConversa({ id: row.id, subject: row.subject })}
						>
							<MessagesSquare className="size-3.5" />
							<span className="hidden sm:inline">Conversa</span>
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="hidden h-7 text-[11px] sm:inline-flex"
							onClick={() =>
								setGrupoAberto({ id: row.id, deviceId: row.deviceId })
							}
						>
							<Settings2 className="size-3.5" /> Gerenciar
						</Button>
						<DropdownMenu>
							<DropdownMenuTrigger
								render={
									<Button
										variant="ghost"
										size="icon-xs"
										className="size-6"
										aria-label={`Mais ações do grupo ${row.subject}`}
									/>
								}
							>
								<MoreHorizontal className="size-3.5" />
							</DropdownMenuTrigger>
							<DropdownMenuContent align="end">
								<DropdownMenuItem
									onClick={() =>
										setGrupoAberto({ id: row.id, deviceId: row.deviceId })
									}
								>
									<Settings2 className="size-3.5" />
									Gerenciar grupo e participantes
								</DropdownMenuItem>
								<DropdownMenuItem
									onClick={() =>
										setAutomacaoGrupo({ id: row.id, subject: row.subject })
									}
								>
									<ShieldCheck className="size-3.5" />
									Boas-vindas e moderação
								</DropdownMenuItem>
								<DropdownMenuItem
									disabled={!canSync || syncOneMut.isPending}
									onClick={() =>
										syncOneMut.mutate({
											id: row.id,
											tenantId: organization.id,
										})
									}
								>
									<RefreshCw className="size-3.5" />
									Atualizar pelo WhatsApp
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					</div>
				);
			},
		},
	];

	const listaComunidades = comunidades.data ?? [];
	const campanhasGrupos = (campanhas.data ?? []).filter((campanha) => {
		const audiencia = campanha.audience as { tipo?: string } | null;
		return audiencia?.tipo === "grupos";
	});

	return (
		<div className="flex min-w-0 flex-col gap-4 p-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="min-w-0">
					<h1 className="font-semibold text-base">Grupos e comunidades</h1>
					<p className="text-muted-foreground text-xs">
						{groups.length} grupo{groups.length === 1 ? "" : "s"} ·{" "}
						{listaComunidades.length} comunidade
						{listaComunidades.length === 1 ? "" : "s"} · gestão pelo WhatsApp
						por QR Code (Baileys)
					</p>
				</div>
				<ResourceSyncControls devices={devices} resource="groups" />
			</div>

			{temDispositivoMeta && (
				<p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 text-xs dark:bg-amber-950 dark:text-amber-100">
					{AVISO_META_GRUPOS}
				</p>
			)}

			<div
				className="flex max-w-full flex-wrap rounded-md border p-0.5"
				role="tablist"
				aria-label="Seções de grupos"
			>
				{ABAS.map((item) => (
					<Button
						key={item.value}
						size="sm"
						variant={aba === item.value ? "default" : "ghost"}
						className="h-7 flex-1 text-xs sm:flex-none"
						onClick={() => trocarAba(item.value)}
					>
						{item.label}
					</Button>
				))}
			</div>

			{aba === "grupos" && (
				<>
					<div className="flex flex-wrap items-center gap-2">
						<Button
							size="sm"
							className="h-8 text-xs"
							disabled={baileysConectados.length === 0}
							onClick={() => setCriarGrupoAberto(true)}
						>
							<Plus className="size-3.5" /> Criar grupo
						</Button>
						<GrupoDisparoDialog
							tenantId={organization.id}
							onConcluido={() => {
								void refetchDisparos();
								recarregarTudo();
							}}
						/>
						<Button
							size="sm"
							variant="outline"
							className="h-8 text-xs"
							onClick={() => trocarAba("agendamentos")}
						>
							<CalendarClock className="size-3.5" /> Programar mensagem
						</Button>
						<Button
							size="sm"
							variant="outline"
							className="h-8 text-xs"
							onClick={() => trocarAba("campanhas")}
						>
							<Megaphone className="size-3.5" /> Campanha por grupo
						</Button>
						<div className="flex flex-wrap items-center gap-2">
							<NativeSelect
								aria-label="Dispositivo para sincronização completa"
								className="h-8 min-w-44 text-xs"
								value={deviceSyncId}
								onChange={(event) => setDeviceSyncId(event.target.value)}
								disabled={baileysConectados.length === 0}
							>
								<NativeSelectOption value="">
									{baileysConectados.length === 0
										? "Nenhum dispositivo QR conectado"
										: "Dispositivo p/ sincronizar tudo"}
								</NativeSelectOption>
								{baileysConectados.map((device) => (
									<NativeSelectOption key={device.id} value={device.id}>
										{device.name}
									</NativeSelectOption>
								))}
							</NativeSelect>
							<Button
								size="sm"
								variant="outline"
								className="h-8 text-xs"
								disabled={!deviceSyncId || sincronizarTudoMut.isPending}
								onClick={() =>
									sincronizarTudoMut.mutate({
										deviceId: deviceSyncId,
										tenantId: organization.id,
									})
								}
							>
								<RefreshCw className="size-3.5" />
								Sincronizar grupos e comunidades
							</Button>
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<div className="relative w-full max-w-xs">
							<Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
							<Input
								className="h-8 pl-8 text-xs"
								aria-label="Buscar grupos"
								placeholder="Buscar grupos..."
								value={search}
								onChange={(e) => setSearch(e.target.value)}
							/>
						</div>
						<NativeSelect
							aria-label="Filtrar por dispositivo"
							className="h-8 min-w-40 text-xs"
							value={filtroDeviceId}
							onChange={(event) => setFiltroDeviceId(event.target.value)}
						>
							<NativeSelectOption value="">
								Todos os dispositivos
							</NativeSelectOption>
							{devices.map((device) => (
								<NativeSelectOption key={device.id} value={device.id}>
									{device.name}
								</NativeSelectOption>
							))}
						</NativeSelect>
						<NativeSelect
							aria-label="Filtrar por tag de grupo"
							className="h-8 min-w-36 text-xs"
							value={filtroTagId}
							onChange={(event) => setFiltroTagId(event.target.value)}
						>
							<NativeSelectOption value="">Todas as tags</NativeSelectOption>
							{tagsDisponiveis.map((tag) => (
								<NativeSelectOption key={tag.id} value={tag.id}>
									{tag.name}
								</NativeSelectOption>
							))}
						</NativeSelect>
					</div>

					{disparos.length > 0 && (
						<div className="rounded-md border p-3">
							<p className="mb-2 font-medium text-xs">
								Disparos manuais recentes para grupos
							</p>
							<div className="flex flex-col gap-1">
								{disparos.map((disparo) => (
									<p key={disparo.id} className="text-muted-foreground text-xs">
										{new Date(disparo.createdAt).toLocaleString("pt-BR")} ·{" "}
										{disparo.totalGroups} grupo(s) · {disparo.sentGroups}{" "}
										enviado(s) · {disparo.failedGroups} erro(s) ·{" "}
										{disparo.status === "concluido"
											? "concluído"
											: disparo.status === "concluido_com_erros"
												? "concluído com erros"
												: disparo.status === "enviando"
													? "enviando"
													: "pendente"}
										{disparo.text ? ` · “${disparo.text.slice(0, 80)}”` : ""}
									</p>
								))}
							</div>
						</div>
					)}

					{gruposFiltrados.length === 0 ? (
						<div className="flex flex-col items-center gap-2 py-16 text-muted-foreground">
							<UsersRound className="size-8 opacity-30" />
							<p className="max-w-md text-center text-xs">
								{search || filtroDeviceId || filtroTagId
									? "Nenhum grupo encontrado com esses filtros"
									: "Nenhum grupo ainda — conecte um dispositivo por QR Code e sincronize, ou crie um grupo novo"}
							</p>
						</div>
					) : (
						<DataTable
							data={gruposFiltrados}
							columns={columns}
							getRowKey={(row) => row.id}
						/>
					)}
				</>
			)}

			{aba === "comunidades" && (
				<>
					<div className="flex flex-wrap items-center gap-2">
						<Button
							size="sm"
							className="h-8 text-xs"
							disabled={baileysConectados.length === 0}
							onClick={() => setCriarComunidadeAberta(true)}
						>
							<Plus className="size-3.5" /> Criar comunidade
						</Button>
						<p className="text-muted-foreground text-xs">
							Subgrupos, grupo de avisos e participantes — só no WhatsApp por QR
							Code.
						</p>
					</div>
					{comunidades.isLoading ? (
						<p className="py-10 text-center text-muted-foreground text-xs">
							Carregando comunidades...
						</p>
					) : comunidades.isError ? (
						<p className="py-10 text-center text-destructive text-xs">
							{comunidades.error.message}
						</p>
					) : listaComunidades.length === 0 ? (
						<div className="flex flex-col items-center gap-2 py-16 text-muted-foreground">
							<UsersRound className="size-8 opacity-30" />
							<p className="max-w-md text-center text-xs">
								Nenhuma comunidade ainda. Conecte um dispositivo por QR Code e
								use "Sincronizar grupos e comunidades" na aba Grupos, ou crie
								uma comunidade nova. Comunidades não existem na API oficial da
								Meta.
							</p>
						</div>
					) : (
						<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
							{listaComunidades.map((comunidade) => (
								<div
									key={comunidade.id}
									className="flex min-w-0 flex-col gap-2 rounded-md border p-3"
								>
									<div className="flex items-start justify-between gap-2">
										<div className="min-w-0">
											<p className="truncate font-medium text-xs">
												{comunidade.nome}
											</p>
											{comunidade.descricao && (
												<p className="line-clamp-2 text-[11px] text-muted-foreground">
													{comunidade.descricao}
												</p>
											)}
										</div>
										<Badge
											variant={comunidade.ehMembro ? "default" : "secondary"}
											className="shrink-0 text-[9px]"
										>
											{comunidade.ehMembro ? "Membro" : "Saiu"}
										</Badge>
									</div>
									<p className="text-[11px] text-muted-foreground">
										{comunidade.totalParticipantes} participante(s) ·{" "}
										{comunidade.subgrupos.length} subgrupo(s)
										{comunidade.grupoAvisosJid
											? " · grupo de avisos identificado"
											: " · grupo de avisos não identificado"}
									</p>
									{comunidade.subgrupos.length > 0 && (
										<div className="flex flex-wrap gap-1">
											{comunidade.subgrupos.slice(0, 6).map((sub) => (
												<Badge
													key={sub.id}
													variant={sub.ehGrupoAvisos ? "default" : "outline"}
													className="text-[9px]"
												>
													{sub.ehGrupoAvisos ? "Avisos: " : ""}
													{sub.nome}
												</Badge>
											))}
										</div>
									)}
									{comunidade.avisoProvedor && (
										<p className="text-[11px] text-amber-700 dark:text-amber-300">
											{comunidade.avisoProvedor}
										</p>
									)}
									<Button
										size="sm"
										variant="outline"
										className="mt-auto h-8 self-start text-xs"
										onClick={() =>
											setComunidadeAberta({
												id: comunidade.id,
												deviceId: comunidade.deviceId,
											})
										}
									>
										<Settings2 className="size-3.5" /> Gerenciar comunidade
									</Button>
								</div>
							))}
						</div>
					)}
				</>
			)}

			{aba === "agendamentos" && (
				<AgendamentosGrupo tenantId={organization.id} />
			)}

			{aba === "campanhas" && (
				<div className="flex flex-col gap-3">
					<div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
						<div className="min-w-0">
							<p className="font-medium text-xs">Campanha por grupo</p>
							<p className="text-muted-foreground text-xs">
								Envie para todos os grupos do dispositivo, por tag de grupo ou
								seleção manual — com intervalo, teto diário de grupos e
								relatório por grupo. Só no WhatsApp por QR Code; envio em massa
								pode banir o número.
							</p>
						</div>
						<Button
							size="sm"
							className="h-8 shrink-0 text-xs"
							render={
								<Link
									to="/dashboard/$organizationSlug/campaigns"
									params={{ organizationSlug: organization.slug }}
									search={{ publico: "grupos" }}
								/>
							}
						>
							<Send className="size-3.5" /> Nova campanha para grupos
						</Button>
					</div>
					{campanhas.isLoading ? (
						<p className="py-10 text-center text-muted-foreground text-xs">
							Carregando campanhas...
						</p>
					) : campanhasGrupos.length === 0 ? (
						<p className="py-10 text-center text-muted-foreground text-xs">
							Nenhuma campanha para grupos ainda.
						</p>
					) : (
						<div className="flex flex-col gap-2">
							{campanhasGrupos.map((campanha) => (
								<div
									key={campanha.id}
									className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
								>
									<div className="min-w-0">
										<p className="truncate font-medium text-xs">
											{campanha.name}
										</p>
										<p className="text-[11px] text-muted-foreground">
											{new Date(campanha.createdAt).toLocaleString("pt-BR")} ·{" "}
											{campanha.totalDestinatarios} grupo(s) ·{" "}
											{campanha.progresso}% processado
										</p>
									</div>
									<Badge variant="outline" className="text-[9px]">
										{campanha.status}
									</Badge>
								</div>
							))}
						</div>
					)}
				</div>
			)}

			<CriarGrupoDialog
				organizationId={organization.id}
				devices={devices}
				aberto={criarGrupoAberto}
				onFechar={() => setCriarGrupoAberto(false)}
				onCriado={recarregarTudo}
			/>
			<CriarComunidadeDialog
				organizationId={organization.id}
				devices={devices}
				aberto={criarComunidadeAberta}
				onFechar={() => setCriarComunidadeAberta(false)}
				onCriada={recarregarTudo}
			/>
			<GrupoDetalheDialog
				organizationId={organization.id}
				groupId={grupoAberto?.id ?? null}
				deviceId={grupoAberto?.deviceId ?? ""}
				onFechar={() => setGrupoAberto(null)}
				onAlterado={recarregarTudo}
			/>
			<ComunidadeDetalheDialog
				organizationId={organization.id}
				communityId={comunidadeAberta?.id ?? null}
				deviceId={comunidadeAberta?.deviceId ?? ""}
				gruposDoDispositivo={groups
					.filter((grupo) => grupo.deviceId === comunidadeAberta?.deviceId)
					.map((grupo) => ({
						id: grupo.id,
						subject: grupo.subject,
						jid: grupo.jid,
					}))}
				onFechar={() => setComunidadeAberta(null)}
				onAlterado={recarregarTudo}
			/>
			<GrupoConversaDialog
				tenantId={organization.id}
				groupId={conversa?.id ?? null}
				groupSubject={conversa?.subject ?? ""}
				open={conversa !== null}
				onOpenChange={(open) => {
					if (!open) {
						setConversa(null);
						recarregarTudo();
					}
				}}
			/>
			<GrupoAutomacaoDialog
				group={automacaoGrupo}
				open={automacaoGrupo !== null}
				onOpenChange={(open) => {
					if (!open) setAutomacaoGrupo(null);
				}}
			/>
		</div>
	);
}
