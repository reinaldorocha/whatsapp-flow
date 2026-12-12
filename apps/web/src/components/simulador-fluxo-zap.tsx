import { useMutation } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@whatsapp-flow/ui/components/dialog";
import { Input } from "@whatsapp-flow/ui/components/input";
import type { Edge, Node } from "@xyflow/react";
import { FlaskConical } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useActiveOrganization } from "@/components/active-organization";
import { useTRPC } from "@/utils/trpc";

/**
 * Simulador de fluxo (item 16): testa o caminho do fluxo com dados
 * fictícios, sem enviar nada de verdade e sem gravar execução.
 */

const VARIAVEIS_PADRAO: Record<string, string> = {
	nome: "Maria Exemplo",
	email: "maria@exemplo.com",
	telefone: "5586999990000",
	produto: "Produto Exemplo",
	oferta: "Oferta principal",
	valor_formatado: "R$ 197,00",
	pedido_id: "12345",
	pix_copia_e_cola: "00020126580014br.gov.bcb.pix-exemplo",
	boleto_codigo: "23793.38128 60000.000003",
	boleto_url: "https://exemplo.com/boleto.pdf",
	checkout_url: "https://exemplo.com/checkout",
	link_acesso: "https://exemplo.com/m/entrar",
};

type Resultado = {
	steps: { nodeId: string; type: string; label: string; detail: string }[];
	completed: boolean;
	warnings: string[];
};

export function SimuladorFluxoZap({
	nodes,
	edges,
	flowId,
}: {
	nodes: Node[];
	edges: Edge[];
	flowId?: string;
}) {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const [open, setOpen] = useState(false);
	const [variables, setVariables] = useState(VARIAVEIS_PADRAO);
	const [tags, setTags] = useState("");
	const [reply, setReply] = useState("");
	const [phone, setPhone] = useState("5586999990000");
	const [resultado, setResultado] = useState<Resultado | null>(null);

	const simularMut = useMutation(
		trpc.fluxoFerramentas.simular.mutationOptions({
			onSuccess: (data) => setResultado(data),
			onError: (error) => toast.error(error.message),
		}),
	);

	const [testePhone, setTestePhone] = useState("");
	const [testeConfirm, setTesteConfirm] = useState(false);
	const testarRealMut = useMutation(
		trpc.fluxoFerramentas.testarReal.mutationOptions({
			onSuccess: (data) =>
				toast.success(
					`Teste real enviado para ${data.phone} (status: ${data.status})`,
				),
			onError: (error) => toast.error(error.message),
		}),
	);

	const simular = () => {
		simularMut.mutate({
			tenantId: organization.id,
			nodes: nodes.map((node) => ({
				id: node.id,
				type: node.type ?? "",
				data: (node.data ?? {}) as Record<string, unknown>,
			})),
			edges: edges.map((edge) => ({
				source: edge.source,
				target: edge.target,
				sourceHandle: edge.sourceHandle ?? null,
			})),
			variables,
			tags: tags
				.split(",")
				.map((tag) => tag.trim())
				.filter(Boolean),
			reply,
			phone,
		});
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger
				render={<Button variant="outline" size="sm" className="h-7 text-xs" />}
			>
				<FlaskConical className="size-3.5" />
				Simular
			</DialogTrigger>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>Simular fluxo (sem enviar nada)</DialogTitle>
					<DialogDescription>
						Percorre os blocos com dados fictícios e mostra o que cada um faria,
						já com as variáveis aplicadas. Nada é enviado e nenhuma execução é
						gravada.
					</DialogDescription>
				</DialogHeader>

				<div className="grid gap-2 sm:grid-cols-2">
					{Object.entries(variables).map(([key, value]) => (
						<div key={key} className="flex flex-col gap-1 text-xs">
							<span className="text-muted-foreground">{`{{${key}}}`}</span>
							<Input
								className="h-7 text-xs"
								value={value}
								onChange={(event) =>
									setVariables({ ...variables, [key]: event.target.value })
								}
							/>
						</div>
					))}
					<div className="flex flex-col gap-1 text-xs">
						<span className="text-muted-foreground">
							Telefone fictício (vazio = só e-mail)
						</span>
						<Input
							className="h-7 text-xs"
							value={phone}
							onChange={(event) => setPhone(event.target.value)}
						/>
					</div>
					<div className="flex flex-col gap-1 text-xs">
						<span className="text-muted-foreground">
							Tags fictícias do contato (separadas por vírgula)
						</span>
						<Input
							className="h-7 text-xs"
							placeholder="pagamento-pendente-12345"
							value={tags}
							onChange={(event) => setTags(event.target.value)}
						/>
					</div>
					<div className="flex flex-col gap-1 text-xs sm:col-span-2">
						<span className="text-muted-foreground">
							Resposta fictícia do cliente (botões/aguardar resposta)
						</span>
						<Input
							className="h-7 text-xs"
							value={reply}
							onChange={(event) => setReply(event.target.value)}
						/>
					</div>
				</div>

				<Button
					size="sm"
					className="h-8 w-fit text-xs"
					disabled={simularMut.isPending}
					onClick={simular}
				>
					{simularMut.isPending ? "Simulando..." : "Simular caminho"}
				</Button>

				{flowId ? (
					<div className="flex flex-col gap-2 rounded-md border border-amber-300 p-3 text-xs">
						<span className="font-medium">
							Teste real (envia de verdade, separado da simulação)
						</span>
						<span className="text-muted-foreground">
							Envia este fluxo ativo para o número informado, com dados
							fictícios. Use um número de teste seu.
						</span>
						<Input
							className="h-7 text-xs"
							placeholder="Telefone com DDD, ex.: 86 99999-0000"
							value={testePhone}
							onChange={(event) => setTestePhone(event.target.value)}
							aria-label="Telefone para o teste real"
						/>
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={testeConfirm}
								onChange={(event) => setTesteConfirm(event.target.checked)}
							/>
							Confirmo que é meu número de teste e quero receber o envio real
						</label>
						<Button
							size="sm"
							variant="outline"
							className="h-8 w-fit text-xs"
							disabled={
								!testeConfirm || !testePhone.trim() || testarRealMut.isPending
							}
							onClick={() =>
								testarRealMut.mutate({
									tenantId: organization.id,
									flowId,
									phone: testePhone,
									confirm: true,
									variables,
								})
							}
						>
							{testarRealMut.isPending ? "Enviando..." : "Enviar teste real"}
						</Button>
					</div>
				) : null}

				{resultado && (
					<div className="flex flex-col gap-2">
						<div className="flex items-center gap-2">
							<Badge variant={resultado.completed ? "secondary" : "outline"}>
								{resultado.completed
									? "Caminho completo"
									: "Caminho interrompido"}
							</Badge>
							<span className="text-muted-foreground text-xs">
								{resultado.steps.length} bloco(s)
							</span>
						</div>
						<ol className="flex flex-col gap-1.5">
							{resultado.steps.map((step, index) => (
								<li
									key={`${step.nodeId}-${index}`}
									className="rounded-md border p-2 text-xs"
								>
									<span className="font-medium">
										{index + 1}. {step.label}
									</span>{" "}
									<span className="text-muted-foreground">({step.type})</span>
									<p className="mt-0.5 whitespace-pre-wrap">{step.detail}</p>
								</li>
							))}
						</ol>
						{resultado.warnings.map((warning) => (
							<p key={warning} className="text-amber-600 text-xs">
								⚠️ {warning}
							</p>
						))}
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
}
