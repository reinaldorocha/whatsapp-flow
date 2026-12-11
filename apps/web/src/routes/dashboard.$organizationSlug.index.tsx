import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { buttonVariants } from "@whatsapp-flow/ui/components/button";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@whatsapp-flow/ui/components/card";
import { cn } from "@whatsapp-flow/ui/lib/utils";
import {
	Activity,
	ArrowRight,
	Bot,
	MessageSquare,
	Plus,
	Smartphone,
} from "lucide-react";
import { useActiveOrganization } from "@/components/active-organization";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute("/dashboard/$organizationSlug/")({
	component: DashboardOverview,
});

const sections = [
	{
		icon: Smartphone,
		title: "Dispositivos",
		description:
			"Cadastre sessões do WhatsApp e acompanhe o status da conexão.",
		to: "/dashboard/$organizationSlug/devices",
	},
	{
		icon: MessageSquare,
		title: "Fluxos",
		description: "Monte gatilhos, mensagens, lógica e ações.",
		to: "/dashboard/$organizationSlug/flows",
	},
	{
		icon: Activity,
		title: "Registros",
		description: "Revise as execuções e o comportamento das entregas.",
		to: "/dashboard/$organizationSlug/logs",
	},
] as const;

function DashboardOverview() {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const { data } = useSuspenseQuery(trpc.healthCheck.queryOptions());

	return (
		<div className="space-y-6">
			<div className="space-y-1">
				<h2 className="font-semibold text-2xl tracking-tight">Visão geral</h2>
				<p className="text-muted-foreground text-sm">
					Gerencie seu espaço de trabalho de automações do WhatsApp.
				</p>
			</div>

			<div className="grid gap-4 md:grid-cols-3">
				{sections.map(({ icon: Icon, title, description, to }) => (
					<Link
						key={title}
						to={to}
						params={{ organizationSlug: organization.slug }}
						className="group"
					>
						<Card className="h-full border bg-card shadow-sm transition-colors group-hover:bg-muted/40">
							<CardHeader>
								<div className="mb-2 flex size-9 items-center justify-center border bg-muted">
									<Icon className="size-4 text-primary" />
								</div>
								<CardTitle>{title}</CardTitle>
								<CardDescription>{description}</CardDescription>
							</CardHeader>
						</Card>
					</Link>
				))}
			</div>

			<div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
				<Card className="border bg-card shadow-sm">
					<CardHeader>
						<CardTitle className="flex items-center gap-2 text-base">
							<Bot className="size-4 text-primary" />
							Crie automações do WhatsApp visualmente
						</CardTitle>
						<CardDescription>
							Conecte um dispositivo, desenhe o fluxo com blocos e publique para
							tratar as mensagens recebidas.
						</CardDescription>
						<CardAction>
							<Badge variant="secondary" className="text-xs">
								Pronto
							</Badge>
						</CardAction>
					</CardHeader>
					<CardContent className="flex flex-wrap gap-2">
						<Link
							to="/dashboard/$organizationSlug/flows/new"
							params={{ organizationSlug: organization.slug }}
							className={cn(buttonVariants({ size: "sm" }))}
						>
							<Plus className="size-3.5" />
							Criar fluxo
						</Link>
						<Link
							to="/dashboard/$organizationSlug/devices"
							params={{ organizationSlug: organization.slug }}
							className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
						>
							<Smartphone className="size-3.5" />
							Conectar dispositivo
						</Link>
					</CardContent>
				</Card>

				<Card className="border bg-card shadow-sm">
					<CardHeader>
						<CardTitle className="flex items-center gap-2 text-base">
							<Activity className="size-4 text-primary" />
							Status do servidor
						</CardTitle>
						<CardDescription>Resposta atual de saúde da API.</CardDescription>
					</CardHeader>
					<CardContent className="space-y-3">
						<div className="border bg-muted/30 px-3 py-2">
							<p className="font-medium text-sm">{data}</p>
						</div>
						<Link
							to="/dashboard/$organizationSlug/logs"
							params={{ organizationSlug: organization.slug }}
							className="inline-flex items-center gap-1 text-muted-foreground text-sm hover:text-foreground"
						>
							Ver registros de execução
							<ArrowRight className="size-3.5" />
						</Link>
					</CardContent>
				</Card>
			</div>
		</div>
	);
}
