import { useMutation } from "@tanstack/react-query";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@whatsapp-flow/ui/components/dialog";
import { LayoutTemplate } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useActiveOrganization } from "@/components/active-organization";
import { useTRPC } from "@/utils/trpc";

/**
 * Modelos prontos de fluxo (item 16, adaptados dos templates do ZapRei):
 * recuperação de Pix, carrinho abandonado, entrega de acesso (sem senha),
 * pós-venda e aviso de venda. Criam um fluxo em rascunho já montado;
 * depois é só revisar, publicar num dispositivo e mapear o evento na
 * integração Getfy (tela de Webhooks).
 */

type ModeloNode = {
	id: string;
	type: string;
	position: { x: number; y: number };
	deletable?: boolean;
	data: Record<string, unknown>;
};

type ModeloEdge = {
	id: string;
	source: string;
	target: string;
	sourceHandle?: string;
};

type Modelo = {
	id: string;
	titulo: string;
	descricao: string;
	eventoGetfy: string;
	nomeFluxo: string;
	nodes: ModeloNode[];
	edges: ModeloEdge[];
};

function node(
	id: string,
	type: string,
	x: number,
	y: number,
	label: string,
	category: string,
	data: Record<string, unknown> = {},
): ModeloNode {
	return {
		id,
		type,
		position: { x, y },
		data: { id, nodeType: type, label, category, ...data },
	};
}

function trigger(): ModeloNode {
	return {
		...node("trigger", "trigger", 40, 160, "Gatilho", "trigger", {
			triggerKind: "webhook",
			keyword: "",
			chatScope: "any",
			groupTagIds: [],
			senderTagIds: [],
		}),
		deletable: false,
	};
}

function edge(
	source: string,
	target: string,
	sourceHandle?: string,
): ModeloEdge {
	return {
		id: `e-${source}-${target}${sourceHandle ? `-${sourceHandle}` : ""}`,
		source,
		target,
		...(sourceHandle ? { sourceHandle } : {}),
	};
}

const MODELOS: Modelo[] = [
	{
		id: "recuperacao-pix",
		titulo: "Recuperação de Pix",
		descricao:
			"Pix gerado → marca pendente → aguarda 30 min → se ainda não pagou, lembrete no WhatsApp com botão copiar Pix + e-mail. Mapeie pix_gerado e pedido_pago (remover tags).",
		eventoGetfy: "pix_gerado",
		nomeFluxo: "Recuperação de Pix (modelo)",
		nodes: [
			trigger(),
			node("tag1", "add-tag", 320, 160, "Adicionar tag", "action", {
				tagName: "pagamento-pendente-{{pedido_id}}",
			}),
			node("delay1", "delay", 600, 160, "Aguardar (delay)", "logic", {
				delaySeconds: 1800,
				delayMode: "fixed",
				delayValue: 30,
				delayMin: 5,
				delayMax: 15,
				delayUnit: "minutes",
			}),
			node("cond1", "tag-condition", 880, 160, "Condição por tag", "logic", {
				tagName: "pagamento-pendente-{{pedido_id}}",
			}),
			node(
				"cta1",
				"send-cta-buttons",
				1180,
				260,
				"Botões copiar/link",
				"interactive",
				{
					bodyText:
						"Oi {{nome}}! Seu pedido de *{{produto}}* ({{valor_formatado}}) está aguardando o Pix. Toque no botão para copiar o código e finalizar rapidinho!",
					footerText: "Assim que pagar, seu acesso é liberado na hora.",
					ctaButtons: [
						{
							id: "cta-pix",
							kind: "copiar",
							label: "Copiar código PIX",
							value: "{{pix_copia_e_cola}}",
						},
					],
				},
			),
			node("email1", "send-email", 1480, 260, "Enviar e-mail", "action", {
				emailTo: "",
				emailSubject: "Seu Pix de {{produto}} está aguardando",
				emailBody:
					"Oi {{nome}},\n\nSeu pedido {{pedido_id}} de {{produto}} ({{valor_formatado}}) ainda está aguardando pagamento.\n\nPix copia e cola:\n{{pix_copia_e_cola}}\n\nSe já pagou, desconsidere.",
			}),
			node("fim1", "end", 1180, 60, "Fim", "action"),
			node("fim2", "end", 1780, 260, "Fim", "action"),
		],
		edges: [
			edge("trigger", "tag1"),
			edge("tag1", "delay1"),
			edge("delay1", "cond1"),
			edge("cond1", "cta1", "true"),
			edge("cond1", "fim1", "false"),
			edge("cta1", "email1"),
			edge("email1", "fim2"),
		],
	},
	{
		id: "carrinho-abandonado",
		titulo: "Recuperação de carrinho abandonado",
		descricao:
			"Carrinho abandonado → aguarda 30 min → lembrete com botão para o checkout + e-mail (funciona mesmo sem telefone, só por e-mail). Mapeie carrinho_abandonado.",
		eventoGetfy: "carrinho_abandonado",
		nomeFluxo: "Carrinho abandonado (modelo)",
		nodes: [
			trigger(),
			node("delay1", "delay", 320, 160, "Aguardar (delay)", "logic", {
				delaySeconds: 1800,
				delayMode: "fixed",
				delayValue: 30,
				delayMin: 5,
				delayMax: 15,
				delayUnit: "minutes",
			}),
			node(
				"cta1",
				"send-cta-buttons",
				640,
				160,
				"Botões copiar/link",
				"interactive",
				{
					bodyText:
						"Oi {{nome}}! Você não finalizou a compra de *{{produto}}*. Seu pedido ficou reservado — toque no botão para concluir agora.",
					footerText: "Qualquer dúvida, é só responder aqui.",
					ctaButtons: [
						{
							id: "cta-checkout",
							kind: "link",
							label: "Concluir compra",
							value: "{{checkout_url}}",
						},
					],
				},
			),
			node("email1", "send-email", 960, 160, "Enviar e-mail", "action", {
				emailTo: "",
				emailSubject: "Você esqueceu algo, {{nome}}?",
				emailBody:
					"Oi {{nome}},\n\nVocê não finalizou a compra de {{produto}}. Conclua aqui: {{checkout_url}}\n\nSe já comprou, desconsidere.",
			}),
			node("fim1", "end", 1280, 160, "Fim", "action"),
		],
		edges: [
			edge("trigger", "delay1"),
			edge("delay1", "cta1"),
			edge("cta1", "email1"),
			edge("email1", "fim1"),
		],
	},
	{
		id: "entrega-acesso",
		titulo: "Entrega de acesso",
		descricao:
			"Envio de acesso → mensagem com botão para acessar ({{link_acesso}}, sem senha) + e-mail com o link. Mapeie envio_acesso.",
		eventoGetfy: "envio_acesso",
		nomeFluxo: "Entrega de acesso (modelo)",
		nodes: [
			trigger(),
			node(
				"cta1",
				"send-cta-buttons",
				320,
				160,
				"Botões copiar/link",
				"interactive",
				{
					bodyText:
						"Parabéns {{nome}}! Seu pagamento de *{{produto}}* foi aprovado e o acesso está liberado. Toque no botão para entrar (login: {{email}}).",
					footerText: "Bons estudos!",
					ctaButtons: [
						{
							id: "cta-acesso",
							kind: "link",
							label: "Acessar agora",
							value: "{{link_acesso}}",
						},
					],
				},
			),
			node("email1", "send-email", 640, 160, "Enviar e-mail", "action", {
				emailTo: "",
				emailSubject: "Seu acesso a {{produto}} está liberado",
				emailBody:
					'Oi {{nome}},\n\nSeu acesso a {{produto}} está liberado.\n\nLink de acesso: {{link_acesso}}\nLogin: {{email}}\n\nSe esquecer a senha, use "esqueci minha senha" na tela de login.',
			}),
			node("fim1", "end", 960, 160, "Fim", "action"),
		],
		edges: [
			edge("trigger", "cta1"),
			edge("cta1", "email1"),
			edge("email1", "fim1"),
		],
	},
	{
		id: "pos-venda",
		titulo: "Pós-venda (1 dia depois)",
		descricao:
			"Pedido pago → aguarda 24h → mensagem de acompanhamento com botão de suporte/oferta. Mapeie pedido_pago.",
		eventoGetfy: "pedido_pago",
		nomeFluxo: "Pós-venda (modelo)",
		nodes: [
			trigger(),
			node("delay1", "delay", 320, 160, "Aguardar (delay)", "logic", {
				delaySeconds: 86400,
				delayMode: "fixed",
				delayValue: 24,
				delayMin: 5,
				delayMax: 15,
				delayUnit: "hours",
			}),
			node("texto1", "send-text", 640, 160, "Enviar texto", "message", {
				text: "Oi {{nome}}! Como está sendo sua experiência com *{{produto}}*? Se precisar de ajuda, é só responder aqui. 😊",
			}),
			node("fim1", "end", 960, 160, "Fim", "action"),
		],
		edges: [
			edge("trigger", "delay1"),
			edge("delay1", "texto1"),
			edge("texto1", "fim1"),
		],
	},
	{
		id: "aviso-venda",
		titulo: "Aviso de venda aprovada (grupo/número)",
		descricao:
			"Pedido pago → aviso interno para um grupo do WhatsApp ou número fixo (escolha o destinatário no bloco). Mapeie pedido_pago.",
		eventoGetfy: "pedido_pago",
		nomeFluxo: "Aviso de venda (modelo)",
		nodes: [
			trigger(),
			node("texto1", "send-text", 320, 160, "Enviar texto", "message", {
				text: "🎉 *Nova venda aprovada!*\n\nProduto: {{produto}}\nValor: {{valor_formatado}}\nCliente: {{nome}} ({{telefone}})\nPedido: #{{pedido_id}}",
				recipientType: "grupo",
				groupJid: "",
				groupName: "",
			}),
			node("fim1", "end", 640, 160, "Fim", "action"),
		],
		edges: [edge("trigger", "texto1"), edge("texto1", "fim1")],
	},
];

export function ModelosProntosZap({ onCreated }: { onCreated: () => void }) {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const [open, setOpen] = useState(false);
	const [criando, setCriando] = useState<string | null>(null);

	const createMut = useMutation(trpc.flow.create.mutationOptions());
	const updateMut = useMutation(trpc.flow.update.mutationOptions());

	const usarModelo = async (modelo: Modelo) => {
		setCriando(modelo.id);
		try {
			const created = await createMut.mutateAsync({
				name: modelo.nomeFluxo,
				tenantId: organization.id,
				description: modelo.descricao,
				triggerType: "webhook",
			});
			if (!created?.id) throw new Error("Não foi possível criar o fluxo");
			await updateMut.mutateAsync({
				id: created.id,
				tenantId: organization.id,
				nodes: modelo.nodes as unknown as Record<string, unknown>[],
				edges: modelo.edges as unknown as Record<string, unknown>[],
			});
			toast.success(
				`Fluxo criado a partir do modelo. Revise, publique num dispositivo e mapeie o evento ${modelo.eventoGetfy} na integração Getfy.`,
			);
			setOpen(false);
			onCreated();
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Erro ao usar o modelo",
			);
		} finally {
			setCriando(null);
		}
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger
				render={<Button variant="outline" size="sm" className="text-xs" />}
			>
				<LayoutTemplate className="size-3.5" />
				Modelos prontos
			</DialogTrigger>
			<DialogContent className="max-w-lg">
				<DialogHeader>
					<DialogTitle>Modelos prontos de recuperação e pós-venda</DialogTitle>
					<DialogDescription>
						Cada modelo cria um fluxo em rascunho já montado, com as variáveis
						do Getfy. Depois revise os textos, publique num dispositivo e mapeie
						o evento na tela de Webhooks (integração Getfy).
					</DialogDescription>
				</DialogHeader>
				<div className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
					{MODELOS.map((modelo) => (
						<div
							key={modelo.id}
							className="flex items-start justify-between gap-3 rounded-md border p-3"
						>
							<div>
								<p className="font-medium text-sm">{modelo.titulo}</p>
								<p className="text-muted-foreground text-xs">
									{modelo.descricao}
								</p>
							</div>
							<Button
								size="sm"
								className="h-7 shrink-0 text-xs"
								disabled={criando !== null}
								onClick={() => void usarModelo(modelo)}
							>
								{criando === modelo.id ? "Criando..." : "Usar modelo"}
							</Button>
						</div>
					))}
				</div>
			</DialogContent>
		</Dialog>
	);
}
