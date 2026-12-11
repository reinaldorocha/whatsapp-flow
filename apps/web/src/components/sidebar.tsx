import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarRail,
	SidebarSeparator,
	useSidebar,
} from "@whatsapp-flow/ui/components/sidebar";
import { ThemeToggle } from "@whatsapp-flow/ui/components/theme-toggle";
import {
	Activity,
	Bot,
	Camera,
	ClipboardList,
	Inbox,
	LayoutDashboard,
	Mail,
	Megaphone,
	MessageSquare,
	Plus,
	Send,
	Settings,
	ShieldCheck,
	Smartphone,
	UserCircle,
	Users,
	UsersRound,
	Webhook,
} from "lucide-react";

import { useActiveOrganization } from "@/components/active-organization";
import { authClient } from "@/lib/auth-client";
import { useTRPC } from "@/utils/trpc";

const navItems = [
	{
		to: "/dashboard/$organizationSlug",
		label: "Visão geral",
		icon: LayoutDashboard,
		exact: true,
	},
	{
		to: "/dashboard/$organizationSlug/devices",
		label: "Dispositivos",
		icon: Smartphone,
		exact: false,
		permission: "devices.read",
	},
	{
		to: "/dashboard/$organizationSlug/flows",
		label: "Fluxos",
		icon: MessageSquare,
		exact: false,
		permission: "flows.read",
	},
	{
		to: "/dashboard/$organizationSlug/instagram",
		label: "Instagram",
		icon: Camera,
		exact: false,
	},
	{
		to: "/dashboard/$organizationSlug/instagram-inbox",
		label: "Direct do Instagram",
		icon: Camera,
		exact: false,
	},
	{
		to: "/dashboard/$organizationSlug/campaigns",
		label: "Campanhas",
		icon: Send,
		exact: false,
	},
	{
		to: "/dashboard/$organizationSlug/inbox",
		label: "Caixa de entrada",
		icon: Inbox,
		exact: false,
		permission: "inbox.read",
	},
	{
		to: "/dashboard/$organizationSlug/contacts",
		label: "Contatos",
		icon: Users,
		exact: false,
	},
	{
		to: "/dashboard/$organizationSlug/groups",
		label: "Grupos",
		icon: UsersRound,
		exact: false,
	},
	{
		to: "/dashboard/$organizationSlug/newsletters",
		label: "Canais",
		icon: Megaphone,
		exact: false,
	},
	{
		to: "/dashboard/$organizationSlug/logs",
		label: "Registros",
		icon: Activity,
		exact: false,
	},
	{
		to: "/dashboard/$organizationSlug/webhooks",
		label: "Webhooks",
		icon: Webhook,
		exact: false,
		permission: "webhooks.read",
	},
	{
		to: "/dashboard/$organizationSlug/users",
		label: "Usuários",
		icon: UserCircle,
		exact: false,
		permission: "users.read",
	},
	{
		to: "/dashboard/$organizationSlug/roles",
		label: "Papéis",
		icon: ShieldCheck,
		exact: false,
		permission: "roles.read",
	},
	{
		to: "/dashboard/$organizationSlug/audit",
		label: "Auditoria",
		icon: ClipboardList,
		exact: false,
		permission: "audit.read",
	},
	{
		to: "/dashboard/$organizationSlug/settings",
		label: "Configurações",
		icon: Settings,
		exact: false,
		permission: "settings.read",
	},
] as const;

function getInitials(name?: string | null, email?: string | null) {
	const value = name || email || "Usuário";
	return value
		.split(" ")
		.slice(0, 2)
		.map((part) => part.charAt(0))
		.join("")
		.toUpperCase();
}

function BrandMark({
	appName,
	logoUrl,
}: {
	appName: string;
	logoUrl?: string | null;
}) {
	if (logoUrl) {
		return (
			<img
				src={logoUrl}
				alt={`Logotipo de ${appName}`}
				className="size-8 shrink-0 rounded-md border bg-muted object-contain shadow-sm"
			/>
		);
	}

	return (
		<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-sm">
			<Bot className="size-4" />
		</span>
	);
}

function Brand() {
	const trpc = useTRPC();
	const { data: publicSettings } = useQuery(
		trpc.settings.public.queryOptions(),
	);
	const branding = publicSettings?.branding;
	const appName = branding?.appName ?? "WhatsApp Flow";
	const appTagline =
		branding?.appTagline && branding.appTagline !== "Automation builder"
			? branding.appTagline
			: "Editor de automações";

	return (
		<SidebarMenu>
			<SidebarMenuItem>
				<SidebarMenuButton
					size="lg"
					render={<Link to="/" />}
					className="h-12 gap-3 px-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
					tooltip={appName}
				>
					<BrandMark appName={appName} logoUrl={branding?.logoUrl} />
					<span className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
						<span className="block truncate font-semibold text-sm">
							{appName}
						</span>
						<span className="block truncate text-sidebar-foreground/60 text-xs">
							{appTagline}
						</span>
					</span>
				</SidebarMenuButton>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}

function SidebarNav() {
	const { isMobile, setOpenMobile } = useSidebar();
	const location = useLocation();
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	// Com o tenantId, o servidor inclui as permissões da organização:
	// o dono vê todos os itens mesmo sem papel no RBAC global.
	const permissionsQuery = useQuery(
		trpc.rbac.me.queryOptions({ tenantId: organization.id }),
	);
	const permissions = permissionsQuery.data
		? new Set(permissionsQuery.data.permissions)
		: null;

	return (
		<SidebarMenu>
			{navItems.map((item) => {
				const { to, label, icon: Icon, exact } = item;
				const permission = "permission" in item ? item.permission : undefined;
				if (permission && permissions && !permissions.has(permission))
					return null;
				const path = to.replace("$organizationSlug", organization.slug);
				const active = exact
					? location.pathname === path
					: location.pathname === path ||
						location.pathname.startsWith(`${path}/`);

				return (
					<SidebarMenuItem key={to}>
						<SidebarMenuButton
							render={
								<Link
									to={to}
									params={{ organizationSlug: organization.slug }}
									onClick={() => {
										if (isMobile) setOpenMobile(false);
									}}
								/>
							}
							isActive={active}
							tooltip={label}
						>
							<Icon />
							<span>{label}</span>
						</SidebarMenuButton>
					</SidebarMenuItem>
				);
			})}
		</SidebarMenu>
	);
}

function SidebarAccountFooter() {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const { data: session } = authClient.useSession();
	const { data: publicSettings } = useQuery(
		trpc.settings.public.queryOptions(),
	);
	const supportEmail = publicSettings?.branding.supportEmail;
	const userName = session?.user.name || "Conta";
	const userEmail = session?.user.email;
	const initials = getInitials(session?.user.name, session?.user.email);

	return (
		<div className="space-y-2 rounded-lg border bg-card p-3 text-card-foreground group-data-[collapsible=icon]:hidden">
			<div className="flex items-center gap-2">
				<span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary font-medium text-[10px] text-primary-foreground">
					{initials}
				</span>
				<div className="min-w-0 flex-1">
					<p className="truncate font-medium text-xs">{userName}</p>
					{userEmail && (
						<p className="truncate text-[10px] text-muted-foreground">
							{userEmail}
						</p>
					)}
				</div>
			</div>

			<div className="grid gap-1 text-xs">
				<Link
					to="/dashboard/$organizationSlug/account"
					params={{ organizationSlug: organization.slug }}
					className="flex items-center gap-2 rounded-md px-2 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
				>
					<UserCircle className="size-3.5" />
					Detalhes da conta
				</Link>
				{supportEmail && (
					<a
						href={`mailto:${supportEmail}`}
						className="flex items-center gap-2 rounded-md px-2 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
					>
						<Mail className="size-3.5" />
						Falar com o suporte
					</a>
				)}
			</div>
		</div>
	);
}

export function DashboardSidebar({ className }: { className?: string }) {
	const organization = useActiveOrganization();
	const { isMobile, setOpenMobile } = useSidebar();
	const fecharMenuMobile = () => {
		if (isMobile) setOpenMobile(false);
	};

	return (
		<Sidebar collapsible="icon" variant="inset" className={className}>
			<SidebarHeader>
				<Brand />
			</SidebarHeader>
			<SidebarContent>
				<SidebarGroup>
					<SidebarGroupContent>
						<SidebarMenu>
							<SidebarMenuItem>
								<SidebarMenuButton
									render={
										<Link
											to="/dashboard/$organizationSlug/flows/new"
											params={{ organizationSlug: organization.slug }}
											onClick={fecharMenuMobile}
										/>
									}
									variant="outline"
									tooltip="Novo fluxo"
								>
									<Plus />
									<span>Novo fluxo</span>
								</SidebarMenuButton>
							</SidebarMenuItem>
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>

				<SidebarGroup>
					<SidebarGroupLabel>Espaço de trabalho</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarNav />
					</SidebarGroupContent>
				</SidebarGroup>
			</SidebarContent>
			<SidebarFooter>
				<SidebarSeparator />
				<ThemeToggle
					className="w-full text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center"
					labelClassName="group-data-[collapsible=icon]:hidden"
				/>
				<SidebarAccountFooter />
			</SidebarFooter>
			<SidebarRail />
		</Sidebar>
	);
}

export default DashboardSidebar;
