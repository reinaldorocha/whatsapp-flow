import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import {
	NativeSelect,
	NativeSelectOption,
} from "@whatsapp-flow/ui/components/native-select";
import { Copy, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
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

	// Regras adicionais com filtro por produto/oferta (item 13).
	const { data: rules = [], refetch: refetchRules } = useSuspenseQuery(
		trpc.getfy.listRules.queryOptions({ tenantId }),
	);
	const addRuleMut = useMutation(
		trpc.getfy.addRule.mutationOptions({
			onSuccess: () => {
				toast.success("Regra do Getfy adicionada");
				refetchRules();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const removeRuleMut = useMutation(
		trpc.getfy.removeRule.mutationOptions({
			onSuccess: () => {
				toast.success("Regra do Getfy removida");
				refetchRules();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const [novaRegra, setNovaRegra] = useState({
		event: "pix_gerado" as (typeof mappings)[number]["event"],
		flowId: "",
		productNameContains: "",
		offerNameContains: "",
		productId: "",
		offerId: "",
		priority: "0",
	});
	const regrasFiltradas = rules.filter(
		(rule) =>
			rule.productId ||
			rule.offerId ||
			rule.productNameContains ||
			rule.offerNameContains,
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
					{"{{produto}}"}, {"{{valor_formatado}}"}, {"{{pix_copia_e_cola}}"},{" "}
					{"{{checkout_url}}"} e {"{{link_acesso}}"} (envio de acesso, sem
					senha). Carrinho abandonado sem telefone dispara o fluxo só por
					e-mail.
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

			<div className="flex flex-col gap-2 rounded-md border border-dashed p-3">
				<div>
					<h3 className="font-medium text-xs">
						Regras por produto/oferta (vários fluxos por evento)
					</h3>
					<p className="text-[11px] text-muted-foreground">
						Além do fluxo geral de cada evento acima, adicione regras que só
						disparam para um produto/oferta específico. Todas as regras que
						casarem disparam (maior prioridade primeiro).
					</p>
				</div>
				{regrasFiltradas.map((rule) => (
					<div
						key={rule.id}
						className="flex flex-wrap items-center gap-2 text-[11px]"
					>
						<Badge variant="outline" className="h-4 px-1 text-[9px]">
							{rule.event}
						</Badge>
						<span>
							→ {rule.flowName}
							{rule.productNameContains
								? ` · produto contém "${rule.productNameContains}"`
								: ""}
							{rule.offerNameContains
								? ` · oferta contém "${rule.offerNameContains}"`
								: ""}
							{rule.productId ? ` · produto ${rule.productId}` : ""}
							{rule.offerId ? ` · oferta ${rule.offerId}` : ""}
							{rule.priority !== 0 ? ` · prioridade ${rule.priority}` : ""}
						</span>
						<Button
							size="sm"
							variant="ghost"
							className="h-6 px-1 text-[11px] text-destructive"
							disabled={removeRuleMut.isPending}
							onClick={() =>
								removeRuleMut.mutate({ tenantId, ruleId: rule.id })
							}
						>
							<Trash2 className="size-3" /> Remover
						</Button>
					</div>
				))}
				<div className="flex flex-wrap items-center gap-2">
					<NativeSelect
						aria-label="Evento da nova regra"
						className="h-8 w-44 text-xs"
						value={novaRegra.event}
						onChange={(event) =>
							setNovaRegra({
								...novaRegra,
								event: event.target.value as typeof novaRegra.event,
							})
						}
					>
						{mappings.map((mapping) => (
							<NativeSelectOption key={mapping.event} value={mapping.event}>
								{mapping.label}
							</NativeSelectOption>
						))}
					</NativeSelect>
					<NativeSelect
						aria-label="Fluxo da nova regra"
						className="h-8 w-44 text-xs"
						value={novaRegra.flowId}
						onChange={(event) =>
							setNovaRegra({ ...novaRegra, flowId: event.target.value })
						}
					>
						<NativeSelectOption value="">Escolha o fluxo</NativeSelectOption>
						{flows.map((flow) => (
							<NativeSelectOption key={flow.id} value={flow.id}>
								{flow.name}
							</NativeSelectOption>
						))}
					</NativeSelect>
					<Input
						className="h-8 w-40 text-xs"
						placeholder="Produto contém..."
						value={novaRegra.productNameContains}
						onChange={(event) =>
							setNovaRegra({
								...novaRegra,
								productNameContains: event.target.value,
							})
						}
					/>
					<Input
						className="h-8 w-40 text-xs"
						placeholder="Oferta contém..."
						value={novaRegra.offerNameContains}
						onChange={(event) =>
							setNovaRegra({
								...novaRegra,
								offerNameContains: event.target.value,
							})
						}
					/>
					<Input
						className="h-8 w-32 text-xs"
						placeholder="ID do produto"
						value={novaRegra.productId}
						onChange={(event) =>
							setNovaRegra({ ...novaRegra, productId: event.target.value })
						}
					/>
					<Input
						className="h-8 w-28 text-xs"
						placeholder="ID da oferta"
						value={novaRegra.offerId}
						onChange={(event) =>
							setNovaRegra({ ...novaRegra, offerId: event.target.value })
						}
					/>
					<Input
						className="h-8 w-24 text-xs"
						placeholder="Prioridade"
						inputMode="numeric"
						value={novaRegra.priority}
						onChange={(event) =>
							setNovaRegra({ ...novaRegra, priority: event.target.value })
						}
					/>
					<Button
						size="sm"
						className="h-8 gap-1 text-xs"
						disabled={!novaRegra.flowId || addRuleMut.isPending}
						onClick={() =>
							addRuleMut.mutate({
								tenantId,
								event: novaRegra.event,
								flowId: novaRegra.flowId,
								productNameContains:
									novaRegra.productNameContains.trim() || undefined,
								offerNameContains:
									novaRegra.offerNameContains.trim() || undefined,
								productId: novaRegra.productId.trim() || undefined,
								offerId: novaRegra.offerId.trim() || undefined,
								priority: Number(novaRegra.priority) || 0,
							})
						}
					>
						<Plus className="size-3.5" /> Adicionar regra
					</Button>
				</div>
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
