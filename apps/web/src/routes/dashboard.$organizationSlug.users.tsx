import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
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
import { Avatar, AvatarFallback } from "@whatsapp-flow/ui/components/avatar";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@whatsapp-flow/ui/components/card";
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
import { Skeleton } from "@whatsapp-flow/ui/components/skeleton";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@whatsapp-flow/ui/components/table";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import {
	Copy,
	MoreHorizontal,
	ShieldCheck,
	Trash2,
	UserCog,
	UserPlus,
	UsersRound,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute("/dashboard/$organizationSlug/users")({
	component: UsersPage,
});

type RoleFilter = "all" | "admin" | "member";
type StatusFilter = "all" | "active" | "suspended";
type UserAction =
	| { type: "role"; userId: string; name: string; role: "admin" | "member" }
	| { type: "sessions"; userId: string; name: string }
	| { type: "suspend"; userId: string; name: string }
	| { type: "reactivate"; userId: string; name: string };

type AdminUser = {
	id: string;
	name: string;
	email: string;
	emailVerified: boolean;
	image?: string | null;
	role: "admin" | "member";
	status: "active" | "suspended";
	suspendedAt?: Date | string | null;
	suspensionReason?: string | null;
	createdAt: Date | string;
	sessionCount: number;
	accountCount: number;
	isCurrentUser: boolean;
};

type TenantMember = {
	id: string;
	name: string;
	email: string;
	image?: string | null;
	role: "owner" | "member";
	createdAt: Date | string;
};

function getInitials(name?: string | null, email?: string | null) {
	const value = name || email || "Usuário";
	return value
		.split(" ")
		.slice(0, 2)
		.map((part) => part.charAt(0))
		.join("")
		.toUpperCase();
}

function roleBadgeVariant(role: AdminUser["role"]) {
	return role === "admin" ? "default" : "secondary";
}

function statusBadgeVariant(status: AdminUser["status"]) {
	return status === "active" ? "secondary" : "destructive";
}

function actionTitle(action: UserAction | null) {
	if (!action) return "Confirmar ação";
	if (action.type === "sessions") return "Revogar as sessões do usuário?";
	if (action.type === "suspend") return "Suspender a conta do usuário?";
	if (action.type === "reactivate") return "Reativar a conta do usuário?";
	return action.role === "admin"
		? "Promover o usuário a administrador?"
		: "Rebaixar o administrador a membro?";
}

function actionDescription(action: UserAction | null) {
	if (!action) return "";
	if (action.type === "sessions") {
		return `Isso vai desconectar ${action.name} de todas as sessões ativas. A pessoa poderá entrar de novo se a conta continuar válida.`;
	}
	if (action.type === "suspend") {
		return `Isso vai bloquear o acesso de ${action.name} ao painel e revogar todas as sessões ativas. Um motivo é obrigatório para o registro de auditoria.`;
	}
	if (action.type === "reactivate") {
		return `${action.name} vai recuperar o acesso e os dados da suspensão serão apagados.`;
	}
	if (action.role === "admin") {
		return `${action.name} vai ganhar acesso às configurações de administrador, à auditoria corporativa e ao gerenciamento de usuários.`;
	}
	return `${action.name} vai perder o acesso de administrador e se tornar um membro comum.`;
}

function UsersPage() {
	const trpc = useTRPC();
	const { data: session } = authClient.useSession();
	const tenantId = session?.user.id;
	const [query, setQuery] = useState("");
	const [role, setRole] = useState<RoleFilter>("all");
	const [status, setStatus] = useState<StatusFilter>("all");
	const [pendingAction, setPendingAction] = useState<UserAction | null>(null);
	const [reason, setReason] = useState("");
	const [inviteEmail, setInviteEmail] = useState("");
	const [inviteRoleId, setInviteRoleId] = useState("");
	const [inviteLink, setInviteLink] = useState<string | null>(null);
	const [tenantInviteEmail, setTenantInviteEmail] = useState("");
	const [tenantInviteLink, setTenantInviteLink] = useState<string | null>(null);
	const [memberToRemove, setMemberToRemove] = useState<TenantMember | null>(
		null,
	);
	const listInput = useMemo(
		() => ({
			query: query.trim() || undefined,
			role,
			status,
			limit: 50,
			offset: 0,
		}),
		[query, role, status],
	);
	const usersQuery = useQuery(trpc.user.list.queryOptions(listInput));
	const permissionsQuery = useQuery(trpc.rbac.me.queryOptions());
	const canInvite =
		permissionsQuery.data?.permissions.includes("users.manage") ?? false;
	const rolesQuery = useQuery({
		...trpc.rbac.listRoles.queryOptions(),
		enabled: canInvite,
	});
	const invitesQuery = useQuery({
		...trpc.user.listInvites.queryOptions(),
		enabled: canInvite,
	});
	const tenantMembersQuery = useQuery({
		...trpc.tenant.listMembers.queryOptions({ tenantId: tenantId ?? "" }),
		enabled: Boolean(tenantId),
	});
	const tenantInvitesQuery = useQuery({
		...trpc.tenant.listInvites.queryOptions({ tenantId: tenantId ?? "" }),
		enabled: Boolean(tenantId),
	});
	const createInvite = useMutation(
		trpc.user.createInvite.mutationOptions({
			onSuccess: (result) => {
				setInviteLink(result.inviteLink);
				setInviteEmail("");
				void invitesQuery.refetch();
				if (result.emailSent) {
					toast.success("Convite criado e e-mail enviado");
				} else {
					toast.warning(
						result.emailError ?? "Convite criado; o e-mail não foi enviado",
					);
				}
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const revokeInvite = useMutation(
		trpc.user.revokeInvite.mutationOptions({
			onSuccess: () => {
				toast.success("Convite revogado");
				void invitesQuery.refetch();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const createTenantInvite = useMutation(
		trpc.tenant.createInvite.mutationOptions({
			onSuccess: (result) => {
				setTenantInviteLink(result.inviteLink);
				setTenantInviteEmail("");
				void tenantInvitesQuery.refetch();
				if (result.emailSent) {
					toast.success("Convite da organização criado e e-mail enviado");
				} else {
					toast.warning(
						result.emailError ??
							"Convite da organização criado; o e-mail não foi enviado",
					);
				}
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const revokeTenantInvite = useMutation(
		trpc.tenant.revokeInvite.mutationOptions({
			onSuccess: () => {
				toast.success("Convite da organização revogado");
				void tenantInvitesQuery.refetch();
			},
			onError: (error) => {
				if (error.data?.code === "NOT_FOUND") {
					toast.info("Este convite da organização já foi revogado.");
					void tenantInvitesQuery.refetch();
					return;
				}
				toast.error(error.message);
			},
		}),
	);
	const removeTenantMember = useMutation(
		trpc.tenant.removeMember.mutationOptions({
			onSuccess: () => {
				toast.success("Membro da organização removido");
				setMemberToRemove(null);
				void tenantMembersQuery.refetch();
			},
			onError: (error) => {
				if (error.data?.code === "NOT_FOUND") {
					toast.info("Este usuário não é mais membro da organização.");
					setMemberToRemove(null);
					void tenantMembersQuery.refetch();
					return;
				}
				toast.error(error.message);
			},
		}),
	);
	const updateRole = useMutation(
		trpc.user.updateRole.mutationOptions({
			onSuccess: () => {
				toast.success("Papel do usuário atualizado");
				setPendingAction(null);
				usersQuery.refetch();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const revokeSessions = useMutation(
		trpc.user.revokeSessions.mutationOptions({
			onSuccess: (result) => {
				toast.success(
					result.revoked > 0
						? `${result.revoked} sessão${result.revoked === 1 ? "" : "ões"} revogada${result.revoked === 1 ? "" : "s"}`
						: "Nenhuma sessão ativa para revogar",
				);
				setPendingAction(null);
				usersQuery.refetch();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const suspendUser = useMutation(
		trpc.user.suspend.mutationOptions({
			onSuccess: (result) => {
				toast.success(
					`Usuário suspenso${result.revoked > 0 ? ` e ${result.revoked} sessão${result.revoked === 1 ? "" : "ões"} revogada${result.revoked === 1 ? "" : "s"}` : ""}`,
				);
				setPendingAction(null);
				setReason("");
				usersQuery.refetch();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const reactivateUser = useMutation(
		trpc.user.reactivate.mutationOptions({
			onSuccess: () => {
				toast.success("Usuário reativado");
				setPendingAction(null);
				setReason("");
				usersQuery.refetch();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const users = usersQuery.data?.users ?? [];
	const inviteRoles = rolesQuery.data ?? [];
	const invites = invitesQuery.data ?? [];
	const tenantMembers = tenantMembersQuery.data ?? [];
	const pendingTenantInvites = (tenantInvitesQuery.data ?? []).filter(
		(invite) => invite.status === "pending",
	);
	const isTenantOwner = Boolean(tenantId && tenantMembersQuery.data);
	const tenantInviteDisabled =
		createTenantInvite.isPending || !tenantInviteEmail.trim() || !tenantId;
	const actionPending =
		updateRole.isPending ||
		revokeSessions.isPending ||
		suspendUser.isPending ||
		reactivateUser.isPending;
	const reasonRequired = pendingAction?.type === "suspend";
	const confirmDisabled =
		actionPending || (reasonRequired && reason.trim().length === 0);
	const inviteDisabled =
		createInvite.isPending || !inviteEmail.trim() || !inviteRoleId;

	useEffect(() => {
		if (!inviteRoleId && inviteRoles.length > 0) {
			setInviteRoleId(
				inviteRoles.find((item) => item.key === "member")?.id ??
					inviteRoles[0].id,
			);
		}
	}, [inviteRoleId, inviteRoles]);

	const createInviteLink = () => {
		if (inviteDisabled) return;
		createInvite.mutate({
			email: inviteEmail.trim(),
			roleId: inviteRoleId,
		});
	};

	const copyInviteLink = async () => {
		if (!inviteLink) return;
		await navigator.clipboard.writeText(inviteLink);
		toast.success("Link do convite copiado");
	};

	const createTenantInviteLink = () => {
		if (tenantInviteDisabled || !tenantId) return;
		createTenantInvite.mutate({
			tenantId,
			email: tenantInviteEmail.trim(),
		});
	};

	const copyTenantInviteLink = async () => {
		if (!tenantInviteLink) return;
		await navigator.clipboard.writeText(tenantInviteLink);
		toast.success("Link do convite da organização copiado");
	};

	const openAction = (action: UserAction) => {
		setReason("");
		setPendingAction(action);
	};

	const confirmAction = () => {
		if (!pendingAction) return;
		if (pendingAction.type === "sessions") {
			revokeSessions.mutate({ userId: pendingAction.userId });
			return;
		}
		if (pendingAction.type === "suspend") {
			suspendUser.mutate({
				userId: pendingAction.userId,
				reason: reason.trim(),
			});
			return;
		}
		if (pendingAction.type === "reactivate") {
			reactivateUser.mutate({
				userId: pendingAction.userId,
				reason: reason.trim() || undefined,
			});
			return;
		}
		updateRole.mutate({
			userId: pendingAction.userId,
			role: pendingAction.role,
		});
	};

	if (usersQuery.error) {
		return (
			<div className="space-y-2">
				<h2 className="font-semibold text-xl">Usuários indisponíveis</h2>
				<p className="text-muted-foreground text-sm">
					{usersQuery.error.message === "Admin access required"
						? "Você não tem acesso ao gerenciamento de usuários."
						: usersQuery.error.message}
				</p>
			</div>
		);
	}

	return (
		<div className="space-y-6">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div className="space-y-1">
					<h2 className="flex items-center gap-2 font-semibold text-2xl tracking-tight">
						<UsersRound className="size-6 text-primary" />
						Usuários
					</h2>
					<p className="text-muted-foreground text-sm">
						Gerencie os usuários do painel, o acesso de administrador,
						suspensões e sessões ativas.
					</p>
				</div>
			</div>

			{canInvite && (
				<Card>
					<CardHeader>
						<CardTitle className="flex items-center gap-2">
							<UserPlus className="size-5" />
							Convidar usuário
						</CardTitle>
						<CardDescription>
							Gere um link de convite de uso único e atribua o papel inicial do
							usuário.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						<div className="grid gap-3 lg:grid-cols-[1fr_240px_auto]">
							<Input
								type="email"
								placeholder="colega@exemplo.com"
								value={inviteEmail}
								onChange={(event) => setInviteEmail(event.target.value)}
							/>
							<NativeSelect
								value={inviteRoleId}
								onChange={(event) => setInviteRoleId(event.target.value)}
							>
								{inviteRoles.map((item) => (
									<NativeSelectOption key={item.id} value={item.id}>
										{item.name}
									</NativeSelectOption>
								))}
							</NativeSelect>
							<Button
								type="button"
								disabled={inviteDisabled}
								onClick={createInviteLink}
							>
								{createInvite.isPending ? "Criando..." : "Criar convite"}
							</Button>
						</div>

						{inviteLink && (
							<div className="flex flex-col gap-2 rounded-lg border bg-muted/50 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
								<p className="break-all font-mono text-xs">{inviteLink}</p>
								<Button
									type="button"
									variant="outline"
									onClick={copyInviteLink}
								>
									<Copy className="size-4" />
									Copiar
								</Button>
							</div>
						)}

						{invites.length > 0 && (
							<div className="rounded-lg border">
								<Table>
									<TableHeader>
										<TableRow>
											<TableHead>E-mail</TableHead>
											<TableHead>Papel</TableHead>
											<TableHead>Status</TableHead>
											<TableHead>Entrega do e-mail</TableHead>
											<TableHead>Expira em</TableHead>
											<TableHead className="text-right">Ações</TableHead>
										</TableRow>
									</TableHeader>
									<TableBody>
										{invites.map((invite) => (
											<TableRow key={invite.id}>
												<TableCell>{invite.email}</TableCell>
												<TableCell>{invite.roleName}</TableCell>
												<TableCell>
													<Badge variant="outline">
														{invite.status === "pending"
															? "Pendente"
															: invite.status === "accepted"
																? "Aceito"
																: invite.status === "revoked"
																	? "Revogado"
																	: invite.status === "expired"
																		? "Expirado"
																		: invite.status}
													</Badge>
												</TableCell>
												<TableCell>
													{invite.emailSentAt ? (
														<Badge variant="secondary">Enviado</Badge>
													) : invite.emailError ? (
														<Badge variant="destructive">Falhou</Badge>
													) : (
														<Badge variant="outline">Não enviado</Badge>
													)}
												</TableCell>
												<TableCell className="text-muted-foreground text-sm">
													{new Date(invite.expiresAt).toLocaleDateString(
														"pt-BR",
													)}
												</TableCell>
												<TableCell className="text-right">
													<Button
														type="button"
														variant="outline"
														size="sm"
														disabled={
															invite.status !== "pending" ||
															revokeInvite.isPending
														}
														onClick={() =>
															revokeInvite.mutate({ inviteId: invite.id })
														}
													>
														Revogar
													</Button>
												</TableCell>
											</TableRow>
										))}
									</TableBody>
								</Table>
							</div>
						)}
					</CardContent>
				</Card>
			)}

			{isTenantOwner && (
				<Card>
					<CardHeader>
						<CardTitle className="flex items-center gap-2">
							<UsersRound className="size-5" />
							Membros da organização
						</CardTitle>
						<CardDescription>
							Convide colaboradores e gerencie os membros do seu espaço de
							trabalho pessoal. Somente os donos da organização podem fazer
							essas alterações.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						<div className="grid gap-3 sm:grid-cols-[1fr_auto]">
							<Input
								type="email"
								placeholder="colega@exemplo.com"
								value={tenantInviteEmail}
								onChange={(event) => setTenantInviteEmail(event.target.value)}
							/>
							<Button
								type="button"
								disabled={tenantInviteDisabled}
								onClick={createTenantInviteLink}
							>
								{createTenantInvite.isPending
									? "Criando..."
									: "Convidar membro"}
							</Button>
						</div>

						{tenantInviteLink && (
							<div className="flex flex-col gap-2 rounded-lg border bg-muted/50 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
								<p className="break-all font-mono text-xs">
									{tenantInviteLink}
								</p>
								<Button
									type="button"
									variant="outline"
									onClick={copyTenantInviteLink}
								>
									<Copy className="size-4" />
									Copiar
								</Button>
							</div>
						)}

						<div className="rounded-lg border">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Membro</TableHead>
										<TableHead>Papel</TableHead>
										<TableHead>Entrou em</TableHead>
										<TableHead className="text-right">Ações</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{tenantMembers.map((member) => (
										<TableRow key={member.id}>
											<TableCell>
												<div className="flex items-center gap-3">
													<Avatar className="size-9 border bg-background">
														<AvatarFallback>
															{getInitials(member.name, member.email)}
														</AvatarFallback>
													</Avatar>
													<div className="min-w-0">
														<p className="truncate font-medium">
															{member.name || "Usuário sem nome"}
															{member.id === session?.user.id && (
																<span className="ml-2 text-muted-foreground text-xs">
																	Você
																</span>
															)}
														</p>
														<p className="truncate text-muted-foreground text-xs">
															{member.email}
														</p>
													</div>
												</div>
											</TableCell>
											<TableCell>
												<Badge
													variant={
														member.role === "owner" ? "default" : "secondary"
													}
												>
													{member.role === "owner" ? "Dono" : "Membro"}
												</Badge>
											</TableCell>
											<TableCell className="text-muted-foreground text-sm">
												{new Date(member.createdAt).toLocaleDateString("pt-BR")}
											</TableCell>
											<TableCell className="text-right">
												<Button
													type="button"
													variant="outline"
													size="sm"
													disabled={
														member.id === session?.user.id ||
														removeTenantMember.isPending
													}
													onClick={() => setMemberToRemove(member)}
												>
													<Trash2 className="size-4" />
													Remover
												</Button>
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</div>

						{pendingTenantInvites.length > 0 && (
							<div className="space-y-2">
								<p className="font-medium text-sm">Convites pendentes</p>
								<div className="rounded-lg border">
									<Table>
										<TableHeader>
											<TableRow>
												<TableHead>E-mail</TableHead>
												<TableHead>Envio</TableHead>
												<TableHead>Expira em</TableHead>
												<TableHead className="text-right">Ações</TableHead>
											</TableRow>
										</TableHeader>
										<TableBody>
											{pendingTenantInvites.map((invite) => (
												<TableRow key={invite.id}>
													<TableCell>{invite.email}</TableCell>
													<TableCell>
														{invite.emailSentAt ? (
															<Badge variant="secondary">Enviado</Badge>
														) : invite.emailError ? (
															<Badge variant="destructive">Falhou</Badge>
														) : (
															<Badge variant="outline">Não enviado</Badge>
														)}
													</TableCell>
													<TableCell className="text-muted-foreground text-sm">
														{new Date(invite.expiresAt).toLocaleDateString(
															"pt-BR",
														)}
													</TableCell>
													<TableCell className="text-right">
														<Button
															type="button"
															variant="outline"
															size="sm"
															disabled={revokeTenantInvite.isPending}
															onClick={() => {
																if (!tenantId) return;
																revokeTenantInvite.mutate({
																	tenantId,
																	inviteId: invite.id,
																});
															}}
														>
															Revogar
														</Button>
													</TableCell>
												</TableRow>
											))}
										</TableBody>
									</Table>
								</div>
							</div>
						)}
					</CardContent>
				</Card>
			)}

			<Card>
				<CardHeader>
					<CardTitle className="flex items-center gap-2">
						<UserCog className="size-5" />
						Gerenciamento de usuários
					</CardTitle>
					<CardDescription>
						As mudanças de papel e suspensão são registradas na auditoria. A
						exclusão destrutiva de contas não está disponível aqui de propósito.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
						<Input
							className="lg:max-w-sm"
							placeholder="Buscar por nome ou e-mail"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
						<div className="grid gap-3 sm:grid-cols-2">
							<NativeSelect
								value={role}
								onChange={(event) => setRole(event.target.value as RoleFilter)}
							>
								<NativeSelectOption value="all">
									Todos os papéis
								</NativeSelectOption>
								<NativeSelectOption value="admin">
									Administradores
								</NativeSelectOption>
								<NativeSelectOption value="member">Membros</NativeSelectOption>
							</NativeSelect>
							<NativeSelect
								value={status}
								onChange={(event) =>
									setStatus(event.target.value as StatusFilter)
								}
							>
								<NativeSelectOption value="all">
									Todos os status
								</NativeSelectOption>
								<NativeSelectOption value="active">Ativos</NativeSelectOption>
								<NativeSelectOption value="suspended">
									Suspensos
								</NativeSelectOption>
							</NativeSelect>
						</div>
					</div>

					{usersQuery.isPending ? (
						<div className="space-y-2">
							<Skeleton className="h-10" />
							<Skeleton className="h-10" />
							<Skeleton className="h-10" />
						</div>
					) : (
						<div className="rounded-lg border">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Usuário</TableHead>
										<TableHead>Papel</TableHead>
										<TableHead>Status</TableHead>
										<TableHead>E-mail</TableHead>
										<TableHead>Sessões</TableHead>
										<TableHead>Contas</TableHead>
										<TableHead>Criado em</TableHead>
										<TableHead className="text-right">Ações</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{users.map((user) => (
										<TableRow key={user.id}>
											<TableCell>
												<div className="flex items-center gap-3">
													<Avatar className="size-9 border bg-background">
														<AvatarFallback>
															{getInitials(user.name, user.email)}
														</AvatarFallback>
													</Avatar>
													<div className="min-w-0">
														<p className="truncate font-medium">
															{user.name || "Usuário sem nome"}
															{user.isCurrentUser && (
																<span className="ml-2 text-muted-foreground text-xs">
																	Você
																</span>
															)}
														</p>
														<p className="truncate text-muted-foreground text-xs">
															{user.email}
														</p>
													</div>
												</div>
											</TableCell>
											<TableCell>
												<Badge variant={roleBadgeVariant(user.role)}>
													{user.role === "admin" ? "Administrador" : "Membro"}
												</Badge>
											</TableCell>
											<TableCell>
												<div className="space-y-1">
													<Badge variant={statusBadgeVariant(user.status)}>
														{user.status === "active" ? "Ativo" : "Suspenso"}
													</Badge>
													{user.suspendedAt && (
														<p className="text-muted-foreground text-xs">
															Desde{" "}
															{new Date(user.suspendedAt).toLocaleDateString(
																"pt-BR",
															)}
														</p>
													)}
												</div>
											</TableCell>
											<TableCell>
												{user.emailVerified ? (
													<Badge variant="secondary">Verificado</Badge>
												) : (
													<Badge variant="outline">Não verificado</Badge>
												)}
											</TableCell>
											<TableCell>{user.sessionCount}</TableCell>
											<TableCell>{user.accountCount}</TableCell>
											<TableCell className="text-muted-foreground text-sm">
												{new Date(user.createdAt).toLocaleDateString("pt-BR")}
											</TableCell>
											<TableCell className="text-right">
												<DropdownMenu>
													<DropdownMenuTrigger
														render={
															<Button
																variant="ghost"
																size="icon-xs"
																className="size-7"
															/>
														}
													>
														<MoreHorizontal className="size-4" />
													</DropdownMenuTrigger>
													<DropdownMenuContent align="end">
														{user.role === "admin" ? (
															<DropdownMenuItem
																disabled={user.isCurrentUser}
																onClick={() =>
																	openAction({
																		type: "role",
																		userId: user.id,
																		name: user.name || user.email,
																		role: "member",
																	})
																}
															>
																Rebaixar a membro
															</DropdownMenuItem>
														) : (
															<DropdownMenuItem
																onClick={() =>
																	openAction({
																		type: "role",
																		userId: user.id,
																		name: user.name || user.email,
																		role: "admin",
																	})
																}
															>
																Promover a administrador
															</DropdownMenuItem>
														)}
														<DropdownMenuItem
															disabled={user.isCurrentUser}
															onClick={() =>
																openAction({
																	type: "sessions",
																	userId: user.id,
																	name: user.name || user.email,
																})
															}
														>
															Revogar sessões
														</DropdownMenuItem>
														{user.status === "suspended" ? (
															<DropdownMenuItem
																onClick={() =>
																	openAction({
																		type: "reactivate",
																		userId: user.id,
																		name: user.name || user.email,
																	})
																}
															>
																Reativar
															</DropdownMenuItem>
														) : (
															<DropdownMenuItem
																disabled={user.isCurrentUser}
																onClick={() =>
																	openAction({
																		type: "suspend",
																		userId: user.id,
																		name: user.name || user.email,
																	})
																}
															>
																Suspender
															</DropdownMenuItem>
														)}
													</DropdownMenuContent>
												</DropdownMenu>
											</TableCell>
										</TableRow>
									))}
									{users.length === 0 && (
										<TableRow>
											<TableCell colSpan={8}>
												<div className="py-8 text-center text-muted-foreground text-sm">
													Nenhum usuário corresponde aos filtros atuais.
												</div>
											</TableCell>
										</TableRow>
									)}
								</TableBody>
							</Table>
						</div>
					)}

					<div className="flex items-center justify-between text-muted-foreground text-xs">
						<span>{usersQuery.data?.total ?? 0} usuários no total</span>
						<span>Mostrando até 50 usuários</span>
					</div>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle className="flex items-center gap-2">
						<ShieldCheck className="size-5" />
						Notas de segurança de produção
					</CardTitle>
					<CardDescription>
						O gerenciamento de usuários prioriza controles reversíveis com
						evidências de auditoria.
					</CardDescription>
				</CardHeader>
				<CardContent>
					<ul className="list-disc space-y-2 pl-5 text-muted-foreground text-sm">
						<li>
							A exclusão de usuários está desativada porque dados de
							autenticação e do produto podem ser apagados em cascata.
						</li>
						<li>
							A suspensão revoga as sessões e bloqueia as rotas protegidas do
							tRPC e as rotas autenticadas do servidor.
						</li>
						<li>
							Mudanças de papel, revogações de sessão, suspensões e reativações
							são gravadas no registro de auditoria imutável.
						</li>
					</ul>
				</CardContent>
			</Card>

			<AlertDialog
				open={Boolean(memberToRemove)}
				onOpenChange={(open) => {
					if (!open && !removeTenantMember.isPending) {
						setMemberToRemove(null);
					}
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							Remover o membro da organização?
						</AlertDialogTitle>
						<AlertDialogDescription>
							{memberToRemove
								? `${memberToRemove.name || memberToRemove.email} vai perder o acesso aos recursos compartilhados desta organização.`
								: "Este membro vai perder o acesso aos recursos compartilhados desta organização."}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={removeTenantMember.isPending}>
							Cancelar
						</AlertDialogCancel>
						<AlertDialogAction
							disabled={
								removeTenantMember.isPending || !memberToRemove || !tenantId
							}
							onClick={() => {
								if (!memberToRemove || !tenantId) return;
								removeTenantMember.mutate({
									tenantId,
									userId: memberToRemove.id,
								});
							}}
						>
							{removeTenantMember.isPending ? "Removendo..." : "Remover"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			<AlertDialog
				open={Boolean(pendingAction)}
				onOpenChange={(open) => {
					if (!open && !actionPending) {
						setPendingAction(null);
						setReason("");
					}
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{actionTitle(pendingAction)}</AlertDialogTitle>
						<AlertDialogDescription>
							{actionDescription(pendingAction)}
						</AlertDialogDescription>
					</AlertDialogHeader>
					{(pendingAction?.type === "suspend" ||
						pendingAction?.type === "reactivate") && (
						<Textarea
							placeholder={
								pendingAction.type === "suspend"
									? "Motivo da suspensão"
									: "Motivo opcional da reativação"
							}
							value={reason}
							onChange={(event) => setReason(event.target.value)}
							maxLength={500}
						/>
					)}
					<AlertDialogFooter>
						<AlertDialogCancel disabled={actionPending}>
							Cancelar
						</AlertDialogCancel>
						<AlertDialogAction
							disabled={confirmDisabled}
							onClick={confirmAction}
						>
							{actionPending ? "Processando..." : "Confirmar"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
