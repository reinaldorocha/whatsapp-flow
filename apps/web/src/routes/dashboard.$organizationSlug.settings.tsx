import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { env } from "@whatsapp-flow/env/web";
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
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@whatsapp-flow/ui/components/card";
import { ColorPicker } from "@whatsapp-flow/ui/components/color-picker";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@whatsapp-flow/ui/components/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@whatsapp-flow/ui/components/dropdown-menu";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Label } from "@whatsapp-flow/ui/components/label";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetFooter,
	SheetHeader,
	SheetTitle,
} from "@whatsapp-flow/ui/components/sheet";
import { Switch } from "@whatsapp-flow/ui/components/switch";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@whatsapp-flow/ui/components/table";
import {
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "@whatsapp-flow/ui/components/tabs";
import {
	Bot,
	Edit3,
	KeyRound,
	Mail,
	MoreHorizontal,
	Plus,
	Save,
	ShieldAlert,
	Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { MediaUpload } from "@/components/media-upload";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute("/dashboard/$organizationSlug/settings")({
	component: SettingsPage,
});

type ProviderType = "social" | "oidc";
type ProviderTab = "oauth" | "oidc";
const oauthProviderIds = [
	"google",
	"github",
	"discord",
	"facebook",
	"microsoft",
	"gitlab",
	"slack",
	"linkedin",
	"notion",
] as const;
type OAuthProviderId = (typeof oauthProviderIds)[number];

const THE_SVG_CDN =
	"https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons";
const theSvgDefaults: Record<
	OAuthProviderId,
	{ slug: string; variant: string }
> = {
	google: { slug: "google", variant: "color.svg" },
	github: { slug: "github", variant: "dark.svg" },
	discord: { slug: "discord", variant: "default.svg" },
	facebook: { slug: "facebook", variant: "default.svg" },
	microsoft: { slug: "microsoft", variant: "color.svg" },
	gitlab: { slug: "gitlab", variant: "default.svg" },
	slack: { slug: "slack", variant: "default.svg" },
	linkedin: { slug: "linkedin", variant: "default.svg" },
	notion: { slug: "notion", variant: "default.svg" },
};

function defaultProviderIconUrl(providerId: string) {
	if (!isOAuthProviderId(providerId)) return null;
	const icon = theSvgDefaults[providerId];
	return `${THE_SVG_CDN}/${icon.slug}/${icon.variant}`;
}

type BrandingForm = {
	appName: string;
	appTagline: string;
	logoUrl: string;
	faviconUrl: string;
	primaryColor: string;
	supportEmail: string;
};

type SmtpForm = {
	host: string;
	port: number;
	secure: boolean;
	user: string;
	password: string;
	clearPassword: boolean;
	fromAddress: string;
	testTo: string;
};

type ProviderForm = {
	type: ProviderType;
	providerId: string;
	displayName: string;
	iconUrl: string;
	enabled: boolean;
	clientId: string;
	clientSecret: string;
	discoveryUrl: string;
	issuerUrl: string;
	authorizationEndpoint: string;
	tokenEndpoint: string;
	userinfoEndpoint: string;
	jwksEndpoint: string;
	scopes: string;
	allowSignUp: boolean;
	overrideUserInfoOnSignIn: boolean;
	sortOrder: number;
};

const emptyBrandingForm: BrandingForm = {
	appName: "WhatsApp Flow",
	appTagline: "Editor de automações",
	logoUrl: "",
	faviconUrl: "",
	primaryColor: "",
	supportEmail: "",
};

const emptySmtpForm: SmtpForm = {
	host: "",
	port: 587,
	secure: false,
	user: "",
	password: "",
	clearPassword: false,
	fromAddress: "",
	testTo: "",
};

const defaultProviderForms: Record<OAuthProviderId, ProviderForm> = {
	google: oauthProviderForm("google", "Google", "openid, email, profile", 0),
	github: oauthProviderForm("github", "GitHub", "user:email", 1),
	discord: oauthProviderForm("discord", "Discord", "identify, email", 2),
	facebook: oauthProviderForm(
		"facebook",
		"Facebook",
		"email, public_profile",
		3,
	),
	microsoft: oauthProviderForm(
		"microsoft",
		"Microsoft",
		"openid, email, profile",
		4,
	),
	gitlab: oauthProviderForm("gitlab", "GitLab", "read_user", 5),
	slack: oauthProviderForm("slack", "Slack", "openid, email, profile", 6),
	linkedin: oauthProviderForm(
		"linkedin",
		"LinkedIn",
		"openid, profile, email",
		7,
	),
	notion: oauthProviderForm("notion", "Notion", "", 8),
};

function oauthProviderForm(
	providerId: OAuthProviderId,
	displayName: string,
	scopes: string,
	sortOrder: number,
): ProviderForm {
	return {
		type: "social",
		providerId,
		displayName,
		iconUrl: "",
		enabled: false,
		clientId: "",
		clientSecret: "",
		discoveryUrl: "",
		issuerUrl: "",
		authorizationEndpoint: "",
		tokenEndpoint: "",
		userinfoEndpoint: "",
		jwksEndpoint: "",
		scopes,
		allowSignUp: true,
		overrideUserInfoOnSignIn: false,
		sortOrder,
	};
}

function oidcProviderForm(
	providerId: string,
	displayName: string,
	sortOrder: number,
): ProviderForm {
	return {
		type: "oidc",
		providerId,
		displayName,
		iconUrl: "",
		enabled: false,
		clientId: "",
		clientSecret: "",
		discoveryUrl: "",
		issuerUrl: "",
		authorizationEndpoint: "",
		tokenEndpoint: "",
		userinfoEndpoint: "",
		jwksEndpoint: "",
		scopes: "openid, email, profile",
		allowSignUp: true,
		overrideUserInfoOnSignIn: false,
		sortOrder,
	};
}

function isOAuthProviderId(providerId: string): providerId is OAuthProviderId {
	return oauthProviderIds.includes(providerId as OAuthProviderId);
}

function providerToForm(
	provider: {
		providerId: string;
		type: "social" | "oidc" | "sso";
		displayName: string;
		iconUrl: string | null;
		customIconUrl: string | null;
		enabled: boolean;
		clientId: string;
		discoveryUrl: string | null;
		issuerUrl: string | null;
		authorizationEndpoint: string | null;
		tokenEndpoint: string | null;
		userinfoEndpoint: string | null;
		jwksEndpoint: string | null;
		scopes: string[];
		allowSignUp: boolean;
		overrideUserInfoOnSignIn: boolean;
		sortOrder: number;
	} | null,
	providerId: string,
): ProviderForm {
	if (!provider) {
		return isOAuthProviderId(providerId)
			? defaultProviderForms[providerId]
			: oidcProviderForm(providerId, "Conexão OIDC", 10);
	}

	const fallback = isOAuthProviderId(provider.providerId)
		? defaultProviderForms[provider.providerId]
		: oidcProviderForm(
				provider.providerId,
				provider.displayName,
				provider.sortOrder,
			);

	return {
		...fallback,
		type: provider.type === "oidc" ? "oidc" : "social",
		providerId: provider.providerId,
		displayName: provider.displayName,
		iconUrl: provider.customIconUrl ?? "",
		enabled: provider.enabled,
		clientId: provider.clientId,
		clientSecret: "",
		discoveryUrl: provider.discoveryUrl ?? "",
		issuerUrl: provider.issuerUrl ?? "",
		authorizationEndpoint: provider.authorizationEndpoint ?? "",
		tokenEndpoint: provider.tokenEndpoint ?? "",
		userinfoEndpoint: provider.userinfoEndpoint ?? "",
		jwksEndpoint: provider.jwksEndpoint ?? "",
		scopes: provider.scopes.join(", "),
		allowSignUp: provider.allowSignUp,
		overrideUserInfoOnSignIn: provider.overrideUserInfoOnSignIn,
		sortOrder: provider.sortOrder,
	};
}

function splitScopes(value: string) {
	return value
		.split(",")
		.map((scope) => scope.trim())
		.filter(Boolean);
}

function providerCallbackUrl(form: ProviderForm) {
	if (!form.providerId) return "Crie uma conexão OIDC primeiro";
	return form.type === "oidc"
		? `/api/auth/oauth2/callback/${form.providerId}`
		: `/api/auth/callback/${form.providerId}`;
}

function providerTypeLabel(type: string) {
	return type === "oidc" ? "OIDC" : "OAuth";
}

function providerStatusLabel(
	provider: { enabled: boolean } | undefined,
	configured: boolean,
) {
	if (!configured) return "Não configurado";
	return provider?.enabled ? "Ativado" : "Desativado";
}

function providerStatusVariant(
	provider: { enabled: boolean } | undefined,
	configured: boolean,
) {
	if (!configured) return "outline" as const;
	return provider?.enabled ? "default" : "secondary";
}

function smtpSourceLabel(source?: string) {
	if (source === "database") return "Banco de dados";
	if (source === "environment") return "Reserva do ambiente";
	return "Não configurado";
}

function smtpSourceVariant(source?: string) {
	if (source === "database") return "default" as const;
	if (source === "environment") return "secondary" as const;
	return "outline" as const;
}

function ProviderIcon({ iconUrl }: { iconUrl?: string | null }) {
	if (iconUrl) {
		return (
			<img
				src={iconUrl}
				alt=""
				aria-hidden="true"
				className="size-8 rounded-md border bg-background object-contain p-1"
			/>
		);
	}

	return (
		<span className="flex size-8 items-center justify-center rounded-md border bg-muted text-muted-foreground">
			<KeyRound className="size-4" />
		</span>
	);
}

type EnterpriseAuditCheck = {
	id: string;
	category: "security" | "reliability" | "operations" | "data" | "auth";
	title: string;
	status: "pass" | "warn" | "fail" | "manual";
	evidence: string;
	recommendation: string;
};

const auditCategories: EnterpriseAuditCheck["category"][] = [
	"security",
	"auth",
	"data",
	"reliability",
	"operations",
];

function auditStatusVariant(status: EnterpriseAuditCheck["status"]) {
	if (status === "pass") return "default" as const;
	if (status === "fail") return "destructive" as const;
	if (status === "manual") return "outline" as const;
	return "secondary" as const;
}

function auditStatusLabel(status: EnterpriseAuditCheck["status"]) {
	return { pass: "Aprovado", warn: "Alerta", fail: "Falhou", manual: "Manual" }[
		status
	];
}

function auditCategoryLabel(category: EnterpriseAuditCheck["category"]) {
	return {
		security: "Segurança",
		reliability: "Confiabilidade",
		operations: "Operações",
		data: "Dados",
		auth: "Autenticação",
	}[category];
}

const auditCheckText: Record<
	string,
	{ title: string; recommendation: string }
> = {
	"runtime-production-mode": {
		title: "O ambiente de execução está explícito",
		recommendation:
			"Rode as implantações de produção com NODE_ENV=production e valide as variáveis de ambiente durante o lançamento.",
	},
	"settings-encryption-key": {
		title: "A chave de criptografia de segredos está configurada",
		recommendation:
			"Configure uma SETTINGS_ENCRYPTION_KEY forte antes de guardar segredos criptografados de OAuth, OIDC, Meta ou Baileys.",
	},
	"admin-bootstrap": {
		title: "O administrador inicial está configurado",
		recommendation:
			"Mantenha pelo menos um caminho de administrador inicial auditado e migre o acesso de longo prazo para papéis de administrador persistidos.",
	},
	"storage-driver": {
		title: "A escolha de armazenamento de mídia está explícita",
		recommendation:
			"Defina STORAGE_DRIVER explicitamente em produção. Use armazenamento compatível com S3 para mídia durável com várias réplicas, ou escolha o local de propósito em implantações de nó único.",
	},
	"storage-durability": {
		title: "O armazenamento de mídia é durável em produção",
		recommendation:
			"Use armazenamento de objetos durável compatível com S3 para a mídia de produção ao rodar várias réplicas ou computação efêmera.",
	},
	"baileys-session-encryption": {
		title: "O estado da sessão Baileys usa armazenamento criptografado",
		recommendation:
			"Reconecte os dispositivos Baileys ou deixe os ativos salvarem as credenciais para o estado de autenticação migrar para o armazenamento criptografado de segredos, e depois verifique se não restam linhas de sessão em texto puro.",
	},
	"meta-secret-storage": {
		title: "Os segredos do provedor Meta usam armazenamento criptografado",
		recommendation:
			"Continue mantendo os valores dos tokens só no servidor e mostre na interface apenas metadados não secretos.",
	},
	"meta-graph-timeouts": {
		title:
			"As chamadas à Graph da Meta têm política de tempo limite e repetição",
		recommendation:
			"Acompanhe as falhas repetíveis da Meta e ajuste os tempos limite só se a telemetria de produção mostrar necessidade.",
	},
	"smtp-delivery": {
		title: "A entrega de e-mails de convite via SMTP está configurada",
		recommendation:
			"Configure o SMTP nas Configurações ou pelas variáveis de ambiente SMTP_* para os convites serem enviados automaticamente.",
	},
	"in-process-dispatchers": {
		title: "Os despachantes rodam no mesmo processo",
		recommendation:
			"Mova a execução de fluxos, os envios e a entrega de webhooks para um modelo durável de fila/worker quando a escala horizontal for necessária.",
	},
	"audit-log": {
		title:
			"Ações sensíveis de administrador têm registros de auditoria imutáveis",
		recommendation:
			"Adicione SIEM/exportação e evidência de adulteração se implantações corporativas reguladas exigirem retenção externa.",
	},
	"user-suspension": {
		title: "Usuários suspensos são bloqueados no servidor",
		recommendation:
			"Adicione permissões com escopo ou papéis de organização/equipe se clientes corporativos precisarem de separação de funções além de administrador/membro.",
	},
	"rbac-depth": {
		title: "O controle de acesso por papéis é grosseiro",
		recommendation:
			"Adicione permissões com escopo ou papéis de organização/equipe se clientes corporativos precisarem de separação de funções.",
	},
	"automated-tests": {
		title: "Os caminhos corporativos precisam de testes automatizados",
		recommendation:
			"Adicione testes de integração e de contrato para webhooks da Meta, autenticação de administrador, mudanças de papel, registros de auditoria e despachantes.",
	},
	"migration-release-checks": {
		title:
			"As verificações de migração e implantação precisam de imposição no CI",
		recommendation:
			"Rode a verificação de migrações, a checagem de tipos, o build e a validação do ambiente no CI antes de implantar.",
	},
};

function translateAuditEvidence(evidence: string) {
	return evidence
		.replace(/^NODE_ENV is (.+)\.$/, "NODE_ENV é $1.")
		.replace(
			"SETTINGS_ENCRYPTION_KEY is present.",
			"SETTINGS_ENCRYPTION_KEY está presente.",
		)
		.replace(
			"SETTINGS_ENCRYPTION_KEY is missing.",
			"SETTINGS_ENCRYPTION_KEY está faltando.",
		)
		.replace(
			/^(\d+) ADMIN_EMAILS entr(?:y|ies) configured\.$/,
			"$1 registro(s) em ADMIN_EMAILS configurado(s).",
		)
		.replace(
			"ADMIN_EMAILS is empty; admin access depends only on persisted user roles.",
			"ADMIN_EMAILS está vazio; o acesso de administrador depende só dos papéis persistidos dos usuários.",
		)
		.replace(
			/^STORAGE_DRIVER is explicitly set to (.+)\.$/,
			"STORAGE_DRIVER está definido explicitamente como $1.",
		)
		.replace(
			"STORAGE_DRIVER is not set; development/test may use fallback local storage.",
			"STORAGE_DRIVER não está definido; desenvolvimento/teste pode usar o armazenamento local de reserva.",
		)
		.replace(
			/^Configured storage driver is (.+)\.$/,
			"O driver de armazenamento configurado é $1.",
		)
		.replace(
			"No legacy Baileys device.sessionData rows were found.",
			"Nenhuma linha antiga de device.sessionData do Baileys foi encontrada.",
		)
		.replace(
			/^(\d+) Baileys device\.sessionData rows? still need lazy encrypted migration\.$/,
			"$1 linha(s) de device.sessionData do Baileys ainda precisam da migração criptografada preguiçosa.",
		)
		.replace(
			"Meta access tokens and app secrets are stored through the provider-secret encryption path.",
			"Os tokens de acesso e segredos do app da Meta são guardados pelo caminho de criptografia de segredos do provedor.",
		)
		.replace(
			"Meta Graph requests use bounded AbortSignal timeouts and retry only transient network/status failures.",
			"As requisições à Graph da Meta usam tempos limite limitados via AbortSignal e repetem só falhas transitórias de rede/status.",
		)
		.replace(
			"SMTP delivery is configured through database settings.",
			"A entrega via SMTP está configurada pelas configurações do banco de dados.",
		)
		.replace(
			"SMTP delivery is configured through environment fallback.",
			"A entrega via SMTP está configurada pela reserva do ambiente.",
		)
		.replace(
			"SMTP delivery is not configured; invite links must be copied manually.",
			"A entrega via SMTP não está configurada; os links de convite precisam ser copiados manualmente.",
		)
		.replace(
			"Flow and webhook dispatchers run in-process, which can double-run under multiple replicas and lose work on restarts.",
			"Os despachantes de fluxo e webhook rodam no mesmo processo, o que pode duplicar a execução com várias réplicas e perder trabalho em reinícios.",
		)
		.replace(
			"An append-only audit_log table and admin audit router capture user, auth-provider, settings, and device actions.",
			"Uma tabela audit_log somente de acréscimo e um roteador de auditoria de administrador capturam ações de usuários, provedores de autenticação, configurações e dispositivos.",
		)
		.replace(
			"User status is enforced in tRPC protected procedures and authenticated Hono endpoints, with session revocation on suspension.",
			"O status do usuário é imposto nos procedimentos protegidos do tRPC e nos endpoints autenticados do Hono, com revogação de sessão na suspensão.",
		)
		.replace(
			"Authorization currently uses global admin/member roles.",
			"A autorização usa atualmente papéis globais de administrador/membro.",
		)
		.replace(
			"No package-level automated test suite was found during repository audit.",
			"Nenhuma suíte de testes automatizados em nível de pacote foi encontrada na auditoria do repositório.",
		)
		.replace(
			"Drizzle migrations exist, but production release should explicitly verify pending migrations and env readiness.",
			"As migrações do Drizzle existem, mas o lançamento em produção deve verificar explicitamente as migrações pendentes e a prontidão do ambiente.",
		);
}

function EnterpriseAuditPanel({
	audit,
}: {
	audit?: {
		generatedAt: Date | string;
		summary: Record<EnterpriseAuditCheck["status"], number>;
		checks: EnterpriseAuditCheck[];
	};
}) {
	if (!audit) {
		return (
			<div className="rounded-lg border bg-muted/30 p-4 text-muted-foreground text-sm">
				Carregando verificações de prontidão corporativa...
			</div>
		);
	}

	return (
		<div className="space-y-4">
			<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
				{(["pass", "warn", "fail", "manual"] as const).map((status) => (
					<div key={status} className="rounded-lg border bg-muted/30 p-3">
						<p className="text-muted-foreground text-xs uppercase tracking-wide">
							{auditStatusLabel(status)}
						</p>
						<p className="font-semibold text-2xl">{audit.summary[status]}</p>
					</div>
				))}
			</div>

			<div className="rounded-lg border">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>Verificação</TableHead>
							<TableHead>Status</TableHead>
							<TableHead>Evidência</TableHead>
							<TableHead>Recomendação</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{auditCategories.map((category) => {
							const checks = audit.checks.filter(
								(check) => check.category === category,
							);
							if (checks.length === 0) return null;
							return checks.map((check, index) => (
								<TableRow key={check.id}>
									<TableCell className="align-top">
										<div className="space-y-1">
											{index === 0 && (
												<Badge variant="outline">
													{auditCategoryLabel(category)}
												</Badge>
											)}
											<p className="font-medium">
												{auditCheckText[check.id]?.title ?? check.title}
											</p>
										</div>
									</TableCell>
									<TableCell className="align-top">
										<Badge variant={auditStatusVariant(check.status)}>
											{auditStatusLabel(check.status)}
										</Badge>
									</TableCell>
									<TableCell className="max-w-md align-top text-muted-foreground text-sm">
										{translateAuditEvidence(check.evidence)}
									</TableCell>
									<TableCell className="max-w-md align-top text-sm">
										{auditCheckText[check.id]?.recommendation ??
											check.recommendation}
									</TableCell>
								</TableRow>
							));
						})}
					</TableBody>
				</Table>
			</div>

			<p className="text-muted-foreground text-xs">
				Gerado em {new Date(audit.generatedAt).toLocaleString("pt-BR")}. Este é
				um retrato da prontidão em tempo de execução, não um relatório de
				conformidade imutável.
			</p>
		</div>
	);
}

function isValidOptionalEmail(value: string) {
	const trimmed = value.trim();
	if (!trimmed) return true;
	return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function normalizeBrandingAssetUrl(value: string) {
	const trimmed = value.trim();
	if (!trimmed) return "";

	try {
		const parsed = new URL(trimmed);
		const serverOrigin = new URL(env.VITE_SERVER_URL).origin;
		const browserOrigin = window.location.origin;

		if (parsed.origin === serverOrigin || parsed.origin === browserOrigin) {
			return `${parsed.pathname}${parsed.search}${parsed.hash}`;
		}
	} catch {
		return trimmed;
	}

	return trimmed;
}

function SettingsPage() {
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const [brandingForm, setBrandingForm] =
		useState<BrandingForm>(emptyBrandingForm);
	const [smtpForm, setSmtpForm] = useState<SmtpForm>(emptySmtpForm);
	const [providerTab, setProviderTab] = useState<ProviderTab>("oauth");
	const [providerSheetOpen, setProviderSheetOpen] = useState(false);
	const [providerForm, setProviderForm] = useState<ProviderForm | null>(null);
	const [createOidcDialogOpen, setCreateOidcDialogOpen] = useState(false);
	const [newOidcDisplayName, setNewOidcDisplayName] = useState("");
	const [deleteProviderId, setDeleteProviderId] = useState<string | null>(null);

	const brandingQuery = useQuery(trpc.settings.getBranding.queryOptions());
	const signupSettingsQuery = useQuery(
		trpc.settings.getSignupSettings.queryOptions(),
	);
	const smtpQuery = useQuery(trpc.settings.getSmtpSettings.queryOptions());
	const providersQuery = useQuery(
		trpc.settings.listAuthProviders.queryOptions(),
	);
	const auditQuery = useQuery(trpc.settings.getEnterpriseAudit.queryOptions());

	const providerById = useMemo(
		() =>
			new Map(
				(providersQuery.data ?? []).map((provider) => [
					provider.providerId,
					provider,
				]),
			),
		[providersQuery.data],
	);
	const oauthRows = useMemo(
		() =>
			oauthProviderIds.map((providerId) => {
				const provider = providerById.get(providerId);
				return {
					providerId,
					provider,
					form: providerToForm(provider ?? null, providerId),
					configured: Boolean(provider),
				};
			}),
		[providerById],
	);
	const oidcProviders = useMemo(
		() =>
			(providersQuery.data ?? []).filter(
				(provider) => provider.type === "oidc",
			),
		[providersQuery.data],
	);
	const providerPendingDelete = deleteProviderId
		? providerById.get(deleteProviderId)
		: null;
	const supportEmailInvalid = !isValidOptionalEmail(brandingForm.supportEmail);
	const smtpFromInvalid = !isValidOptionalEmail(smtpForm.fromAddress);
	const smtpTestInvalid = !isValidOptionalEmail(smtpForm.testTo);

	const openProviderSheet = (form: ProviderForm) => {
		setProviderForm(form);
		setProviderSheetOpen(true);
	};

	const closeProviderSheet = () => {
		setProviderSheetOpen(false);
		setProviderForm(null);
	};

	const updateProviderForm = (updates: Partial<ProviderForm>) => {
		setProviderForm((current) =>
			current ? { ...current, ...updates } : current,
		);
	};

	const invalidatePublicSettings = () => {
		queryClient.invalidateQueries({
			queryKey: trpc.settings.public.queryKey(),
		});
	};

	useEffect(() => {
		if (!brandingQuery.data) return;
		setBrandingForm({
			appName: brandingQuery.data.appName,
			appTagline: brandingQuery.data.appTagline,
			logoUrl: brandingQuery.data.logoUrl ?? "",
			faviconUrl: brandingQuery.data.faviconUrl ?? "",
			primaryColor: brandingQuery.data.primaryColor ?? "",
			supportEmail: brandingQuery.data.supportEmail ?? "",
		});
	}, [brandingQuery.data]);

	useEffect(() => {
		if (!smtpQuery.data) return;
		setSmtpForm((current) => ({
			...current,
			host: smtpQuery.data.host ?? "",
			port: smtpQuery.data.port ?? 587,
			secure: smtpQuery.data.secure,
			user: smtpQuery.data.user ?? "",
			password: "",
			clearPassword: false,
			fromAddress: smtpQuery.data.fromAddress ?? "",
		}));
	}, [smtpQuery.data]);

	const saveBranding = useMutation(
		trpc.settings.updateBranding.mutationOptions({
			onSuccess: () => {
				toast.success("Configurações de marca salvas");
				brandingQuery.refetch();
				invalidatePublicSettings();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const updateSignupSettings = useMutation(
		trpc.settings.updateSignupSettings.mutationOptions({
			onSuccess: () => {
				toast.success("Configurações de cadastro de contas salvas");
				signupSettingsQuery.refetch();
				auditQuery.refetch();
				invalidatePublicSettings();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const saveSmtp = useMutation(
		trpc.settings.updateSmtpSettings.mutationOptions({
			onSuccess: () => {
				toast.success("Configurações de SMTP salvas");
				setSmtpForm((current) => ({
					...current,
					password: "",
					clearPassword: false,
				}));
				smtpQuery.refetch();
				auditQuery.refetch();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const testSmtp = useMutation(
		trpc.settings.sendSmtpTestEmail.mutationOptions({
			onSuccess: (result) => {
				if (result.sent) {
					toast.success(
						`E-mail de teste SMTP enviado via ${smtpSourceLabel(result.source).toLowerCase()}`,
					);
				} else {
					toast.error(result.error);
				}
				auditQuery.refetch();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const createOidcProvider = useMutation(
		trpc.settings.createOidcProvider.mutationOptions({
			onSuccess: (provider) => {
				toast.success("Conexão OIDC criada");
				setNewOidcDisplayName("");
				setCreateOidcDialogOpen(false);
				openProviderSheet(providerToForm(provider, provider.providerId));
				providersQuery.refetch();
				invalidatePublicSettings();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const saveProvider = useMutation(
		trpc.settings.upsertAuthProvider.mutationOptions({
			onSuccess: (provider) => {
				toast.success(
					provider.requiresRestart
						? "Conexão OIDC salva. Reinicie o servidor antes de o login usar a alteração."
						: "Provedor de autenticação salvo",
				);
				closeProviderSheet();
				providersQuery.refetch();
				invalidatePublicSettings();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const toggleProvider = useMutation(
		trpc.settings.toggleAuthProvider.mutationOptions({
			onSuccess: (provider) => {
				toast.success(
					provider.requiresRestart
						? "Status da conexão OIDC atualizado. Reinicie o servidor antes de o login usar a alteração."
						: "Status do provedor atualizado",
				);
				providersQuery.refetch();
				invalidatePublicSettings();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const deleteProvider = useMutation(
		trpc.settings.deleteAuthProvider.mutationOptions({
			onSuccess: (result, variables) => {
				const wasOidc =
					result.provider?.type === "oidc" ||
					providerById.get(variables.providerId)?.type === "oidc";
				toast.success(
					wasOidc
						? "Conexão OIDC removida. Reinicie o servidor antes de o login usar a alteração."
						: result.deleted
							? "Provedor excluído"
							: "O provedor tem contas vinculadas, então foi desativado em vez de excluído",
				);
				if (providerForm?.providerId === variables.providerId) {
					closeProviderSheet();
				}
				setDeleteProviderId(null);
				providersQuery.refetch();
				invalidatePublicSettings();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	if (
		brandingQuery.error ||
		signupSettingsQuery.error ||
		smtpQuery.error ||
		providersQuery.error ||
		auditQuery.error
	) {
		const message =
			brandingQuery.error?.message ??
			signupSettingsQuery.error?.message ??
			smtpQuery.error?.message ??
			providersQuery.error?.message ??
			auditQuery.error?.message;
		return (
			<div className="space-y-2">
				<h2 className="font-semibold text-xl">Configurações indisponíveis</h2>
				<p className="text-muted-foreground text-sm">
					{message === "Admin access required"
						? "Você não tem acesso às configurações."
						: message}
				</p>
			</div>
		);
	}

	const submitBranding = () => {
		if (supportEmailInvalid) {
			toast.error("Informe um endereço de e-mail de suporte válido");
			return;
		}

		saveBranding.mutate({
			appName: brandingForm.appName.trim(),
			appTagline: brandingForm.appTagline.trim(),
			logoUrl: normalizeBrandingAssetUrl(brandingForm.logoUrl),
			faviconUrl: normalizeBrandingAssetUrl(brandingForm.faviconUrl),
			primaryColor: brandingForm.primaryColor.trim(),
			supportEmail: brandingForm.supportEmail.trim(),
		});
	};

	const submitSmtp = () => {
		const host = smtpForm.host.trim();
		const fromAddress = smtpForm.fromAddress.trim();
		if ((host || fromAddress) && (!host || !fromAddress)) {
			toast.error("O host SMTP e o e-mail remetente são obrigatórios juntos");
			return;
		}
		if (smtpFromInvalid) {
			toast.error("Informe um endereço de e-mail remetente válido");
			return;
		}

		saveSmtp.mutate({
			host,
			port: smtpForm.port,
			secure: smtpForm.secure,
			user: smtpForm.user.trim(),
			password: smtpForm.password,
			clearPassword: smtpForm.clearPassword,
			fromAddress,
		});
	};

	const submitSmtpTest = () => {
		const to = smtpForm.testTo.trim();
		if (!to || smtpTestInvalid) {
			toast.error("Informe um e-mail de destinatário de teste válido");
			return;
		}
		testSmtp.mutate({ to });
	};

	const submitProvider = () => {
		if (!providerForm) return;
		if (providerForm.type === "oidc" && !providerForm.providerId) {
			toast.error("Crie uma conexão OIDC primeiro");
			return;
		}

		saveProvider.mutate({
			type: providerForm.type,
			providerId: providerForm.providerId,
			displayName: providerForm.displayName,
			iconUrl: normalizeBrandingAssetUrl(providerForm.iconUrl),
			enabled: providerForm.enabled,
			clientId: providerForm.clientId,
			clientSecret: providerForm.clientSecret || undefined,
			discoveryUrl: providerForm.discoveryUrl,
			issuerUrl: providerForm.issuerUrl,
			authorizationEndpoint: providerForm.authorizationEndpoint,
			tokenEndpoint: providerForm.tokenEndpoint,
			userinfoEndpoint: providerForm.userinfoEndpoint,
			jwksEndpoint: providerForm.jwksEndpoint,
			scopes: splitScopes(providerForm.scopes),
			allowSignUp: providerForm.allowSignUp,
			overrideUserInfoOnSignIn: providerForm.overrideUserInfoOnSignIn,
			sortOrder: providerForm.sortOrder,
		});
	};

	const submitCreateOidcProvider = () => {
		const displayName = newOidcDisplayName.trim();
		if (!displayName) {
			toast.error("Informe um nome para a conexão OIDC");
			return;
		}

		createOidcProvider.mutate({ displayName });
	};

	const confirmDeleteProvider = () => {
		if (!deleteProviderId) return;
		deleteProvider.mutate({ providerId: deleteProviderId });
	};

	const providerActionsMenu = ({
		configured,
		enabled,
		form,
		providerId,
	}: {
		configured: boolean;
		enabled: boolean;
		form: ProviderForm;
		providerId: string;
	}) => (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={<Button variant="ghost" size="icon-xs" className="size-6" />}
			>
				<MoreHorizontal className="size-3.5" />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end">
				<DropdownMenuItem onClick={() => openProviderSheet(form)}>
					<Edit3 className="mr-2 size-3.5" />
					{configured ? "Editar" : "Configurar"}
				</DropdownMenuItem>
				{configured && (
					<DropdownMenuItem
						disabled={toggleProvider.isPending}
						onClick={() =>
							toggleProvider.mutate({
								providerId,
								enabled: !enabled,
							})
						}
					>
						{enabled ? "Desativar" : "Ativar"}
					</DropdownMenuItem>
				)}
				{configured && (
					<DropdownMenuItem
						variant="destructive"
						disabled={deleteProvider.isPending}
						onClick={() => setDeleteProviderId(providerId)}
					>
						<Trash2 className="mr-2 size-3.5" />
						Excluir
					</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);

	return (
		<div className="space-y-6">
			<div>
				<h2 className="font-semibold text-2xl tracking-tight">Configurações</h2>
				<p className="text-muted-foreground text-sm">
					Configure a marca do app, o login OAuth e as conexões SSO OIDC.
				</p>
			</div>

			<Card>
				<CardHeader>
					<CardTitle className="flex items-center gap-2">
						<Bot className="size-5" />
						Marca
					</CardTitle>
					<CardDescription>
						Estes valores aparecem no login, no cabeçalho e na estrutura do
						painel.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="grid gap-4 md:grid-cols-2">
						<div className="space-y-2">
							<Label htmlFor="appName">Nome do app</Label>
							<Input
								id="appName"
								value={brandingForm.appName}
								onChange={(event) =>
									setBrandingForm((current) => ({
										...current,
										appName: event.target.value,
									}))
								}
							/>
						</div>
						<div className="space-y-2">
							<Label htmlFor="appTagline">Slogan</Label>
							<Input
								id="appTagline"
								value={brandingForm.appTagline}
								onChange={(event) =>
									setBrandingForm((current) => ({
										...current,
										appTagline: event.target.value,
									}))
								}
							/>
						</div>
						<div className="space-y-2">
							<Label>Imagem do logo</Label>
							<MediaUpload
								label="Logo"
								accept="image/png,image/jpeg,image/webp,image/gif"
								maxSizeMb={2}
								value={brandingForm.logoUrl}
								onUploaded={(media) =>
									setBrandingForm((current) => ({
										...current,
										logoUrl: normalizeBrandingAssetUrl(media.url),
									}))
								}
								onUrlChange={(url) =>
									setBrandingForm((current) => ({
										...current,
										logoUrl: url,
									}))
								}
							/>
						</div>
						<div className="space-y-2">
							<Label>Imagem do favicon</Label>
							<MediaUpload
								label="Favicon"
								accept="image/png,image/jpeg,image/webp,image/gif,image/x-icon,image/vnd.microsoft.icon,.ico"
								maxSizeMb={1}
								value={brandingForm.faviconUrl}
								onUploaded={(media) =>
									setBrandingForm((current) => ({
										...current,
										faviconUrl: normalizeBrandingAssetUrl(media.url),
									}))
								}
								onUrlChange={(url) =>
									setBrandingForm((current) => ({
										...current,
										faviconUrl: url,
									}))
								}
							/>
						</div>
						<div className="space-y-2">
							<Label>Cor principal</Label>
							<ColorPicker
								value={brandingForm.primaryColor || "#25D366"}
								showAlpha={false}
								onChange={(value) =>
									setBrandingForm((current) => ({
										...current,
										primaryColor: value,
									}))
								}
							/>
							<div className="flex items-center gap-2">
								<span className="font-mono text-muted-foreground text-xs">
									{brandingForm.primaryColor || "Não definida"}
								</span>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() =>
										setBrandingForm((current) => ({
											...current,
											primaryColor: "",
										}))
									}
								>
									Limpar
								</Button>
							</div>
						</div>
						<div className="space-y-2">
							<Label htmlFor="supportEmail">E-mail de suporte</Label>
							<Input
								id="supportEmail"
								type="email"
								aria-invalid={supportEmailInvalid || undefined}
								value={brandingForm.supportEmail}
								onChange={(event) =>
									setBrandingForm((current) => ({
										...current,
										supportEmail: event.target.value,
									}))
								}
							/>
							{supportEmailInvalid && (
								<p className="text-destructive text-xs">
									Informe um endereço de e-mail válido.
								</p>
							)}
						</div>
					</div>

					<div className="rounded-lg border bg-muted/40 p-4">
						<p className="font-medium text-sm">Pré-visualização</p>
						<div className="mt-2 flex items-center gap-3">
							{brandingForm.logoUrl ? (
								<img
									src={brandingForm.logoUrl}
									alt="Pré-visualização do logo"
									className="size-10 rounded object-cover"
								/>
							) : (
								<div className="flex size-10 items-center justify-center rounded bg-primary/10">
									<Bot className="size-5" />
								</div>
							)}
							<div>
								<p className="font-semibold text-lg">{brandingForm.appName}</p>
								<p className="text-muted-foreground text-sm">
									{brandingForm.appTagline || "Sem slogan"}
								</p>
							</div>
						</div>
					</div>

					<Button
						onClick={submitBranding}
						disabled={saveBranding.isPending || supportEmailInvalid}
					>
						<Save />
						{saveBranding.isPending ? "Salvando..." : "Salvar marca"}
					</Button>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
						<div className="space-y-1">
							<CardTitle className="flex items-center gap-2">
								<Mail className="size-5" />
								E-mail / SMTP
							</CardTitle>
							<CardDescription>
								Configure o e-mail de saída para convites de usuários e
								notificações operacionais.
							</CardDescription>
						</div>
						<Badge variant={smtpSourceVariant(smtpQuery.data?.source)}>
							{smtpSourceLabel(smtpQuery.data?.source)}
						</Badge>
					</div>
				</CardHeader>
				<CardContent className="space-y-5">
					<div className="rounded-lg border bg-muted/40 p-4 text-muted-foreground text-sm">
						As configurações de SMTP do banco de dados substituem as variáveis
						de ambiente quando host, porta e e-mail remetente estão definidos.
						Limpe host/e-mail remetente para restaurar a reserva do ambiente. A
						senha é somente de escrita e nunca é mostrada depois de salvar.
					</div>
					<div className="grid gap-4 md:grid-cols-2">
						<div className="space-y-2">
							<Label htmlFor="smtpHost">SMTP host</Label>
							<Input
								id="smtpHost"
								placeholder="smtp.exemplo.com"
								value={smtpForm.host}
								onChange={(event) =>
									setSmtpForm((current) => ({
										...current,
										host: event.target.value,
									}))
								}
							/>
						</div>
						<div className="space-y-2">
							<Label htmlFor="smtpPort">Porta</Label>
							<Input
								id="smtpPort"
								type="number"
								min={1}
								max={65535}
								value={smtpForm.port}
								onChange={(event) =>
									setSmtpForm((current) => ({
										...current,
										port: Number(event.target.value) || 587,
									}))
								}
							/>
						</div>
						<div className="space-y-2">
							<Label htmlFor="smtpUser">Usuário</Label>
							<Input
								id="smtpUser"
								value={smtpForm.user}
								onChange={(event) =>
									setSmtpForm((current) => ({
										...current,
										user: event.target.value,
									}))
								}
							/>
						</div>
						<div className="space-y-2">
							<div className="flex items-center justify-between gap-3">
								<Label htmlFor="smtpPassword">Senha</Label>
								<Badge
									variant={
										smtpQuery.data?.hasPassword ? "secondary" : "outline"
									}
								>
									{smtpQuery.data?.hasPassword ? "Guardada" : "Faltando"}
								</Badge>
							</div>
							<Input
								id="smtpPassword"
								type="password"
								placeholder="Deixe em branco para manter a senha atual"
								value={smtpForm.password}
								onChange={(event) =>
									setSmtpForm((current) => ({
										...current,
										password: event.target.value,
										clearPassword: false,
									}))
								}
							/>
						</div>
						<div className="space-y-2">
							<Label htmlFor="smtpFrom">E-mail remetente</Label>
							<Input
								id="smtpFrom"
								type="email"
								aria-invalid={smtpFromInvalid || undefined}
								placeholder="naoresponda@exemplo.com"
								value={smtpForm.fromAddress}
								onChange={(event) =>
									setSmtpForm((current) => ({
										...current,
										fromAddress: event.target.value,
									}))
								}
							/>
							{smtpFromInvalid && (
								<p className="text-destructive text-xs">
									Informe um endereço de e-mail válido.
								</p>
							)}
						</div>
						<div className="space-y-3 rounded-lg border p-3">
							<div className="flex items-center justify-between gap-3">
								<div className="space-y-1">
									<Label htmlFor="smtpSecure">TLS seguro</Label>
									<p className="text-muted-foreground text-xs">
										Use TLS implícito, normalmente a porta 465.
									</p>
								</div>
								<Switch
									id="smtpSecure"
									checked={smtpForm.secure}
									onCheckedChange={(checked) =>
										setSmtpForm((current) => ({ ...current, secure: checked }))
									}
								/>
							</div>
							{smtpQuery.data?.hasPassword && (
								<div className="flex items-center justify-between gap-3 border-t pt-3">
									<div className="space-y-1">
										<Label htmlFor="smtpClearPassword">
											Apagar a senha guardada
										</Label>
										<p className="text-muted-foreground text-xs">
											Use isto para retransmissão SMTP sem autenticação.
										</p>
									</div>
									<Switch
										id="smtpClearPassword"
										checked={smtpForm.clearPassword}
										onCheckedChange={(checked) =>
											setSmtpForm((current) => ({
												...current,
												clearPassword: checked,
												password: checked ? "" : current.password,
											}))
										}
									/>
								</div>
							)}
						</div>
					</div>
					<Button
						type="button"
						onClick={submitSmtp}
						disabled={saveSmtp.isPending || smtpFromInvalid}
					>
						<Save />
						{saveSmtp.isPending ? "Salvando..." : "Salvar SMTP"}
					</Button>
					<div className="grid gap-3 rounded-lg border p-4 md:grid-cols-[1fr_auto] md:items-end">
						<div className="space-y-2">
							<Label htmlFor="smtpTestTo">Destinatário de teste</Label>
							<Input
								id="smtpTestTo"
								type="email"
								aria-invalid={smtpTestInvalid || undefined}
								placeholder="admin@exemplo.com"
								value={smtpForm.testTo}
								onChange={(event) =>
									setSmtpForm((current) => ({
										...current,
										testTo: event.target.value,
									}))
								}
							/>
							{smtpTestInvalid && (
								<p className="text-destructive text-xs">
									Informe um endereço de e-mail válido.
								</p>
							)}
						</div>
						<Button
							type="button"
							variant="outline"
							disabled={
								testSmtp.isPending || smtpTestInvalid || !smtpForm.testTo
							}
							onClick={submitSmtpTest}
						>
							{testSmtp.isPending ? "Enviando..." : "Enviar e-mail de teste"}
						</Button>
					</div>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle className="flex items-center gap-2">
						<ShieldAlert className="size-5" />
						Cadastro de contas
					</CardTitle>
					<CardDescription>
						Controle quais métodos as pessoas podem usar para criar contas.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="flex items-center justify-between gap-4 rounded-lg border p-4">
						<div className="space-y-1">
							<Label htmlFor="emailPasswordSignupEnabled">
								Permitir cadastro com e-mail/senha
							</Label>
							<p className="text-muted-foreground text-xs">
								Desativar exige um convite válido para novas contas com senha.
								Usuários existentes ainda podem entrar.
							</p>
						</div>
						<Switch
							id="emailPasswordSignupEnabled"
							checked={
								signupSettingsQuery.data?.emailPasswordSignupEnabled ?? true
							}
							disabled={
								signupSettingsQuery.isPending || updateSignupSettings.isPending
							}
							onCheckedChange={(emailPasswordSignupEnabled) =>
								updateSignupSettings.mutate({
									globalSignupEnabled:
										signupSettingsQuery.data?.globalSignupEnabled ?? true,
									emailPasswordSignupEnabled,
								})
							}
						/>
					</div>
					<div className="flex items-center justify-between gap-4 rounded-lg border p-4">
						<div className="space-y-1">
							<Label htmlFor="globalSignupEnabled">
								Permitir cadastro público
							</Label>
							<p className="text-muted-foreground text-xs">
								Quando desativado, o cadastro por e-mail, OAuth e OIDC exige um
								convite válido. Usuários existentes ainda podem entrar.
							</p>
						</div>
						<Switch
							id="globalSignupEnabled"
							checked={signupSettingsQuery.data?.globalSignupEnabled ?? true}
							disabled={
								signupSettingsQuery.isPending || updateSignupSettings.isPending
							}
							onCheckedChange={(globalSignupEnabled) =>
								updateSignupSettings.mutate({
									globalSignupEnabled,
									emailPasswordSignupEnabled:
										signupSettingsQuery.data?.emailPasswordSignupEnabled ??
										true,
								})
							}
						/>
					</div>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
						<div className="space-y-1">
							<CardTitle className="flex items-center gap-2">
								<KeyRound className="size-5" />
								Provedores de autenticação
							</CardTitle>
							<CardDescription>
								Gerencie os provedores OAuth embutidos e as conexões SSO OIDC
								dinâmicas.
							</CardDescription>
						</div>
						{providerTab === "oidc" && (
							<Button
								type="button"
								size="sm"
								onClick={() => setCreateOidcDialogOpen(true)}
							>
								<Plus />
								Nova conexão OIDC
							</Button>
						)}
					</div>
				</CardHeader>
				<CardContent>
					<Tabs
						value={providerTab}
						onValueChange={(value) => setProviderTab(value as ProviderTab)}
					>
						<TabsList>
							<TabsTrigger value="oauth">Provedores OAuth</TabsTrigger>
							<TabsTrigger value="oidc">Conexões OIDC</TabsTrigger>
						</TabsList>
						<TabsContent value="oauth" className="pt-4">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Provedor</TableHead>
										<TableHead>Status</TableHead>
										<TableHead>Client ID</TableHead>
										<TableHead>Segredo</TableHead>
										<TableHead>Callback</TableHead>
										<TableHead className="text-right">Ações</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{oauthRows.map(
										({ configured, form, provider, providerId }) => (
											<TableRow key={providerId}>
												<TableCell>
													<div className="flex items-center gap-3">
														<ProviderIcon
															iconUrl={
																provider?.iconUrl ??
																defaultProviderIconUrl(providerId)
															}
														/>
														<div className="space-y-1">
															<p className="font-medium">{form.displayName}</p>
															<p className="font-mono text-muted-foreground text-xs">
																{providerId}
															</p>
														</div>
													</div>
												</TableCell>
												<TableCell>
													<Badge
														variant={providerStatusVariant(
															provider,
															configured,
														)}
													>
														{providerStatusLabel(provider, configured)}
													</Badge>
												</TableCell>
												<TableCell className="max-w-56 truncate">
													{provider?.clientId || (
														<span className="text-muted-foreground">
															Não definido
														</span>
													)}
												</TableCell>
												<TableCell>
													{provider?.hasClientSecret ? "Guardado" : "Faltando"}
												</TableCell>
												<TableCell className="font-mono text-xs">
													{provider?.callbackUrl ?? providerCallbackUrl(form)}
												</TableCell>
												<TableCell className="text-right">
													{providerActionsMenu({
														configured,
														enabled: Boolean(provider?.enabled),
														form,
														providerId,
													})}
												</TableCell>
											</TableRow>
										),
									)}
								</TableBody>
							</Table>
						</TabsContent>
						<TabsContent value="oidc" className="pt-4">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Conexão</TableHead>
										<TableHead>Status</TableHead>
										<TableHead>Client ID</TableHead>
										<TableHead>Segredo</TableHead>
										<TableHead>Callback</TableHead>
										<TableHead className="text-right">Ações</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{oidcProviders.map((provider) => {
										const form = providerToForm(provider, provider.providerId);
										return (
											<TableRow key={provider.providerId}>
												<TableCell>
													<div className="flex items-center gap-3">
														<ProviderIcon iconUrl={provider.iconUrl} />
														<div className="space-y-1">
															<p className="font-medium">
																{provider.displayName}
															</p>
															<p className="font-mono text-muted-foreground text-xs">
																{provider.providerId}
															</p>
														</div>
													</div>
												</TableCell>
												<TableCell>
													<Badge
														variant={provider.enabled ? "default" : "secondary"}
													>
														{provider.enabled ? "Ativado" : "Desativado"}
													</Badge>
												</TableCell>
												<TableCell className="max-w-56 truncate">
													{provider.clientId || (
														<span className="text-muted-foreground">
															Não definido
														</span>
													)}
												</TableCell>
												<TableCell>
													{provider.hasClientSecret ? "Guardado" : "Faltando"}
												</TableCell>
												<TableCell className="font-mono text-xs">
													{provider.callbackUrl}
												</TableCell>
												<TableCell className="text-right">
													{providerActionsMenu({
														configured: true,
														enabled: provider.enabled,
														form,
														providerId: provider.providerId,
													})}
												</TableCell>
											</TableRow>
										);
									})}
									{oidcProviders.length === 0 && (
										<TableRow>
											<TableCell colSpan={6}>
												<div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
													<div className="space-y-1">
														<p className="font-medium">
															Nenhuma conexão OIDC ainda
														</p>
														<p className="text-muted-foreground text-sm">
															Crie uma para gerar uma URL de callback estável
															para o seu provedor de identidade.
														</p>
													</div>
													<Button
														type="button"
														size="sm"
														onClick={() => setCreateOidcDialogOpen(true)}
													>
														<Plus />
														Nova conexão OIDC
													</Button>
												</div>
											</TableCell>
										</TableRow>
									)}
								</TableBody>
							</Table>
						</TabsContent>
					</Tabs>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle className="flex items-center gap-2">
						<ShieldAlert className="size-5" />
						Auditoria corporativa
					</CardTitle>
					<CardDescription>
						Verificações de prontidão em tempo de execução para o endurecimento
						da produção corporativa.
					</CardDescription>
				</CardHeader>
				<CardContent>
					<EnterpriseAuditPanel audit={auditQuery.data} />
				</CardContent>
			</Card>

			<Dialog
				open={createOidcDialogOpen}
				onOpenChange={(open) => {
					if (!open && createOidcProvider.isPending) return;
					setCreateOidcDialogOpen(open);
					if (!open) setNewOidcDisplayName("");
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Nova conexão OIDC</DialogTitle>
						<DialogDescription>
							Dê um nome a esta conexão primeiro. Um ID de provedor e uma URL de
							callback estáveis serão gerados e não poderão ser alterados
							depois.
						</DialogDescription>
					</DialogHeader>
					<form
						className="space-y-4"
						onSubmit={(event) => {
							event.preventDefault();
							submitCreateOidcProvider();
						}}
					>
						<div className="space-y-2">
							<Label htmlFor="newOidcDisplayName">Nome da conexão</Label>
							<Input
								id="newOidcDisplayName"
								placeholder="SSO da empresa"
								value={newOidcDisplayName}
								onChange={(event) => setNewOidcDisplayName(event.target.value)}
							/>
						</div>
						<DialogFooter>
							<Button
								type="button"
								variant="outline"
								disabled={createOidcProvider.isPending}
								onClick={() => setCreateOidcDialogOpen(false)}
							>
								Cancelar
							</Button>
							<Button type="submit" disabled={createOidcProvider.isPending}>
								{createOidcProvider.isPending ? "Criando..." : "Criar conexão"}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>

			<Sheet
				open={providerSheetOpen}
				onOpenChange={(open) => {
					if (!open && saveProvider.isPending) return;
					setProviderSheetOpen(open);
					if (!open) setProviderForm(null);
				}}
			>
				<SheetContent className="w-full sm:max-w-2xl">
					<SheetHeader>
						<SheetTitle>
							{providerForm
								? `Configurar ${providerForm.displayName || providerTypeLabel(providerForm.type)}`
								: "Configurar provedor"}
						</SheetTitle>
						<SheetDescription>
							Os segredos são somente de escrita. Deixe o segredo do cliente em
							branco para manter o valor atual.
						</SheetDescription>
					</SheetHeader>
					{providerForm && (
						<form
							className="flex min-h-0 flex-1 flex-col"
							onSubmit={(event) => {
								event.preventDefault();
								submitProvider();
							}}
						>
							<div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4">
								<div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
									<div className="flex items-center justify-between gap-3">
										<span className="text-muted-foreground">Tipo</span>
										<Badge variant="secondary">
											{providerTypeLabel(providerForm.type)}
										</Badge>
									</div>
									<div className="flex items-center justify-between gap-3">
										<span className="text-muted-foreground">
											ID do provedor
										</span>
										<code className="font-mono text-xs">
											{providerForm.providerId}
										</code>
									</div>
									<div className="space-y-1">
										<span className="text-muted-foreground">Callback URL</span>
										<p className="break-all font-mono text-xs">
											{providerCallbackUrl(providerForm)}
										</p>
									</div>
									{providerForm.type === "oidc" && (
										<p className="rounded-md border bg-background p-2 text-muted-foreground text-xs">
											Reinicie o servidor depois de ativar ou alterar uma
											conexão OIDC para o Better Auth recarregar a configuração
											genérica de OAuth.
										</p>
									)}
								</div>

								<div className="space-y-2">
									<Label htmlFor="displayName">Nome de exibição</Label>
									<Input
										id="displayName"
										value={providerForm.displayName}
										onChange={(event) =>
											updateProviderForm({ displayName: event.target.value })
										}
									/>
								</div>
								<div className="space-y-2">
									<Label>Ícone do provedor</Label>
									<MediaUpload
										label="Ícone do provedor"
										accept="image/png,image/jpeg,image/webp,image/gif,image/x-icon,image/vnd.microsoft.icon,.ico"
										maxSizeMb={1}
										value={providerForm.iconUrl}
										onUploaded={(media) =>
											updateProviderForm({
												iconUrl: normalizeBrandingAssetUrl(media.url),
											})
										}
										onUrlChange={(url) => updateProviderForm({ iconUrl: url })}
									/>
									<p className="text-muted-foreground text-xs">
										O ícone padrão usa o TheSVG quando disponível. Envie um
										ícone personalizado para substituí-lo.
									</p>
								</div>
								<div className="space-y-2">
									<Label htmlFor="clientId">ID do cliente</Label>
									<Input
										id="clientId"
										value={providerForm.clientId}
										onChange={(event) =>
											updateProviderForm({ clientId: event.target.value })
										}
									/>
								</div>
								<div className="space-y-2">
									<Label htmlFor="clientSecret">Segredo do cliente</Label>
									<Input
										id="clientSecret"
										type="password"
										placeholder="Deixe em branco para manter o segredo atual"
										value={providerForm.clientSecret}
										onChange={(event) =>
											updateProviderForm({ clientSecret: event.target.value })
										}
									/>
								</div>
								{providerForm.type === "oidc" && (
									<div className="space-y-4 rounded-lg border bg-muted/30 p-3">
										<div className="space-y-2">
											<Label htmlFor="discoveryUrl">URL de descoberta</Label>
											<Input
												id="discoveryUrl"
												placeholder="https://issuer/.well-known/openid-configuration"
												value={providerForm.discoveryUrl}
												onChange={(event) =>
													updateProviderForm({
														discoveryUrl: event.target.value,
													})
												}
											/>
										</div>
										<div className="space-y-2">
											<Label htmlFor="issuerUrl">URL do emissor</Label>
											<Input
												id="issuerUrl"
												placeholder="https://issuer"
												value={providerForm.issuerUrl}
												onChange={(event) =>
													updateProviderForm({ issuerUrl: event.target.value })
												}
											/>
										</div>
										<div className="grid gap-3 md:grid-cols-2">
											<div className="space-y-2">
												<Label htmlFor="authorizationEndpoint">
													URL de autorização
												</Label>
												<Input
													id="authorizationEndpoint"
													value={providerForm.authorizationEndpoint}
													onChange={(event) =>
														updateProviderForm({
															authorizationEndpoint: event.target.value,
														})
													}
												/>
											</div>
											<div className="space-y-2">
												<Label htmlFor="tokenEndpoint">URL do token</Label>
												<Input
													id="tokenEndpoint"
													value={providerForm.tokenEndpoint}
													onChange={(event) =>
														updateProviderForm({
															tokenEndpoint: event.target.value,
														})
													}
												/>
											</div>
											<div className="space-y-2">
												<Label htmlFor="userinfoEndpoint">
													URL de informações do usuário
												</Label>
												<Input
													id="userinfoEndpoint"
													value={providerForm.userinfoEndpoint}
													onChange={(event) =>
														updateProviderForm({
															userinfoEndpoint: event.target.value,
														})
													}
												/>
											</div>
											<div className="space-y-2">
												<Label htmlFor="jwksEndpoint">URL JWKS</Label>
												<Input
													id="jwksEndpoint"
													value={providerForm.jwksEndpoint}
													onChange={(event) =>
														updateProviderForm({
															jwksEndpoint: event.target.value,
														})
													}
												/>
											</div>
										</div>
									</div>
								)}
								<div className="space-y-2">
									<Label htmlFor="scopes">Escopos</Label>
									<Input
										id="scopes"
										value={providerForm.scopes}
										onChange={(event) =>
											updateProviderForm({ scopes: event.target.value })
										}
									/>
									<p className="text-muted-foreground text-xs">
										Escopos do provedor separados por vírgula.
									</p>
								</div>
								<div className="space-y-3 rounded-lg border p-3">
									<div className="flex items-center justify-between gap-4">
										<div className="space-y-0.5">
											<Label htmlFor="providerEnabled">Ativar provedor</Label>
											<p className="text-muted-foreground text-xs">
												Provedores ativados aparecem na página de login.
											</p>
										</div>
										<Switch
											id="providerEnabled"
											checked={providerForm.enabled}
											onCheckedChange={(checked) =>
												updateProviderForm({ enabled: checked })
											}
										/>
									</div>
									<div className="flex items-center justify-between gap-4">
										<div className="space-y-0.5">
											<Label htmlFor="providerAllowSignUp">
												Permitir cadastro
											</Label>
											<p className="text-muted-foreground text-xs">
												Permita que novos usuários sejam criados a partir deste
												provedor.
											</p>
										</div>
										<Switch
											id="providerAllowSignUp"
											checked={providerForm.allowSignUp}
											onCheckedChange={(checked) =>
												updateProviderForm({ allowSignUp: checked })
											}
										/>
									</div>
									<div className="flex items-center justify-between gap-4">
										<div className="space-y-0.5">
											<Label htmlFor="providerOverrideUserInfo">
												Sincronizar o perfil do usuário no login
											</Label>
											<p className="text-muted-foreground text-xs">
												Atualize as informações do usuário a partir do provedor
												a cada login.
											</p>
										</div>
										<Switch
											id="providerOverrideUserInfo"
											checked={providerForm.overrideUserInfoOnSignIn}
											onCheckedChange={(checked) =>
												updateProviderForm({
													overrideUserInfoOnSignIn: checked,
												})
											}
										/>
									</div>
								</div>
							</div>
							<SheetFooter className="border-t bg-muted/30">
								<Button
									type="button"
									variant="outline"
									disabled={saveProvider.isPending}
									onClick={closeProviderSheet}
								>
									Cancelar
								</Button>
								<Button type="submit" disabled={saveProvider.isPending}>
									<Save />
									{saveProvider.isPending ? "Salvando..." : "Salvar provedor"}
								</Button>
							</SheetFooter>
						</form>
					)}
				</SheetContent>
			</Sheet>

			<AlertDialog
				open={Boolean(deleteProviderId)}
				onOpenChange={(open) => {
					if (!open) setDeleteProviderId(null);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							Excluir o provedor de autenticação?
						</AlertDialogTitle>
						<AlertDialogDescription>
							{providerPendingDelete?.type === "oidc"
								? "Isso remove a configuração da conexão OIDC. Se ela tiver contas vinculadas, pode ser desativada em vez de excluída. Reinicie o servidor depois das alterações OIDC antes de o login usar a atualização."
								: "Isso remove a configuração deste provedor. Se ele tiver contas vinculadas, pode ser desativado em vez de excluído."}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={deleteProvider.isPending}>
							Cancelar
						</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							disabled={deleteProvider.isPending}
							onClick={confirmDeleteProvider}
						>
							{deleteProvider.isPending ? "Excluindo..." : "Excluir provedor"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
