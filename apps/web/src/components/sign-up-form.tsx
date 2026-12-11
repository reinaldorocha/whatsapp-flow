import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Label } from "@whatsapp-flow/ui/components/label";
import { toast } from "sonner";
import z from "zod";

import { authClient } from "@/lib/auth-client";
import { useTRPC } from "@/utils/trpc";

import Loader from "./loader";

export default function SignUpForm({
	inviteToken,
	onSwitchToSignIn,
}: {
	inviteToken?: string;
	onSwitchToSignIn: () => void;
}) {
	const trpc = useTRPC();
	const navigate = useNavigate({
		from: "/",
	});
	const { isPending } = authClient.useSession();
	const userInviteQuery = useQuery({
		...trpc.user.getInvite.queryOptions({ token: inviteToken ?? "" }),
		enabled: Boolean(inviteToken),
	});
	const tenantInviteQuery = useQuery({
		...trpc.tenant.getInvite.queryOptions({ token: inviteToken ?? "" }),
		enabled: Boolean(inviteToken),
	});
	const acceptUserInvite = useMutation(
		trpc.user.acceptInvite.mutationOptions(),
	);
	const acceptTenantInvite = useMutation(
		trpc.tenant.acceptInvite.mutationOptions(),
	);
	const hasValidInvite = Boolean(
		tenantInviteQuery.data?.valid ?? userInviteQuery.data?.valid,
	);

	const form = useForm({
		defaultValues: {
			email: "",
			password: "",
			confirmPassword: "",
			name: "",
		},
		onSubmit: async ({ value }) => {
			await authClient.signUp.email(
				{
					email: value.email.trim(),
					password: value.password,
					name: value.name.trim(),
					inviteToken,
				} as Parameters<typeof authClient.signUp.email>[0] & {
					inviteToken?: string;
				},
				{
					onSuccess: async () => {
						if (inviteToken) {
							if (tenantInviteQuery.data) {
								await acceptTenantInvite.mutateAsync({ token: inviteToken });
							} else {
								await acceptUserInvite.mutateAsync({ token: inviteToken });
							}
						}
						navigate({
							to: "/dashboard",
						});
						toast.success(
							inviteToken
								? "Cadastro realizado e convite aceito"
								: "Cadastro realizado com sucesso",
						);
					},
					onError: (error) => {
						toast.error(error.error.message || error.error.statusText);
					},
				},
			);
		},
		validators: {
			onSubmit: z
				.object({
					name: z
						.string()
						.trim()
						.min(2, "O nome deve ter pelo menos 2 caracteres"),
					email: z.email("Endereço de e-mail inválido"),
					password: z
						.string()
						.min(8, "A senha deve ter pelo menos 8 caracteres"),
					confirmPassword: z.string().min(1, "Confirme sua senha"),
				})
				.refine((value) => value.password === value.confirmPassword, {
					path: ["confirmPassword"],
					message: "As senhas não conferem",
				}),
		},
	});

	const inviteReady = !inviteToken || hasValidInvite;

	if (isPending) {
		return <Loader />;
	}

	return (
		<div className="w-full">
			<form
				onSubmit={(e) => {
					e.preventDefault();
					e.stopPropagation();
					form.handleSubmit();
				}}
				className="space-y-4"
			>
				{inviteToken && (
					<div className="rounded-lg border bg-muted/50 p-3 text-sm">
						{userInviteQuery.isPending || tenantInviteQuery.isPending ? (
							<p className="text-muted-foreground">Carregando convite...</p>
						) : hasValidInvite ? (
							<div className="space-y-1">
								<p className="font-medium">Você está aceitando um convite.</p>
								<p className="text-muted-foreground">
									Cadastre-se com o endereço de e-mail que recebeu o convite.
								</p>
							</div>
						) : (
							<p className="text-destructive">O convite não é válido.</p>
						)}
					</div>
				)}

				<div>
					<form.Field name="name">
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>Nome</Label>
								<Input
									id={field.name}
									name={field.name}
									autoComplete="name"
									value={field.state.value}
									onBlur={field.handleBlur}
									onChange={(e) => field.handleChange(e.target.value)}
								/>
								{field.state.meta.errors.map((error) => (
									<p key={error?.message} className="text-destructive text-xs">
										{error?.message}
									</p>
								))}
							</div>
						)}
					</form.Field>
				</div>

				<div>
					<form.Field name="email">
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>E-mail</Label>
								<Input
									id={field.name}
									name={field.name}
									type="email"
									autoComplete="email"
									value={field.state.value}
									onBlur={field.handleBlur}
									onChange={(e) => field.handleChange(e.target.value)}
								/>
								{field.state.meta.errors.map((error) => (
									<p key={error?.message} className="text-destructive text-xs">
										{error?.message}
									</p>
								))}
							</div>
						)}
					</form.Field>
				</div>

				<div>
					<form.Field name="password">
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>Senha</Label>
								<Input
									id={field.name}
									name={field.name}
									type="password"
									autoComplete="new-password"
									value={field.state.value}
									onBlur={field.handleBlur}
									onChange={(e) => field.handleChange(e.target.value)}
								/>
								{field.state.meta.errors.map((error) => (
									<p key={error?.message} className="text-destructive text-xs">
										{error?.message}
									</p>
								))}
							</div>
						)}
					</form.Field>
				</div>

				<div>
					<form.Field name="confirmPassword">
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>Confirmar senha</Label>
								<Input
									id={field.name}
									name={field.name}
									type="password"
									autoComplete="new-password"
									value={field.state.value}
									onBlur={field.handleBlur}
									onChange={(e) => field.handleChange(e.target.value)}
								/>
								{field.state.meta.errors.map((error) => (
									<p key={error?.message} className="text-destructive text-xs">
										{error?.message}
									</p>
								))}
							</div>
						)}
					</form.Field>
				</div>

				<form.Subscribe
					selector={(state) => ({
						canSubmit: state.canSubmit,
						isSubmitting: state.isSubmitting,
					})}
				>
					{({ canSubmit, isSubmitting }) => (
						<Button
							type="submit"
							className="w-full"
							disabled={!canSubmit || isSubmitting || !inviteReady}
						>
							{isSubmitting ? "Enviando..." : "Cadastrar"}
						</Button>
					)}
				</form.Subscribe>
			</form>

			<div className="mt-4 text-center">
				<Button variant="link" onClick={onSwitchToSignIn}>
					Já tem uma conta? Entrar
				</Button>
			</div>
		</div>
	);
}
