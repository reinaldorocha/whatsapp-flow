import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Checkbox } from "@whatsapp-flow/ui/components/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@whatsapp-flow/ui/components/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@whatsapp-flow/ui/components/dropdown-menu";
import { Input } from "@whatsapp-flow/ui/components/input";
import {
	Edit3,
	Globe,
	MoreHorizontal,
	Plus,
	RefreshCw,
	Trash2,
	Webhook as WebhookIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useActiveOrganization } from "@/components/active-organization";
import { DataTable } from "@/components/data-table";
import { IntegracaoGetfy } from "@/components/integracao-getfy";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute("/dashboard/$organizationSlug/webhooks")({
	component: WebhooksPage,
});

const webhookEventOptions = [
	{
		value: "message.received",
		label: "Mensagem recebida",
		description:
			"Mensagens recebidas do WhatsApp dos dispositivos selecionados.",
	},
	{
		value: "device.status_changed",
		label: "Status do dispositivo alterado",
		description: "Conexões, desconexões e mudanças de status.",
	},
	{
		value: "flow.execution.started",
		label: "Execução do fluxo iniciada",
		description: "Um fluxo começa a processar um contato.",
	},
	{
		value: "flow.execution.completed",
		label: "Execução do fluxo concluída",
		description: "Um fluxo termina com sucesso.",
	},
	{
		value: "flow.execution.failed",
		label: "Execução do fluxo falhou",
		description: "Uma execução de fluxo falha.",
	},
	{
		value: "flow.session.waiting",
		label: "Sessão do fluxo aguardando",
		description: "Um fluxo aguarda a resposta do usuário.",
	},
	{
		value: "flow.session.resumed",
		label: "Sessão do fluxo retomada",
		description: "Um fluxo aguardando retoma após uma resposta.",
	},
	{
		value: "flow.session.expired",
		label: "Sessão do fluxo expirada",
		description: "Uma sessão aguardando expira.",
	},
] as const;

type WebhookEvent = (typeof webhookEventOptions)[number]["value"];
type WebhookEventSelection = "*" | WebhookEvent;

type WebhookFormState = {
	id: string | null;
	name: string;
	url: string;
	isActive: boolean;
	subscribedEvents: WebhookEventSelection[];
	deviceIds: string[];
	flowIds: string[];
};

const emptyForm: WebhookFormState = {
	id: null,
	name: "",
	url: "",
	isActive: true,
	subscribedEvents: ["*"],
	deviceIds: [],
	flowIds: [],
};

const eventValues = new Set<string>(
	webhookEventOptions.map((option) => option.value),
);
const eventLabels = Object.fromEntries(
	webhookEventOptions.map((option) => [option.value, option.label]),
) as Record<WebhookEvent, string>;

function getStringArray(value: unknown) {
	return Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [];
}

function normalizeEventSelection(value: unknown): WebhookEventSelection[] {
	const events = getStringArray(value);
	if (events.length === 0 || events.includes("*")) return ["*"];
	const valid = events.filter((event): event is WebhookEvent =>
		eventValues.has(event),
	);
	return valid.length > 0 ? valid : ["*"];
}

function summarizeEvents(value: unknown) {
	const events = normalizeEventSelection(value);
	if (events.includes("*")) return "Todos os eventos";
	if (events.length === 1) return eventLabels[events[0] as WebhookEvent];
	return `${events.length} eventos`;
}

function summarizeSelection(
	ids: string[],
	labels: Map<string, string>,
	allLabel: string,
) {
	if (ids.length === 0) return allLabel;
	if (ids.length === 1) return labels.get(ids[0] ?? "") ?? ids[0];
	return `${ids.length} selecionados`;
}

function WebhooksPage() {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const [dialogOpen, setDialogOpen] = useState(false);
	const [form, setForm] = useState<WebhookFormState>(emptyForm);

	const { data: webhooks = [], refetch } = useSuspenseQuery(
		trpc.webhook.listEndpoints.queryOptions(),
	);
	const { data: devices = [] } = useSuspenseQuery(
		trpc.device.list.queryOptions({ tenantId: organization.id }),
	);
	const { data: flows = [] } = useSuspenseQuery(
		trpc.flow.list.queryOptions({ tenantId: organization.id }),
	);

	const deviceLabels = useMemo(
		() =>
			new Map(
				devices.map((device) => [
					device.id,
					device.phoneNumber
						? `${device.name} · ${device.phoneNumber}`
						: device.name,
				]),
			),
		[devices],
	);
	const flowLabels = useMemo(
		() => new Map(flows.map((flow) => [flow.id, flow.name])),
		[flows],
	);

	const resetForm = () => setForm(emptyForm);
	const openCreateDialog = () => {
		resetForm();
		setDialogOpen(true);
	};
	const openEditDialog = (row: (typeof webhooks)[0]) => {
		setForm({
			id: row.id,
			name: row.name,
			url: row.url,
			isActive: row.isActive,
			subscribedEvents: normalizeEventSelection(row.subscribedEvents),
			deviceIds: getStringArray(row.deviceIds),
			flowIds: getStringArray(row.flowIds),
		});
		setDialogOpen(true);
	};

	const createMut = useMutation(
		trpc.webhook.createEndpoint.mutationOptions({
			onSuccess: () => {
				setDialogOpen(false);
				resetForm();
				toast.success("Webhook salvo. Comece a escutar os eventos!");
				refetch();
			},
			onError: (e) => toast.error(e.message ?? "Falha ao adicionar o webhook"),
		}),
	);

	const updateMut = useMutation(
		trpc.webhook.updateEndpoint.mutationOptions({
			onSuccess: () => {
				setDialogOpen(false);
				resetForm();
				toast.success("Webhook atualizado");
				refetch();
			},
			onError: (e) => toast.error(e.message ?? "Falha ao atualizar o webhook"),
		}),
	);

	const deleteMut = useMutation(
		trpc.webhook.deleteEndpoint.mutationOptions({
			onSuccess: () => {
				toast.success("Webhook excluído");
				refetch();
			},
			onError: (e) => toast.error(e.message ?? "Falha ao excluir o webhook"),
		}),
	);

	const rollSecretMut = useMutation(
		trpc.webhook.regenerateSecret.mutationOptions({
			onSuccess: (data) => {
				toast.success("Segredo regenerado!");
				refetch();
				alert(
					`Novo segredo gerado:\n\n${data.secret}\n\nAtualize a configuração do seu servidor.`,
				);
			},
			onError: (e) => toast.error(e.message ?? "Falha ao regenerar o segredo"),
		}),
	);

	const isSaving = createMut.isPending || updateMut.isPending;
	const canSave = !!form.url.trim() && form.subscribedEvents.length > 0;

	const toggleEvent = (value: WebhookEvent) => {
		setForm((current) => {
			const selected = current.subscribedEvents.includes(value);
			const next = selected
				? current.subscribedEvents.filter(
						(event) => event !== value && event !== "*",
					)
				: [...current.subscribedEvents.filter((event) => event !== "*"), value];
			return { ...current, subscribedEvents: next };
		});
	};

	const toggleId = (field: "deviceIds" | "flowIds", id: string) => {
		setForm((current) => {
			const selected = current[field].includes(id);
			return {
				...current,
				[field]: selected
					? current[field].filter((item) => item !== id)
					: [...current[field], id],
			};
		});
	};

	const saveWebhook = () => {
		const payload = {
			name: form.name.trim() || `Endpoint ${webhooks.length + 1}`,
			url: form.url.trim(),
			isActive: form.isActive,
			subscribedEvents: form.subscribedEvents,
			deviceIds: form.deviceIds,
			flowIds: form.flowIds,
		};

		if (form.id) {
			updateMut.mutate({ id: form.id, ...payload });
			return;
		}

		createMut.mutate(payload);
	};

	const columns = [
		{
			key: "name",
			header: "Nome",
			cell: (row: (typeof webhooks)[0]) => (
				<span className="cursor-pointer truncate font-medium text-foreground text-xs underline decoration-border decoration-dotted underline-offset-4">
					{row.name}
				</span>
			),
		},
		{
			key: "url",
			header: "URL de destino",
			cell: (row: (typeof webhooks)[0]) => (
				<span className="block max-w-xs truncate font-mono text-xs">
					{row.url}
				</span>
			),
		},
		{
			key: "events",
			header: "Eventos",
			cell: (row: (typeof webhooks)[0]) => (
				<Badge variant="outline" className="h-4 px-1 text-[9px]">
					{summarizeEvents(row.subscribedEvents)}
				</Badge>
			),
		},
		{
			key: "devices",
			header: "Dispositivos",
			cell: (row: (typeof webhooks)[0]) => (
				<Badge variant="outline" className="h-4 gap-1 px-1 text-[9px]">
					<Globe className="mr-0.5 h-2.5 w-2.5 text-muted-foreground" />
					{summarizeSelection(
						getStringArray(row.deviceIds),
						deviceLabels,
						"Todos os dispositivos",
					)}
				</Badge>
			),
		},
		{
			key: "flows",
			header: "Fluxos",
			cell: (row: (typeof webhooks)[0]) => (
				<Badge variant="outline" className="h-4 px-1 text-[9px]">
					{summarizeSelection(
						getStringArray(row.flowIds),
						flowLabels,
						"Todos os fluxos",
					)}
				</Badge>
			),
		},
		{
			key: "isActive",
			header: "Status",
			cell: (row: (typeof webhooks)[0]) => (
				<Badge
					variant={row.isActive ? "default" : "secondary"}
					className="h-4 px-1 text-[9px]"
				>
					{row.isActive ? "Ativo" : "Desativado"}
				</Badge>
			),
		},
		{
			key: "actions",
			header: "",
			cell: (row: (typeof webhooks)[0]) => (
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button variant="ghost" size="icon-xs" className="size-6" />
						}
					>
						<MoreHorizontal className="size-3.5" />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						<DropdownMenuItem onClick={() => openEditDialog(row)}>
							<Edit3 className="mr-2 size-3.5" />
							Editar
						</DropdownMenuItem>
						<DropdownMenuItem
							onClick={() => rollSecretMut.mutate({ id: row.id })}
						>
							<RefreshCw className="mr-2 size-3.5" />
							Regenerar segredo
						</DropdownMenuItem>
						<DropdownMenuItem
							className="text-destructive"
							onClick={() => {
								if (
									confirm(
										"Tem certeza de que quer excluir este endpoint de webhook?",
									)
								) {
									deleteMut.mutate({ id: row.id });
								}
							}}
						>
							<Trash2 className="mr-2 size-3.5" />
							Excluir
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			),
		},
	];

	return (
		<div className="flex flex-col gap-4 p-4">
			<div className="flex items-center justify-between">
				<div>
					<h1 className="font-semibold text-base">Webhooks</h1>
					<p className="text-muted-foreground text-xs">
						{webhooks.length} endpoints de saída · eventos do WhatsApp e dos
						fluxos para o seu servidor
					</p>
				</div>
				<Dialog
					open={dialogOpen}
					onOpenChange={(open) => {
						setDialogOpen(open);
						if (!open) resetForm();
					}}
				>
					<DialogTrigger
						render={<Button size="sm" className="h-7 gap-1.5 text-xs" />}
						onClick={openCreateDialog}
					>
						<Plus className="size-3.5" />
						Novo endpoint
					</DialogTrigger>
					<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
						<DialogHeader>
							<DialogTitle>
								{form.id ? "Editar webhook" : "Criar webhook"}
							</DialogTitle>
							<DialogDescription>
								Configure um endpoint HTTP ou HTTPS e escolha quais
								dispositivos, eventos e fluxos devem enviar as requisições POST.
							</DialogDescription>
						</DialogHeader>
						<div className="flex flex-col gap-4">
							<div className="grid gap-3 sm:grid-cols-2">
								<div className="flex flex-col gap-1">
									<label className="font-medium text-xs" htmlFor="wh-name">
										Nome do endpoint
									</label>
									<Input
										id="wh-name"
										placeholder="Backend de produção"
										value={form.name}
										onChange={(e) =>
											setForm((current) => ({
												...current,
												name: e.target.value,
											}))
										}
									/>
								</div>
								<div className="flex flex-col gap-1">
									<label className="font-medium text-xs" htmlFor="wh-url">
										URL do payload *
									</label>
									<Input
										id="wh-url"
										placeholder="https://api.seudominio.com/webhook/wa"
										value={form.url}
										onChange={(e) =>
											setForm((current) => ({
												...current,
												url: e.target.value,
											}))
										}
									/>
								</div>
							</div>

							<div className="flex items-center gap-2 rounded-md border bg-muted/20 p-2 text-xs">
								<Checkbox
									checked={form.isActive}
									onCheckedChange={(checked) =>
										setForm((current) => ({
											...current,
											isActive: checked === true,
										}))
									}
								/>
								<span>Endpoint ativo</span>
							</div>

							<div className="space-y-2">
								<div>
									<p className="font-medium text-xs">Eventos</p>
									<p className="text-[10px] text-muted-foreground">
										Escolha quais tipos de evento este endpoint recebe.
									</p>
								</div>
								<div className="grid gap-2 rounded-md border p-2 sm:grid-cols-2">
									<div className="flex items-start gap-2 rounded-md p-1.5 text-xs hover:bg-muted/50">
										<Checkbox
											aria-label="Todos os eventos"
											checked={form.subscribedEvents.includes("*")}
											onCheckedChange={(checked) =>
												setForm((current) => ({
													...current,
													subscribedEvents: checked === true ? ["*"] : [],
												}))
											}
										/>
										<span>
											<span className="block font-medium">
												Todos os eventos
											</span>
											<span className="text-[10px] text-muted-foreground">
												Receba todos os eventos de webhook suportados.
											</span>
										</span>
									</div>
									{webhookEventOptions.map((option) => (
										<div
											key={option.value}
											className="flex items-start gap-2 rounded-md p-1.5 text-xs hover:bg-muted/50"
										>
											<Checkbox
												aria-label={option.label}
												checked={form.subscribedEvents.includes(option.value)}
												onCheckedChange={() => toggleEvent(option.value)}
											/>
											<span>
												<span className="block font-medium">
													{option.label}
												</span>
												<span className="text-[10px] text-muted-foreground">
													{option.description}
												</span>
											</span>
										</div>
									))}
								</div>
							</div>

							<div className="grid gap-4 sm:grid-cols-2">
								<div className="space-y-2">
									<div>
										<p className="font-medium text-xs">Dispositivos</p>
										<p className="text-[10px] text-muted-foreground">
											Nenhuma seleção significa todos os dispositivos.
										</p>
									</div>
									<div className="max-h-52 space-y-1 overflow-y-auto rounded-md border p-2">
										{devices.length === 0 ? (
											<p className="p-2 text-muted-foreground text-xs">
												Nenhum dispositivo ainda.
											</p>
										) : (
											devices.map((device) => (
												<div
													key={device.id}
													className="flex items-start gap-2 rounded-md p-1.5 text-xs hover:bg-muted/50"
												>
													<Checkbox
														aria-label={`Selecionar o dispositivo ${device.name}`}
														checked={form.deviceIds.includes(device.id)}
														onCheckedChange={() =>
															toggleId("deviceIds", device.id)
														}
													/>
													<span className="min-w-0">
														<span className="block truncate font-medium">
															{device.name}
														</span>
														<span className="block truncate text-[10px] text-muted-foreground">
															{device.phoneNumber ??
																(device.status === "connected"
																	? "Conectado"
																	: device.status === "connecting"
																		? "Conectando"
																		: device.status === "disconnected"
																			? "Desconectado"
																			: device.status)}
														</span>
													</span>
												</div>
											))
										)}
									</div>
								</div>

								<div className="space-y-2">
									<div>
										<p className="font-medium text-xs">Fluxos</p>
										<p className="text-[10px] text-muted-foreground">
											Nenhuma seleção significa todos os fluxos. A seleção de
											fluxos só se aplica aos eventos de fluxo.
										</p>
									</div>
									<div className="max-h-52 space-y-1 overflow-y-auto rounded-md border p-2">
										{flows.length === 0 ? (
											<p className="p-2 text-muted-foreground text-xs">
												Nenhum fluxo ainda.
											</p>
										) : (
											flows.map((flow) => (
												<div
													key={flow.id}
													className="flex items-start gap-2 rounded-md p-1.5 text-xs hover:bg-muted/50"
												>
													<Checkbox
														aria-label={`Selecionar o fluxo ${flow.name}`}
														checked={form.flowIds.includes(flow.id)}
														onCheckedChange={() => toggleId("flowIds", flow.id)}
													/>
													<span className="min-w-0">
														<span className="block truncate font-medium">
															{flow.name}
														</span>
														<span className="block truncate text-[10px] text-muted-foreground">
															{flow.deviceName ??
																(flow.status === "active"
																	? "Ativo"
																	: flow.status === "draft"
																		? "Rascunho"
																		: flow.status === "paused"
																			? "Pausado"
																			: flow.status)}
														</span>
													</span>
												</div>
											))
										)}
									</div>
								</div>
							</div>

							<div className="mt-1 rounded-md border bg-muted/20 p-2">
								<p className="text-[10px] text-muted-foreground leading-relaxed">
									As requisições são protegidas por uma assinatura HMAC-SHA256
									gerada com um segredo único. A entrega usa espera exponencial
									e falha após o máximo de tentativas.
								</p>
							</div>
						</div>
						<DialogFooter>
							<Button
								variant="outline"
								size="sm"
								onClick={() => setDialogOpen(false)}
							>
								Cancelar
							</Button>
							<Button
								size="sm"
								disabled={!canSave || isSaving}
								onClick={saveWebhook}
							>
								{isSaving
									? "Salvando..."
									: form.id
										? "Salvar alterações"
										: "Criar webhook"}
							</Button>
						</DialogFooter>
					</DialogContent>
				</Dialog>
			</div>

			<IntegracaoGetfy tenantId={organization.id} flows={flows} />

			{webhooks.length === 0 ? (
				<div className="flex flex-col items-center gap-3 rounded-lg border border-dashed bg-muted/10 py-16 text-muted-foreground">
					<WebhookIcon className="size-8 opacity-30" />
					<div className="text-center">
						<p className="mb-1 font-medium text-foreground/80 text-sm">
							Escute os eventos
						</p>
						<p className="mx-auto max-w-sm text-xs">
							Webhooks são endpoints HTTP que recebem eventos quando algo
							acontece, como mensagens recebidas, mudanças de dispositivo ou
							atualizações do ciclo de vida dos fluxos.
						</p>
					</div>
					<Button
						size="sm"
						variant="secondary"
						className="mt-2 text-xs"
						onClick={openCreateDialog}
					>
						Adicionar sua primeira URL
					</Button>
				</div>
			) : (
				<div className="max-w-full overflow-x-auto rounded-md border text-sm">
					<DataTable
						data={webhooks}
						columns={columns}
						getRowKey={(row) => row.id}
					/>
				</div>
			)}
		</div>
	);
}
