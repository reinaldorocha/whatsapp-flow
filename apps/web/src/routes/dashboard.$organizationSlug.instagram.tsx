import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import {
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "@whatsapp-flow/ui/components/tabs";
import {
	Camera,
	Copy,
	Link2,
	MessageCircle,
	RefreshCw,
	Unplug,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { useActiveOrganization } from "@/components/active-organization";
import {
	InstagramContaAutomacoes,
	InstagramContaDiagnostico,
	InstagramContaDirect,
	InstagramContaPublicacao,
	InstagramExportarImportarFluxo,
	InstagramPaginasPublicas,
} from "@/components/instagram-extras";
import { useTRPC } from "@/utils/trpc";

const ABAS = [
	{ value: "visao-geral", label: "Visão geral" },
	{ value: "automacoes", label: "Automações" },
	{ value: "direct", label: "Direct e menu" },
	{ value: "publicacao", label: "Publicação" },
	{ value: "diagnostico", label: "Diagnóstico" },
	{ value: "configuracoes", label: "Configurações" },
] as const;
type Aba = (typeof ABAS)[number]["value"];

export const Route = createFileRoute("/dashboard/$organizationSlug/instagram")({
	component: InstagramPage,
	validateSearch: z.object({
		instagram: z.string().optional(),
		mensagem: z.string().optional(),
		aba: z.string().optional(),
	}),
});

const STATUS_LABELS: Record<string, string> = {
	conectada: "Conectada",
	desconectada: "Desconectada",
	erro: "Erro",
	// Status crus do device-sombra / registros antigos:
	connected: "Conectada",
	disconnected: "Desconectada",
	connecting: "Conectando",
	banned: "Banida",
	error: "Erro",
};
const EVENT_TYPE_LABELS: Record<string, string> = {
	comentario: "Comentário",
	dm: "DM",
	story: "Resposta a story",
	postback: "Toque em botão",
	reacao: "Reação",
};
const EVENT_STATUS_LABELS: Record<string, string> = {
	recebido: "Recebido",
	processado: "Fluxo disparado",
	sem_match: "Sem fluxo correspondente",
	sessao_retomada: "Resposta retomou o fluxo",
	opt_out: "Opt-out",
	pausado: "Automação pausada (atendimento humano)",
	opt_in: "Opt-in",
	ignorado: "Ignorado",
	sem_conta: "Sem conta conectada",
	erro: "Erro",
};
const TRIGGER_LABELS: Record<string, string> = {
	instagram_comment: "Comentário",
	instagram_dm: "DM",
	instagram_story: "Resposta a story",
};

function CopyField({ label, value }: { label: string; value: string }) {
	return (
		<div className="flex min-w-0 flex-col gap-1">
			<span className="text-[11px] text-muted-foreground">{label}</span>
			<div className="flex items-center gap-2">
				<Input readOnly value={value} className="h-8 min-w-0 flex-1 text-xs" />
				<Button
					size="sm"
					variant="outline"
					className="h-8 shrink-0 gap-1.5 text-xs"
					onClick={() => {
						void navigator.clipboard?.writeText(value);
						toast.success("Copiado");
					}}
				>
					<Copy className="size-3.5" /> Copiar
				</Button>
			</div>
		</div>
	);
}

function AutomacoesDaConta({
	tenantId,
	accountId,
	organizationSlug,
}: {
	tenantId: string;
	accountId: string;
	organizationSlug: string;
}) {
	const trpc = useTRPC();
	const { data: automations = [] } = useQuery(
		trpc.instagram.listAutomations.queryOptions({ tenantId, accountId }),
	);
	return (
		<div>
			<h3 className="font-medium text-xs">Automações desta conta</h3>
			{automations.length === 0 ? (
				<p className="text-[11px] text-muted-foreground">
					Nenhuma ainda. Crie um fluxo, escolha o gatilho do Instagram
					(comentário, DM ou story), monte os blocos e publique na conta — ou
					comece por um modelo pronto abaixo.
				</p>
			) : (
				automations.map((automation) => {
					const config = automation.triggerConfig as {
						triggerKind?: string;
						keywords?: string[];
						matchType?: string;
						postId?: string | null;
						postIds?: string[];
						tagNames?: string[];
					} | null;
					return (
						<div
							key={automation.id}
							className="flex flex-wrap items-center gap-2 py-1 text-xs"
						>
							<Link
								to="/dashboard/$organizationSlug/flows/$flowId"
								params={{
									organizationSlug,
									flowId: automation.id,
								}}
								className="font-medium underline-offset-2 hover:underline"
							>
								{automation.name}
							</Link>
							<Badge variant="outline" className="h-4 px-1 text-[9px]">
								{TRIGGER_LABELS[config?.triggerKind ?? ""] ?? "Instagram"}
							</Badge>
							<span className="min-w-0 break-words text-muted-foreground">
								{config?.matchType === "any"
									? "qualquer texto"
									: (config?.keywords ?? []).join(", ")}
								{(config?.postIds?.length ?? 0) > 1
									? ` · ${config?.postIds?.length} posts/stories`
									: config?.postIds?.[0] || config?.postId
										? ` · post ${config?.postIds?.[0] ?? config?.postId}`
										: ""}
								{config?.tagNames?.length
									? ` · tags: ${config.tagNames.join(", ")}`
									: ""}
							</span>
							<Badge variant="secondary" className="h-4 px-1 text-[9px]">
								{automation.status === "active"
									? "ativo"
									: automation.status === "paused"
										? "pausado"
										: "rascunho"}
							</Badge>
						</div>
					);
				})
			)}
		</div>
	);
}

function ContatosRecentes({
	tenantId,
	accountId,
}: {
	tenantId: string;
	accountId: string;
}) {
	const trpc = useTRPC();
	const { data: contacts = [] } = useQuery(
		trpc.instagram.listContacts.queryOptions({
			tenantId,
			accountId,
			limit: 20,
		}),
	);
	const [linkValues, setLinkValues] = useState<Record<string, string>>({});
	const linkMut = useMutation(
		trpc.instagram.linkContact.mutationOptions({
			onSuccess: () => toast.success("Contato vinculado e tags fundidas"),
			onError: (error) => toast.error(error.message),
		}),
	);
	return (
		<div>
			<h3 className="font-medium text-xs">Contatos recentes</h3>
			{contacts.length === 0 ? (
				<p className="text-[11px] text-muted-foreground">
					Nenhum contato ainda — eles aparecem quando alguém comenta ou chama na
					DM.
				</p>
			) : (
				contacts.map((contact) => (
					<div
						key={contact.id}
						className="flex flex-wrap items-center gap-2 py-1 text-xs"
					>
						<span className="font-medium">
							@{contact.username ?? contact.igsid}
						</span>
						{contact.isFollower ? (
							<Badge variant="secondary" className="h-4 px-1 text-[9px]">
								segue o perfil
							</Badge>
						) : null}
						{contact.optOut ? (
							<Badge variant="outline" className="h-4 px-1 text-[9px]">
								opt-out
							</Badge>
						) : null}
						{contact.tags.map((tagName) => (
							<Badge
								key={tagName}
								variant="outline"
								className="h-4 px-1 text-[9px]"
							>
								{tagName}
							</Badge>
						))}
						{contact.unifiedContactId ? (
							<span className="text-muted-foreground">
								vinculado ao contato unificado
							</span>
						) : (
							<span className="flex w-full flex-wrap items-center gap-1 sm:w-auto">
								<Input
									className="h-7 min-w-0 flex-1 text-xs sm:w-52 sm:flex-none"
									placeholder="E-mail ou telefone p/ vincular"
									value={linkValues[contact.id] ?? ""}
									onChange={(event) =>
										setLinkValues((prev) => ({
											...prev,
											[contact.id]: event.target.value,
										}))
									}
								/>
								<Button
									size="sm"
									variant="outline"
									className="h-7 gap-1 text-xs"
									disabled={linkMut.isPending}
									onClick={() => {
										const value = (linkValues[contact.id] ?? "").trim();
										linkMut.mutate({
											tenantId,
											instagramContactId: contact.id,
											email: value.includes("@") ? value : undefined,
											phone: value.includes("@") ? undefined : value,
										});
									}}
								>
									<Link2 className="size-3.5" /> Vincular
								</Button>
							</span>
						)}
					</div>
				))
			)}
		</div>
	);
}

function InstagramPage() {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const search = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const aba: Aba = ABAS.some((item) => item.value === search.aba)
		? (search.aba as Aba)
		: "visao-geral";
	const trocarAba = (value: string) => {
		void navigate({
			search: (prev) => ({
				...prev,
				aba: value === "visao-geral" ? undefined : value,
			}),
		});
	};
	const { data: status } = useSuspenseQuery(
		trpc.instagram.status.queryOptions({ tenantId: organization.id }),
	);
	const { data: accounts = [], refetch: refetchAccounts } = useSuspenseQuery(
		trpc.instagram.listAccounts.queryOptions({ tenantId: organization.id }),
	);
	const { data: recentEvents = [] } = useSuspenseQuery(
		trpc.instagram.recentEvents.queryOptions({
			tenantId: organization.id,
			limit: 15,
		}),
	);

	useEffect(() => {
		if (search.instagram === "conectado") {
			toast.success("Conta do Instagram conectada");
			void refetchAccounts();
		} else if (search.instagram === "erro") {
			toast.error(search.mensagem ?? "Erro ao conectar o Instagram");
		}
	}, [search.instagram, search.mensagem, refetchAccounts]);

	const disconnectMut = useMutation(
		trpc.instagram.disconnect.mutationOptions({
			onSuccess: () => {
				toast.success("Conta desconectada");
				void refetchAccounts();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const refreshMut = useMutation(
		trpc.instagram.refreshToken.mutationOptions({
			onSuccess: () => {
				toast.success("Token renovado");
				void refetchAccounts();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const connectUrl = `${import.meta.env.VITE_SERVER_URL}/api/instagram/oauth/start?tenantId=${encodeURIComponent(organization.id)}`;

	const cabecalhoConta = (account: (typeof accounts)[number]) => (
		<div className="flex flex-wrap items-center gap-2 text-sm">
			{account.profilePictureUrl ? (
				<img
					src={account.profilePictureUrl}
					alt=""
					className="size-8 rounded-full"
				/>
			) : null}
			<span className="font-medium">@{account.username}</span>
			{account.name ? (
				<span className="text-muted-foreground">{account.name}</span>
			) : null}
			<Badge variant="secondary">
				{STATUS_LABELS[account.status] ?? account.status}
			</Badge>
		</div>
	);

	const semConta = (
		<section className="flex flex-col items-start gap-2 rounded-lg border p-4">
			<p className="text-muted-foreground text-xs">
				Nenhuma conta conectada nesta organização. Conecte na aba Visão geral
				para usar esta área.
			</p>
			<Button
				size="sm"
				variant="outline"
				className="h-8 text-xs"
				onClick={() => trocarAba("visao-geral")}
			>
				Ir para a Visão geral
			</Button>
		</section>
	);

	const porConta = (
		render: (account: (typeof accounts)[number]) => React.ReactNode,
	) =>
		accounts.length === 0 ? (
			semConta
		) : (
			<div className="flex flex-col gap-4">
				{accounts.map((account) => (
					<section
						key={account.id}
						className="flex min-w-0 flex-col gap-3 rounded-lg border p-4"
					>
						{cabecalhoConta(account)}
						{render(account)}
					</section>
				))}
			</div>
		);

	return (
		<div className="flex min-w-0 flex-col gap-4 p-4">
			<div>
				<h1 className="flex items-center gap-2 font-semibold text-lg">
					<Camera className="size-5" /> Instagram
				</h1>
				<p className="text-muted-foreground text-sm">
					Automações de comentário, DM e story no mesmo editor de fluxos do
					WhatsApp, com contatos e tags unificados. Conversas e resposta manual
					ficam no{" "}
					<Link
						to="/dashboard/$organizationSlug/instagram-inbox"
						params={{ organizationSlug: organization.slug }}
						className="underline underline-offset-2"
					>
						Direct do Instagram
					</Link>
					.
				</p>
			</div>

			<Tabs value={aba} onValueChange={trocarAba} className="min-w-0">
				<div className="-mx-4 overflow-x-auto px-4 pb-1">
					<TabsList className="w-max max-w-none justify-start">
						{ABAS.map((item) => (
							<TabsTrigger
								key={item.value}
								value={item.value}
								className="flex-none px-3"
							>
								{item.label}
							</TabsTrigger>
						))}
					</TabsList>
				</div>

				<TabsContent value="visao-geral" keepMounted className="min-w-0">
					<div className="flex flex-col gap-4 pt-2">
						<section className="flex min-w-0 flex-col gap-3 rounded-lg border p-4">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<h2 className="font-semibold text-sm">Contas conectadas</h2>
								<Button
									size="sm"
									className="h-8 gap-1.5 text-xs"
									disabled={!status.configurado}
									onClick={() => {
										window.location.href = connectUrl;
									}}
								>
									<Camera className="size-3.5" /> Conectar conta do Instagram
								</Button>
							</div>
							{!status.configurado ? (
								<p className="text-destructive text-xs">
									O servidor ainda não tem INSTAGRAM_APP_ID/INSTAGRAM_APP_SECRET
									configurados. Veja docs/INSTAGRAM.md para criar o app na Meta.
								</p>
							) : null}
							{accounts.length === 0 ? (
								<p className="text-muted-foreground text-xs">
									Nenhuma conta conectada nesta organização.
								</p>
							) : (
								accounts.map((account) => (
									<div
										key={account.id}
										className="flex min-w-0 flex-col gap-2 rounded-md border p-3"
									>
										<div className="flex flex-wrap items-center gap-2">
											{cabecalhoConta(account)}
											<span className="text-muted-foreground text-xs">
												{account.tokenExpiresAt
													? `token até ${new Date(account.tokenExpiresAt).toLocaleDateString("pt-BR")}`
													: "token sem validade registrada"}
												{account.webhookSubscribedAt
													? " · webhook assinado"
													: " · webhook não assinado"}
											</span>
											<span className="ml-auto flex flex-wrap gap-1">
												<Button
													size="sm"
													variant="outline"
													className="h-7 gap-1 text-xs"
													disabled={refreshMut.isPending || !account.isActive}
													onClick={() =>
														refreshMut.mutate({
															tenantId: organization.id,
															accountId: account.id,
														})
													}
												>
													<RefreshCw className="size-3.5" /> Renovar token
												</Button>
												<Button
													size="sm"
													variant="outline"
													className="h-7 gap-1 text-destructive text-xs"
													disabled={
														disconnectMut.isPending || !account.isActive
													}
													onClick={() =>
														disconnectMut.mutate({
															tenantId: organization.id,
															accountId: account.id,
														})
													}
												>
													<Unplug className="size-3.5" /> Desconectar
												</Button>
											</span>
										</div>
										<div className="flex flex-wrap gap-1">
											<Button
												size="sm"
												variant="ghost"
												className="h-7 text-xs"
												onClick={() => trocarAba("automacoes")}
											>
												Automações
											</Button>
											<Button
												size="sm"
												variant="ghost"
												className="h-7 text-xs"
												onClick={() => trocarAba("diagnostico")}
											>
												Diagnóstico
											</Button>
											<Button
												size="sm"
												variant="ghost"
												className="h-7 gap-1 text-xs"
												render={
													<Link
														to="/dashboard/$organizationSlug/instagram-inbox"
														params={{
															organizationSlug: organization.slug,
														}}
													/>
												}
											>
												<MessageCircle className="size-3.5" /> Abrir o Direct
											</Button>
										</div>
									</div>
								))
							)}
						</section>

						<section className="flex min-w-0 flex-col gap-2 rounded-lg border p-4">
							<h2 className="font-semibold text-sm">Eventos recentes</h2>
							{recentEvents.length === 0 ? (
								<p className="text-muted-foreground text-xs">
									Nenhum evento recebido ainda.
								</p>
							) : (
								recentEvents.map((event) => (
									<div
										key={event.id}
										className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground"
									>
										<span>
											{new Date(event.createdAt).toLocaleString("pt-BR")}
										</span>
										<Badge variant="outline" className="h-4 px-1 text-[9px]">
											{EVENT_TYPE_LABELS[event.eventType] ?? event.eventType}
										</Badge>
										<span>@{event.username ?? "—"}</span>
										<span className="max-w-64 truncate">
											{event.text ?? ""}
										</span>
										<span>
											{EVENT_STATUS_LABELS[event.status] ?? event.status}
											{event.flowName ? ` · ${event.flowName}` : ""}
											{event.attempts > 1
												? ` · ${event.attempts} entregas`
												: ""}
										</span>
									</div>
								))
							)}
						</section>
					</div>
				</TabsContent>

				<TabsContent value="automacoes" keepMounted className="min-w-0">
					<div className="flex flex-col gap-4 pt-2">
						{porConta((account) => (
							<>
								<AutomacoesDaConta
									tenantId={organization.id}
									accountId={account.id}
									organizationSlug={organization.slug}
								/>
								<InstagramContaAutomacoes
									tenantId={organization.id}
									accountId={account.id}
									organizationSlug={organization.slug}
								/>
							</>
						))}
						<InstagramExportarImportarFluxo tenantId={organization.id} />
					</div>
				</TabsContent>

				<TabsContent value="direct" keepMounted className="min-w-0">
					<div className="flex flex-col gap-4 pt-2">
						<section className="flex min-w-0 flex-col items-start gap-2 rounded-lg border p-4">
							<h2 className="font-semibold text-sm">Caixa de entrada</h2>
							<p className="text-muted-foreground text-xs">
								Conversas, histórico, painel do contato (tags, seguidor, opt-out
								e pausa humana) e resposta manual ficam na tela própria do
								Direct.
							</p>
							<Button
								size="sm"
								className="h-8 gap-1.5 text-xs"
								render={
									<Link
										to="/dashboard/$organizationSlug/instagram-inbox"
										params={{ organizationSlug: organization.slug }}
									/>
								}
							>
								<MessageCircle className="size-3.5" /> Abrir o Direct do
								Instagram
							</Button>
						</section>
						{porConta((account) => (
							<>
								<InstagramContaDirect
									tenantId={organization.id}
									accountId={account.id}
									organizationSlug={organization.slug}
								/>
								<ContatosRecentes
									tenantId={organization.id}
									accountId={account.id}
								/>
							</>
						))}
					</div>
				</TabsContent>

				<TabsContent value="publicacao" keepMounted className="min-w-0">
					<div className="pt-2">
						{porConta((account) => (
							<InstagramContaPublicacao
								tenantId={organization.id}
								accountId={account.id}
								organizationSlug={organization.slug}
							/>
						))}
					</div>
				</TabsContent>

				<TabsContent value="diagnostico" keepMounted className="min-w-0">
					<div className="pt-2">
						{porConta((account) => (
							<InstagramContaDiagnostico
								tenantId={organization.id}
								accountId={account.id}
								organizationSlug={organization.slug}
							/>
						))}
					</div>
				</TabsContent>

				<TabsContent value="configuracoes" keepMounted className="min-w-0">
					<div className="flex flex-col gap-4 pt-2">
						<section className="flex min-w-0 flex-col gap-3 rounded-lg border p-4">
							<h2 className="font-semibold text-sm">Configuração na Meta</h2>
							<CopyField
								label="URL do webhook (callback)"
								value={status.webhookUrl}
							/>
							<CopyField
								label="Redirect URI do OAuth"
								value={status.redirectUri}
							/>
							<p className="text-[11px] text-muted-foreground">
								Verify token:{" "}
								{status.verifyTokenConfigurado
									? "configurado no servidor (INSTAGRAM_WEBHOOK_VERIFY_TOKEN)"
									: "NÃO configurado — defina INSTAGRAM_WEBHOOK_VERIFY_TOKEN e use o mesmo valor na Meta"}
								. Passo a passo completo em docs/INSTAGRAM.md.
							</p>
							<ol className="list-decimal pl-4 text-muted-foreground text-xs">
								<li>
									Conecte a conta profissional do Instagram na Visão geral.
								</li>
								<li>
									Crie um fluxo em{" "}
									<Link
										to="/dashboard/$organizationSlug/flows"
										params={{ organizationSlug: organization.slug }}
										className="underline underline-offset-2"
									>
										Fluxos
									</Link>{" "}
									e escolha o gatilho “Comentário no Instagram” ou “DM no
									Instagram” com a palavra-chave.
								</li>
								<li>
									Monte com os blocos do Instagram (Enviar DM, Responder
									comentário, Segue o perfil?) e publique o fluxo na conta.
								</li>
							</ol>
						</section>
						<InstagramPaginasPublicas tenantId={organization.id} />
					</div>
				</TabsContent>
			</Tabs>
		</div>
	);
}
