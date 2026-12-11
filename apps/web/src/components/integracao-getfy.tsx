import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import {
	NativeSelect,
	NativeSelectOption,
} from "@whatsapp-flow/ui/components/native-select";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { useTRPC } from "@/utils/trpc";

const STATUS_LABELS: Record<string, string> = {
	recebido: "Recebido",
	fluxo_disparado: "Fluxo disparado",
	sem_mapeamento: "Sem fluxo mapeado",
	sem_telefone: "Sem telefone",
	erro: "Erro",
};

/**
 * Seção "Integração Getfy" da tela de Webhooks: URL para cadastrar no
 * painel do Getfy, mapeamento evento → fluxo e últimos eventos recebidos.
 */
export function IntegracaoGetfy({
	tenantId,
	flows,
}: {
	tenantId: string;
	flows: { id: string; name: string; status: string }[];
}) {
	const trpc = useTRPC();
	const { data: mappings = [], refetch: refetchMappings } = useSuspenseQuery(
		trpc.getfy.listMappings.queryOptions({ tenantId }),
	);
	const { data: recentEvents = [] } = useSuspenseQuery(
		trpc.getfy.recentEvents.queryOptions({ tenantId, limit: 10 }),
	);

	const setMappingMut = useMutation(
		trpc.getfy.setMapping.mutationOptions({
			onSuccess: () => {
				toast.success("Mapeamento do Getfy atualizado");
				refetchMappings();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const endpointPath = `/api/integracoes/getfy/${tenantId}/webhook`;
	const endpointUrl =
		typeof window !== "undefined"
			? `${window.location.origin}${endpointPath}`
			: endpointPath;

	return (
		<section className="flex flex-col gap-3 rounded-lg border p-4">
			<div>
				<h2 className="font-semibold text-sm">Integração Getfy (checkout)</h2>
				<p className="text-muted-foreground text-xs">
					Cadastre a URL abaixo no painel do Getfy (Integrações → Webhooks),
					marque os eventos desejados e escolha aqui qual fluxo cada evento
					dispara. Se o webhook do Getfy tiver token, ele deve ser o mesmo valor
					da variável GETFY_WEBHOOK_TOKEN do servidor. Variáveis nos blocos:{" "}
					{"{{orderId}}"}, {"{{nome}}"}, {"{{email}}"}, {"{{telefone}}"},{" "}
					{"{{produto}}"}, {"{{valor_formatado}}"}, {"{{pix_copia_e_cola}}"}.
				</p>
			</div>
			<div className="flex items-center gap-2">
				<Input readOnly value={endpointUrl} className="h-8 text-xs" />
				<Button
					size="sm"
					variant="outline"
					className="h-8 gap-1.5 text-xs"
					onClick={() => {
						void navigator.clipboard?.writeText(endpointUrl);
						toast.success("URL do webhook copiada");
					}}
				>
					<Copy className="size-3.5" />
					Copiar
				</Button>
			</div>
			<p className="text-[11px] text-muted-foreground">
				Se o servidor do CRM ficar em outro domínio, troque só o domínio da URL,
				mantendo o caminho {endpointPath}.
			</p>

			<div className="grid gap-2 sm:grid-cols-2">
				{mappings.map((mapping) => (
					<div
						key={mapping.event}
						className="flex items-center justify-between gap-2"
					>
						<span className="text-xs">
							{mapping.label}{" "}
							<span className="text-muted-foreground">({mapping.event})</span>
							{mapping.flowId && mapping.flowStatus !== "active" ? (
								<Badge variant="secondary" className="ml-1 h-4 px-1 text-[9px]">
									fluxo não ativo
								</Badge>
							) : null}
						</span>
						<NativeSelect
							aria-label={`Fluxo para o evento ${mapping.label}`}
							className="h-8 w-52 text-xs"
							value={mapping.flowId ?? ""}
							disabled={setMappingMut.isPending}
							onChange={(event) =>
								setMappingMut.mutate({
									tenantId,
									event: mapping.event,
									flowId: event.target.value || null,
								})
							}
						>
							<NativeSelectOption value="">Nenhum fluxo</NativeSelectOption>
							{flows.map((flow) => (
								<NativeSelectOption key={flow.id} value={flow.id}>
									{flow.name}
									{flow.status !== "active"
										? ` (${flow.status === "draft" ? "rascunho" : flow.status === "paused" ? "pausado" : flow.status})`
										: ""}
								</NativeSelectOption>
							))}
						</NativeSelect>
					</div>
				))}
			</div>

			{recentEvents.length > 0 ? (
				<div className="flex flex-col gap-1">
					<h3 className="font-medium text-xs">Últimos eventos recebidos</h3>
					{recentEvents.map((event) => (
						<div
							key={event.id}
							className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground"
						>
							<span>{new Date(event.createdAt).toLocaleString("pt-BR")}</span>
							<Badge variant="outline" className="h-4 px-1 text-[9px]">
								{event.event}
							</Badge>
							<span>pedido {event.orderId ?? "—"}</span>
							<span>{event.contactPhone ?? event.contactEmail ?? ""}</span>
							<span>
								{STATUS_LABELS[event.status] ?? event.status}
								{event.flowName ? ` · ${event.flowName}` : ""}
								{event.attempts > 1 ? ` · ${event.attempts} entregas` : ""}
							</span>
						</div>
					))}
				</div>
			) : (
				<p className="text-[11px] text-muted-foreground">
					Nenhum evento do Getfy recebido ainda.
				</p>
			)}
		</section>
	);
}
