import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button, buttonVariants } from "@whatsapp-flow/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@whatsapp-flow/ui/components/card";
import { Progress } from "@whatsapp-flow/ui/components/progress";
import { Skeleton } from "@whatsapp-flow/ui/components/skeleton";
import { cn } from "@whatsapp-flow/ui/lib/utils";
import {
	Activity,
	ArrowRight,
	Camera,
	Inbox,
	Mail,
	MessageSquare,
	Plus,
	QrCode,
	Send,
	Smartphone,
	Users,
	Workflow,
} from "lucide-react";
import { useActiveOrganization } from "@/components/active-organization";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute("/dashboard/$organizationSlug/")({
	component: DashboardOverview,
});

const numero = new Intl.NumberFormat("pt-BR");

function formatarDataHora(valor: Date | string | null | undefined) {
	if (!valor) return "—";
	const data = new Date(valor);
	return Number.isNaN(data.getTime())
		? "—"
		: data.toLocaleString("pt-BR", {
				day: "2-digit",
				month: "2-digit",
				hour: "2-digit",
				minute: "2-digit",
			});
}

const rotuloStatusExecucao: Record<string, string> = {
	running: "em execução",
	waiting: "aguardando",
	completed: "concluída",
	failed: "falhou",
};

const rotuloOrigem: Record<string, string> = {
	message: "mensagem",
	instagram: "Instagram",
	getfy: "Getfy",
	webhook: "webhook",
	schedule: "agendamento",
	campaign: "campanha",
	manual: "manual",
};

const rotuloEventoGetfy: Record<string, string> = {
	pix_gerado: "Pix gerado",
	pedido_pago: "Pedido pago",
	carrinho_abandonado: "Carrinho abandonado",
};

const rotuloStatusCampanha: Record<string, string> = {
	enviando: "enviando",
	agendada: "agendada",
	pausada: "pausada",
};

function Indicador({
	titulo,
	valor,
	detalhe,
}: {
	titulo: string;
	valor: string;
	detalhe: string;
}) {
	return (
		<Card className="border bg-card shadow-sm">
			<CardHeader className="pb-2">
				<CardDescription>{titulo}</CardDescription>
				<CardTitle className="text-3xl tabular-nums">{valor}</CardTitle>
			</CardHeader>
			<CardContent>
				<p className="text-muted-foreground text-xs">{detalhe}</p>
			</CardContent>
		</Card>
	);
}

function LinhaCanal({
	nome,
	hoje,
	seteDias,
	extra,
}: {
	nome: string;
	hoje: number;
	seteDias: number;
	extra?: string;
}) {
	return (
		<div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b py-2 last:border-b-0">
			<span className="font-medium text-sm">{nome}</span>
			<span className="text-muted-foreground text-sm tabular-nums">
				<strong className="text-foreground">{numero.format(hoje)}</strong> hoje
				· {numero.format(seteDias)} em 7 dias
				{extra ? (
					<span className="block text-xs sm:inline"> · {extra}</span>
				) : null}
			</span>
		</div>
	);
}

function EstadoVazio({ texto }: { texto: string }) {
	return <p className="py-2 text-muted-foreground text-sm">{texto}</p>;
}

function DashboardOverview() {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const painelQuery = useQuery(
		trpc.painel.indicadores.queryOptions({ tenantId: organization.id }),
	);
	const dados = painelQuery.data;

	const atalhos = [
		{
			icon: Plus,
			titulo: "Novo fluxo",
			to: "/dashboard/$organizationSlug/flows/new",
		},
		{
			icon: Send,
			titulo: "Campanhas",
			to: "/dashboard/$organizationSlug/campaigns",
		},
		{
			icon: Users,
			titulo: "Contatos",
			to: "/dashboard/$organizationSlug/contacts",
		},
		{
			icon: Camera,
			titulo: "Instagram",
			to: "/dashboard/$organizationSlug/instagram",
		},
		{
			icon: Inbox,
			titulo: "Caixa de entrada",
			to: "/dashboard/$organizationSlug/inbox",
		},
	] as const;

	return (
		<div className="space-y-6">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div className="min-w-0 space-y-1">
					<h2 className="font-semibold text-2xl tracking-tight">Visão geral</h2>
					<p className="text-muted-foreground text-sm">
						Indicadores reais de {organization.name} — hoje e últimos 7 dias
						(fuso de São Paulo).
					</p>
				</div>
				<Link
					to="/dashboard/$organizationSlug/flows/new"
					params={{ organizationSlug: organization.slug }}
					className={cn(buttonVariants({ size: "sm" }))}
				>
					<Plus className="size-3.5" />
					Novo fluxo
				</Link>
			</div>

			<nav aria-label="Atalhos principais" className="flex flex-wrap gap-2">
				{atalhos.map(({ icon: Icon, titulo, to }) => (
					<Link
						key={to}
						to={to}
						params={{ organizationSlug: organization.slug }}
						className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
					>
						<Icon className="size-3.5 text-primary" />
						{titulo}
					</Link>
				))}
			</nav>

			{painelQuery.isPending ? (
				<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
					{["a", "b", "c", "d"].map((chave) => (
						<Skeleton key={chave} className="h-32 w-full" />
					))}
				</div>
			) : painelQuery.isError || !dados ? (
				<Card className="border bg-card shadow-sm">
					<CardHeader>
						<CardTitle className="text-base">
							Não foi possível carregar os indicadores
						</CardTitle>
						<CardDescription>
							Verifique a conexão com o servidor e tente de novo. Nenhum número
							é exibido sem dado real.
						</CardDescription>
					</CardHeader>
					<CardContent>
						<Button
							size="sm"
							variant="outline"
							onClick={() => painelQuery.refetch()}
						>
							Tentar de novo
						</Button>
					</CardContent>
				</Card>
			) : (
				<>
					<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
						<Indicador
							titulo="Contatos"
							valor={numero.format(dados.contatos.total)}
							detalhe={
								dados.contatos.total === 0
									? "Nenhum contato ainda — importe um CSV ou conecte um canal."
									: `${numero.format(dados.contatos.novosSeteDias)} novos nos últimos 7 dias`
							}
						/>
						<Indicador
							titulo="Fluxos ativos"
							valor={numero.format(dados.fluxos.ativos)}
							detalhe={`${numero.format(dados.fluxos.total)} no total · ${numero.format(dados.fluxos.pausados)} pausados · ${numero.format(dados.fluxos.rascunhos)} rascunhos`}
						/>
						<Indicador
							titulo="Mensagens enviadas hoje"
							valor={numero.format(dados.mensagens.totalHoje)}
							detalhe={`${numero.format(dados.mensagens.totalSeteDias)} nos últimos 7 dias (WhatsApp, Instagram e e-mail)`}
						/>
						<Indicador
							titulo="Execuções de fluxo hoje"
							valor={numero.format(dados.execucoes.hoje)}
							detalhe={`${numero.format(dados.execucoes.seteDias)} em 7 dias · ${numero.format(dados.execucoes.falhasSeteDias)} falhas em 7 dias`}
						/>
					</div>

					<div className="grid gap-4 lg:grid-cols-2">
						<Card className="border bg-card shadow-sm">
							<CardHeader>
								<CardTitle className="flex items-center gap-2 text-base">
									<MessageSquare className="size-4 text-primary" />
									Mensagens por canal
								</CardTitle>
								<CardDescription>
									Enviadas registradas na caixa de entrada e nos envios de
									e-mail. Campanhas de WhatsApp aparecem no cartão de campanhas.
								</CardDescription>
							</CardHeader>
							<CardContent>
								<LinhaCanal
									nome="WhatsApp"
									hoje={dados.mensagens.whatsapp.hoje}
									seteDias={dados.mensagens.whatsapp.seteDias}
									extra={`${numero.format(dados.mensagens.whatsapp.recebidasHoje)} recebidas hoje`}
								/>
								<LinhaCanal
									nome="Instagram (Direct)"
									hoje={dados.mensagens.instagram.hoje}
									seteDias={dados.mensagens.instagram.seteDias}
									extra={`${numero.format(dados.mensagens.instagram.recebidasHoje)} recebidas hoje`}
								/>
								<LinhaCanal
									nome="E-mail"
									hoje={dados.mensagens.email.hoje}
									seteDias={dados.mensagens.email.seteDias}
									extra="fluxos + campanhas de e-mail"
								/>
							</CardContent>
						</Card>

						<Card className="border bg-card shadow-sm">
							<CardHeader>
								<CardTitle className="flex items-center gap-2 text-base">
									<QrCode className="size-4 text-primary" />
									Pix e recuperação (Getfy)
								</CardTitle>
								<CardDescription>
									Eventos recebidos do checkout Getfy nesta organização.
								</CardDescription>
							</CardHeader>
							<CardContent>
								{!dados.pix.temEventos &&
								dados.pix.contatosComTagPendente === 0 ? (
									<EstadoVazio texto="Nenhum evento do Getfy recebido ainda. Configure o webhook na tela de Webhooks para acompanhar Pix gerados e recuperados aqui." />
								) : (
									<>
										<LinhaCanal
											nome="Pix gerados"
											hoje={dados.pix.gerados.hoje}
											seteDias={dados.pix.gerados.seteDias}
										/>
										<LinhaCanal
											nome="Pedidos pagos"
											hoje={dados.pix.pagos.hoje}
											seteDias={dados.pix.pagos.seteDias}
										/>
										<div className="flex flex-wrap gap-2 pt-3">
											<Badge variant="secondary">
												{numero.format(dados.pix.pendentesTrintaDias)} Pix
												pendentes (30 dias)
											</Badge>
											<Badge>
												{numero.format(dados.pix.recuperadosSeteDias)}{" "}
												recuperados em 7 dias
											</Badge>
											<Badge variant="outline">
												{numero.format(dados.pix.contatosComTagPendente)}{" "}
												contatos com tag pagamento-pendente
											</Badge>
										</div>
									</>
								)}
							</CardContent>
						</Card>

						<Card className="border bg-card shadow-sm">
							<CardHeader>
								<CardTitle className="flex items-center gap-2 text-base">
									<Send className="size-4 text-primary" />
									Campanhas ativas
								</CardTitle>
								<CardDescription>
									Enviando, agendadas ou pausadas, com o progresso dos
									destinatários.
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-4">
								{dados.campanhasAtivas.length === 0 ? (
									<EstadoVazio texto="Nenhuma campanha ativa no momento." />
								) : (
									dados.campanhasAtivas.map((campanha) => (
										<div key={campanha.id} className="space-y-1.5">
											<div className="flex flex-wrap items-center justify-between gap-2">
												<span className="min-w-0 truncate font-medium text-sm">
													{campanha.nome}
												</span>
												<Badge variant="secondary">
													{campanha.canal === "email" ? "e-mail" : "WhatsApp"} ·{" "}
													{rotuloStatusCampanha[campanha.status] ??
														campanha.status}
												</Badge>
											</div>
											<Progress value={campanha.progressoPercentual} />
											<p className="text-muted-foreground text-xs tabular-nums">
												{numero.format(campanha.enviados)}{" "}
												{campanha.enviados === 1 ? "enviado" : "enviados"} ·{" "}
												{numero.format(campanha.pendentes)}{" "}
												{campanha.pendentes === 1 ? "pendente" : "pendentes"} ·{" "}
												{numero.format(campanha.erros)}{" "}
												{campanha.erros === 1 ? "erro" : "erros"} ·{" "}
												{numero.format(campanha.totalDestinatarios)}{" "}
												{campanha.totalDestinatarios === 1
													? "destinatário"
													: "destinatários"}
												{campanha.status === "agendada" && campanha.agendadaPara
													? ` · agendada para ${formatarDataHora(campanha.agendadaPara)}`
													: ""}
											</p>
										</div>
									))
								)}
								<Link
									to="/dashboard/$organizationSlug/campaigns"
									params={{ organizationSlug: organization.slug }}
									className="inline-flex items-center gap-1 font-medium text-primary text-sm hover:underline"
								>
									Ver campanhas
									<ArrowRight className="size-3.5" />
								</Link>
							</CardContent>
						</Card>

						<Card className="border bg-card shadow-sm">
							<CardHeader>
								<CardTitle className="flex items-center gap-2 text-base">
									<Activity className="size-4 text-primary" />
									Status dos canais
								</CardTitle>
								<CardDescription>
									Dispositivos WhatsApp, conta do Instagram e e-mail.
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-3 text-sm">
								<div>
									<p className="mb-1 flex items-center gap-1.5 font-medium">
										<Smartphone className="size-3.5 text-primary" />
										WhatsApp
									</p>
									{dados.canais.whatsapp.length === 0 ? (
										<EstadoVazio texto="Nenhum dispositivo conectado." />
									) : (
										<ul className="space-y-1">
											{dados.canais.whatsapp.map((dispositivo) => (
												<li
													key={dispositivo.id}
													className="flex flex-wrap items-center justify-between gap-2"
												>
													<span className="min-w-0 truncate">
														{dispositivo.nome}
														{dispositivo.telefone
															? ` · ${dispositivo.telefone}`
															: ""}
													</span>
													<Badge
														variant={
															dispositivo.status === "connected"
																? "default"
																: "secondary"
														}
													>
														{dispositivo.status === "connected"
															? "conectado"
															: dispositivo.status === "connecting"
																? "conectando"
																: dispositivo.status === "banned"
																	? "banido"
																	: "desconectado"}
													</Badge>
												</li>
											))}
										</ul>
									)}
								</div>
								<div>
									<p className="mb-1 flex items-center gap-1.5 font-medium">
										<Camera className="size-3.5 text-primary" />
										Instagram
									</p>
									{dados.canais.instagram.length === 0 ? (
										<EstadoVazio texto="Nenhuma conta conectada." />
									) : (
										<ul className="space-y-1">
											{dados.canais.instagram.map((conta) => (
												<li
													key={conta.id}
													className="flex flex-wrap items-center justify-between gap-2"
												>
													<span className="min-w-0 truncate">
														@{conta.usuario}
														{conta.tokenExpiraEm
															? ` · token até ${formatarDataHora(conta.tokenExpiraEm)}`
															: ""}
													</span>
													<Badge
														variant={
															conta.status === "conectada"
																? "default"
																: "secondary"
														}
													>
														{conta.status}
													</Badge>
												</li>
											))}
										</ul>
									)}
								</div>
								<div>
									<p className="mb-1 flex items-center gap-1.5 font-medium">
										<Mail className="size-3.5 text-primary" />
										E-mail (SMTP)
									</p>
									<p className="text-muted-foreground">
										{dados.canais.smtp.configurado
											? `Configurado (${dados.canais.smtp.fonte === "banco" ? "nas configurações" : "no servidor"})${dados.canais.smtp.remetente ? ` · remetente ${dados.canais.smtp.remetente}` : ""}.`
											: "Não configurado — blocos de e-mail e recuperação por e-mail não enviam."}{" "}
										{dados.canais.emailCampanhas.configurado
											? "Provedor de campanhas configurado."
											: "Sem provedor separado de campanhas."}
									</p>
								</div>
							</CardContent>
						</Card>
					</div>

					<div className="grid gap-4 lg:grid-cols-2">
						<Card className="border bg-card shadow-sm">
							<CardHeader>
								<CardTitle className="flex items-center gap-2 text-base">
									<Workflow className="size-4 text-primary" />
									Últimas execuções
								</CardTitle>
							</CardHeader>
							<CardContent>
								{dados.recentes.execucoes.length === 0 ? (
									<EstadoVazio texto="Nenhuma execução de fluxo ainda." />
								) : (
									<ul className="divide-y">
										{dados.recentes.execucoes.map((execucao) => (
											<li
												key={execucao.id}
												className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2"
											>
												<span className="min-w-0">
													<span className="block truncate font-medium text-sm">
														{execucao.fluxoNome}
													</span>
													<span className="block text-muted-foreground text-xs">
														{rotuloOrigem[execucao.origem] ?? execucao.origem}
														{execucao.contato ? ` · ${execucao.contato}` : ""}
													</span>
												</span>
												<span className="text-muted-foreground text-xs tabular-nums">
													{rotuloStatusExecucao[execucao.status] ??
														execucao.status}{" "}
													· {formatarDataHora(execucao.iniciadaEm)}
												</span>
											</li>
										))}
									</ul>
								)}
								<Link
									to="/dashboard/$organizationSlug/logs"
									params={{ organizationSlug: organization.slug }}
									className="mt-2 inline-flex items-center gap-1 font-medium text-primary text-sm hover:underline"
								>
									Ver registros
									<ArrowRight className="size-3.5" />
								</Link>
							</CardContent>
						</Card>

						<Card className="border bg-card shadow-sm">
							<CardHeader>
								<CardTitle className="flex items-center gap-2 text-base">
									<QrCode className="size-4 text-primary" />
									Últimos eventos do Getfy
								</CardTitle>
							</CardHeader>
							<CardContent>
								{dados.recentes.eventosGetfy.length === 0 ? (
									<EstadoVazio texto="Nenhum evento do Getfy recebido ainda." />
								) : (
									<ul className="divide-y">
										{dados.recentes.eventosGetfy.map((evento) => (
											<li
												key={evento.id}
												className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2"
											>
												<span className="min-w-0">
													<span className="block truncate font-medium text-sm">
														{rotuloEventoGetfy[evento.evento] ?? evento.evento}
													</span>
													<span className="block text-muted-foreground text-xs">
														{evento.pedidoId
															? `pedido ${evento.pedidoId}`
															: "sem pedido"}{" "}
														· {evento.status.replaceAll("_", " ")}
													</span>
												</span>
												<span className="text-muted-foreground text-xs tabular-nums">
													{formatarDataHora(evento.recebidoEm)}
												</span>
											</li>
										))}
									</ul>
								)}
								<Link
									to="/dashboard/$organizationSlug/webhooks"
									params={{ organizationSlug: organization.slug }}
									className="mt-2 inline-flex items-center gap-1 font-medium text-primary text-sm hover:underline"
								>
									Configurar integração
									<ArrowRight className="size-3.5" />
								</Link>
							</CardContent>
						</Card>
					</div>
				</>
			)}
		</div>
	);
}
