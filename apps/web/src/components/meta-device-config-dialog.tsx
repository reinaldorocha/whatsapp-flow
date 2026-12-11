import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@whatsapp-flow/ui/components/dialog";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Label } from "@whatsapp-flow/ui/components/label";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useActiveOrganization } from "@/components/active-organization";
import { useTRPC } from "@/utils/trpc";

type MetaTokenMetadata = {
	source?: string | null;
	type?: string | null;
	receivedAt?: string | null;
	expiresAt?: string | null;
	lastValidatedAt?: string | null;
};

export type MetaConfigFormState = {
	phoneNumberId: string;
	businessAccountId: string;
	displayPhoneNumber: string;
	graphApiVersion: string;
	accessToken: string;
	appSecret: string;
};

export const initialMetaConfigFormState: MetaConfigFormState = {
	phoneNumberId: "",
	businessAccountId: "",
	displayPhoneNumber: "",
	graphApiVersion: "v23.0",
	accessToken: "",
	appSecret: "",
};

export function toMetaConfigPayload(form: MetaConfigFormState) {
	return {
		phoneNumberId: form.phoneNumberId.trim(),
		businessAccountId: form.businessAccountId.trim() || undefined,
		displayPhoneNumber: form.displayPhoneNumber.trim() || undefined,
		accessToken: form.accessToken.trim() || undefined,
		appSecret: form.appSecret.trim() || undefined,
		graphApiVersion: form.graphApiVersion.trim() || undefined,
	};
}

function formatMetaTokenDate(value?: string | null) {
	return value ? new Date(value).toLocaleString("pt-BR") : "—";
}

function MetaTokenInfo({
	label,
	value,
}: {
	label: string;
	value?: string | null;
}) {
	return (
		<div className="min-w-0">
			<p className="text-muted-foreground uppercase tracking-wide">{label}</p>
			<p className="truncate font-medium">{value || "—"}</p>
		</div>
	);
}

export function MetaConfigFields({
	form,
	onChange,
	mode,
	hasAccessToken,
	hasAppSecret,
	tokenMetadata,
}: {
	form: MetaConfigFormState;
	onChange: (form: MetaConfigFormState) => void;
	mode: "create" | "edit";
	hasAccessToken?: boolean;
	hasAppSecret?: boolean;
	tokenMetadata?: MetaTokenMetadata | null;
}) {
	const webhookUrl = `${import.meta.env.VITE_SERVER_URL}/api/whatsapp/meta/webhook`;
	const update = (patch: Partial<MetaConfigFormState>) =>
		onChange({ ...form, ...patch });

	return (
		<div className="space-y-4 rounded-lg border bg-muted/30 p-3">
			<div className="space-y-1 text-xs">
				<p className="font-medium">URL de callback do webhook</p>
				<p className="break-all font-mono text-muted-foreground">
					{webhookUrl}
				</p>
				<p className="text-muted-foreground">
					Use o <span className="font-mono">META_WEBHOOK_VERIFY_TOKEN</span> do
					servidor como token de verificação da Meta.
				</p>
			</div>

			{mode === "edit" && (
				<div className="space-y-2 text-xs">
					<div className="flex flex-wrap gap-2">
						<Badge variant={hasAccessToken ? "secondary" : "destructive"}>
							{hasAccessToken
								? "Token de acesso salvo"
								: "Token de acesso faltando"}
						</Badge>
						<Badge variant={hasAppSecret ? "secondary" : "outline"}>
							{hasAppSecret
								? "Segredo do app salvo"
								: "Usando o segredo do app do servidor"}
						</Badge>
					</div>
					{tokenMetadata && (
						<div className="grid gap-1 rounded-md border bg-background p-2 text-[10px] md:grid-cols-2">
							<MetaTokenInfo
								label="Origem do token"
								value={tokenMetadata.source}
							/>
							<MetaTokenInfo label="Tipo do token" value={tokenMetadata.type} />
							<MetaTokenInfo
								label="Recebido em"
								value={formatMetaTokenDate(tokenMetadata.receivedAt)}
							/>
							<MetaTokenInfo
								label="Expira em"
								value={formatMetaTokenDate(tokenMetadata.expiresAt)}
							/>
							<MetaTokenInfo
								label="Última validação"
								value={formatMetaTokenDate(tokenMetadata.lastValidatedAt)}
							/>
						</div>
					)}
				</div>
			)}

			<div className="grid gap-3 md:grid-cols-2">
				<div className="space-y-2">
					<Label htmlFor="meta-phone-number-id">ID do número de telefone</Label>
					<Input
						id="meta-phone-number-id"
						value={form.phoneNumberId}
						onChange={(e) => update({ phoneNumberId: e.target.value })}
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor="meta-business-account-id">WABA ID</Label>
					<Input
						id="meta-business-account-id"
						value={form.businessAccountId}
						onChange={(e) => update({ businessAccountId: e.target.value })}
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor="meta-display-phone-number">
						Telefone de exibição
					</Label>
					<Input
						id="meta-display-phone-number"
						value={form.displayPhoneNumber}
						onChange={(e) => update({ displayPhoneNumber: e.target.value })}
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor="meta-graph-api-version">Versão da Graph API</Label>
					<Input
						id="meta-graph-api-version"
						value={form.graphApiVersion}
						onChange={(e) => update({ graphApiVersion: e.target.value })}
					/>
				</div>
			</div>

			<div className="space-y-2">
				<Label htmlFor="meta-access-token">Token de acesso</Label>
				<Input
					id="meta-access-token"
					type="password"
					placeholder={
						mode === "edit"
							? "Deixe em branco para manter o token atual"
							: undefined
					}
					value={form.accessToken}
					onChange={(e) => update({ accessToken: e.target.value })}
				/>
			</div>
			<div className="space-y-2">
				<Label htmlFor="meta-app-secret">Segredo do app</Label>
				<Input
					id="meta-app-secret"
					type="password"
					placeholder={
						mode === "edit"
							? "Deixe em branco para manter o segredo atual"
							: undefined
					}
					value={form.appSecret}
					onChange={(e) => update({ appSecret: e.target.value })}
				/>
				<p className="text-muted-foreground text-xs">
					Deixe em branco apenas quando o servidor tiver um segredo global do
					app da Meta ou um segredo já estiver salvo.
				</p>
			</div>
		</div>
	);
}

export function MetaDeviceConfigDialog({
	deviceId,
	open,
	onOpenChange,
	onSaved,
}: {
	deviceId: string | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onSaved: () => void;
}) {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const [form, setForm] = useState(initialMetaConfigFormState);
	const config = useQuery({
		...trpc.device.getMetaConfig.queryOptions({
			id: deviceId ?? "",
			tenantId: organization.id,
		}),
		enabled: open && Boolean(deviceId),
	});
	const configure = useMutation(
		trpc.device.configureMeta.mutationOptions({
			onSuccess: () => {
				toast.success("Configuração da Meta atualizada");
				onSaved();
				onOpenChange(false);
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	useEffect(() => {
		if (!open) {
			setForm(initialMetaConfigFormState);
			return;
		}
		if (!config.data) return;

		setForm({
			phoneNumberId: config.data.phoneNumberId ?? "",
			businessAccountId: config.data.businessAccountId ?? "",
			displayPhoneNumber: config.data.displayPhoneNumber ?? "",
			graphApiVersion:
				getGraphApiVersion(config.data.providerConfig) ?? "v23.0",
			accessToken: "",
			appSecret: "",
		});
	}, [config.data, open]);

	const canSubmit = Boolean(
		deviceId &&
			form.phoneNumberId.trim() &&
			(form.accessToken.trim() || config.data?.hasAccessToken),
	);

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>Configurar a API da Meta Cloud</DialogTitle>
					<DialogDescription>
						Atualize os campos seguros da conexão com a Meta. Os campos secretos
						ficam em branco a menos que você queira trocá-los.
					</DialogDescription>
				</DialogHeader>

				<MetaConfigFields
					form={form}
					onChange={setForm}
					mode="edit"
					hasAccessToken={config.data?.hasAccessToken}
					hasAppSecret={config.data?.hasAppSecret}
					tokenMetadata={config.data?.tokenMetadata}
				/>

				<DialogFooter>
					<Button variant="outline" onClick={() => onOpenChange(false)}>
						Cancelar
					</Button>
					<Button
						disabled={!canSubmit || configure.isPending || config.isLoading}
						onClick={() => {
							if (!deviceId) return;
							configure.mutate({
								id: deviceId,
								tenantId: organization.id,
								...toMetaConfigPayload(form),
							});
						}}
					>
						{configure.isPending ? "Salvando..." : "Salvar"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function getGraphApiVersion(value: unknown) {
	if (!value || typeof value !== "object") return null;
	const graphApiVersion = (value as { graphApiVersion?: unknown })
		.graphApiVersion;
	return typeof graphApiVersion === "string" ? graphApiVersion : null;
}
