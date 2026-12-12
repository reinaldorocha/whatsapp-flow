import { useQuery } from "@tanstack/react-query";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import {
	NativeSelect,
	NativeSelectOption,
} from "@whatsapp-flow/ui/components/native-select";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import { Plus, Trash2 } from "lucide-react";
import { useTRPC } from "@/utils/trpc";
import type {
	FlowNodeData,
	InteractiveNodeData,
	MessageNodeData,
	RecipientFields,
} from "./flow-nodes";

/**
 * Configuração dos blocos do ZapRei (itens 14–16): botões copiar/link,
 * figurinha, cartão de contato, link com prévia e o destinatário
 * (cliente / grupo do WhatsApp / número fixo) dos blocos de envio.
 */

function Field({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: o controle vem em children e fica associado ao label
		<label className="flex flex-col gap-1">
			<span className="text-[10px] text-muted-foreground">{label}</span>
			{children}
		</label>
	);
}

function Hint({ children }: { children: React.ReactNode }) {
	return <p className="text-[10px] text-muted-foreground">{children}</p>;
}

/**
 * Destinatário do bloco (item 15). Grupo: lista os grupos sincronizados
 * do dispositivo do fluxo (só Baileys/QR tem grupo; Meta oficial não).
 */
export function RecipientSelector({
	data,
	deviceId,
	onUpdate,
}: {
	data: RecipientFields;
	deviceId?: string | null;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const trpc = useTRPC();
	const recipientType = data.recipientType ?? "contato";
	const { data: groups = [], isLoading } = useQuery({
		...trpc.group.list.queryOptions({
			deviceId: deviceId ?? undefined,
			limit: 100,
		}),
		enabled: recipientType === "grupo",
	});

	return (
		<div className="flex flex-col gap-2">
			<Field label="Destinatário">
				<NativeSelect
					aria-label="Destinatário do bloco"
					className="h-7 text-xs"
					value={recipientType}
					onChange={(event) =>
						onUpdate({
							recipientType: event.target.value as
								| "contato"
								| "grupo"
								| "numero",
						} as Partial<FlowNodeData>)
					}
				>
					<NativeSelectOption value="contato">
						Cliente da conversa
					</NativeSelectOption>
					<NativeSelectOption value="grupo">
						Grupo do WhatsApp
					</NativeSelectOption>
					<NativeSelectOption value="numero">
						Número fixo (aviso)
					</NativeSelectOption>
				</NativeSelect>
			</Field>
			{recipientType === "grupo" && (
				<>
					<Field label="Grupo conectado">
						<NativeSelect
							aria-label="Grupo do WhatsApp"
							className="h-7 text-xs"
							value={data.groupJid ?? ""}
							onChange={(event) => {
								const group = groups.find((g) => g.jid === event.target.value);
								onUpdate({
									groupJid: event.target.value,
									groupName: group?.subject ?? "",
								} as Partial<FlowNodeData>);
							}}
						>
							<NativeSelectOption value="">
								{isLoading ? "Carregando grupos..." : "Escolha o grupo"}
							</NativeSelectOption>
							{groups.map((group) => (
								<NativeSelectOption key={group.jid} value={group.jid}>
									{group.subject} ({group.participantCount} participantes)
								</NativeSelectOption>
							))}
							{data.groupJid &&
								!groups.some((g) => g.jid === data.groupJid) && (
									<NativeSelectOption value={data.groupJid}>
										{data.groupName || data.groupJid} (não sincronizado)
									</NativeSelectOption>
								)}
						</NativeSelect>
					</Field>
					<Hint>
						Grupos vêm da sincronização do número conectado (QR/Baileys). A API
						oficial da Meta não envia para grupos. Se o grupo não aparecer, abra
						a tela de Grupos para sincronizar.
					</Hint>
				</>
			)}
			{recipientType === "grupo_do_gatilho" && (
				<Hint>
					Envia para o grupo que disparou o fluxo (gatilho de mensagem em grupo
					ou de entrada/saída de participante). Se a execução não veio de um
					grupo, o bloco registra erro e o fluxo segue.
				</Hint>
			)}
			{recipientType === "numero" && (
				<Field label="Número fixo (com DDI e DDD)">
					<Input
						className="h-7 text-xs"
						placeholder="5586999990000"
						value={data.targetNumber ?? ""}
						onChange={(event) =>
							onUpdate({
								targetNumber: event.target.value,
							} as Partial<FlowNodeData>)
						}
					/>
				</Field>
			)}
		</div>
	);
}

export function CtaButtonsConfig({
	data,
	deviceId,
	onUpdate,
}: {
	data: InteractiveNodeData;
	deviceId?: string | null;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const buttons = data.ctaButtons ?? [];
	const updateButton = (
		id: string,
		patch: Partial<(typeof buttons)[number]>,
	) => {
		onUpdate({
			ctaButtons: buttons.map((button) =>
				button.id === id ? { ...button, ...patch } : button,
			),
		} as Partial<FlowNodeData>);
	};

	return (
		<div className="flex flex-col gap-2">
			<Field label="Texto da mensagem">
				<Textarea
					className="min-h-[56px] text-xs"
					placeholder="Oi {{nome}}! Seu Pix de {{valor_formatado}} está pronto."
					value={data.bodyText ?? ""}
					onChange={(event) => onUpdate({ bodyText: event.target.value })}
				/>
			</Field>
			<Field label="Rodapé (opcional)">
				<Input
					className="h-7 text-xs"
					placeholder="Assim que pagar, o acesso é liberado!"
					value={data.footerText ?? ""}
					onChange={(event) => onUpdate({ footerText: event.target.value })}
				/>
			</Field>
			{buttons.map((button) => (
				<div
					key={button.id}
					className="flex flex-col gap-1 rounded-md border p-2"
				>
					<div className="flex items-center gap-1">
						<NativeSelect
							aria-label="Tipo do botão"
							className="h-7 w-32 text-xs"
							value={button.kind}
							onChange={(event) =>
								updateButton(button.id, {
									kind: event.target.value as "copiar" | "link",
								})
							}
						>
							<NativeSelectOption value="copiar">
								Copiar código
							</NativeSelectOption>
							<NativeSelectOption value="link">Abrir link</NativeSelectOption>
						</NativeSelect>
						<Input
							className="h-7 text-xs"
							placeholder="Rótulo do botão"
							value={button.label}
							onChange={(event) =>
								updateButton(button.id, { label: event.target.value })
							}
						/>
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							aria-label="Remover botão"
							onClick={() =>
								onUpdate({
									ctaButtons: buttons.filter((b) => b.id !== button.id),
								} as Partial<FlowNodeData>)
							}
						>
							<Trash2 className="size-3.5" />
						</Button>
					</div>
					<Input
						className="h-7 text-xs"
						placeholder={
							button.kind === "copiar"
								? "{{pix_copia_e_cola}}"
								: "{{link_acesso}} ou https://..."
						}
						value={button.value}
						onChange={(event) =>
							updateButton(button.id, { value: event.target.value })
						}
					/>
				</div>
			))}
			{buttons.length < 3 && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="h-7 w-fit text-xs"
					onClick={() =>
						onUpdate({
							ctaButtons: [
								...buttons,
								{
									id: `cta_${Date.now()}`,
									kind: "link",
									label: "Acessar agora",
									value: "{{link_acesso}}",
								},
							],
						} as Partial<FlowNodeData>)
					}
				>
					<Plus className="size-3.5" /> Adicionar botão
				</Button>
			)}
			<Hint>
				Como sai em cada provedor: na API oficial da Meta, o botão de link é
				nativo; o botão de copiar não existe em mensagem comum, então o código
				vai numa mensagem separada (toque longo para copiar). No número por QR
				(Baileys) não há botão nativo: tudo vira texto, com o código também em
				mensagem separada.
			</Hint>
			<RecipientSelector data={data} deviceId={deviceId} onUpdate={onUpdate} />
		</div>
	);
}

export function StickerConfig({
	data,
	deviceId,
	onUpdate,
}: {
	data: MessageNodeData;
	deviceId?: string | null;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<div className="flex flex-col gap-2">
			<Field label="URL da figurinha (.webp)">
				<Input
					className="h-7 text-xs"
					placeholder="https://exemplo.com/figurinha.webp"
					value={data.mediaUrl ?? ""}
					onChange={(event) => onUpdate({ mediaUrl: event.target.value })}
				/>
			</Field>
			<Hint>
				Figurinha do WhatsApp é arquivo .webp (512×512). Na API oficial da Meta
				a URL precisa ser pública em https.
			</Hint>
			<RecipientSelector data={data} deviceId={deviceId} onUpdate={onUpdate} />
		</div>
	);
}

export function ContactCardConfig({
	data,
	deviceId,
	onUpdate,
}: {
	data: MessageNodeData;
	deviceId?: string | null;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<div className="flex flex-col gap-2">
			<Field label="Nome do contato">
				<Input
					className="h-7 text-xs"
					placeholder="Suporte da loja"
					value={data.contactName ?? ""}
					onChange={(event) =>
						onUpdate({
							contactName: event.target.value,
						} as Partial<FlowNodeData>)
					}
				/>
			</Field>
			<Field label="Telefone (com DDI e DDD)">
				<Input
					className="h-7 text-xs"
					placeholder="5586999990000"
					value={data.contactPhone ?? ""}
					onChange={(event) =>
						onUpdate({
							contactPhone: event.target.value,
						} as Partial<FlowNodeData>)
					}
				/>
			</Field>
			<Field label="Empresa (opcional)">
				<Input
					className="h-7 text-xs"
					value={data.contactOrganization ?? ""}
					onChange={(event) =>
						onUpdate({
							contactOrganization: event.target.value,
						} as Partial<FlowNodeData>)
					}
				/>
			</Field>
			<Field label="E-mail (opcional)">
				<Input
					className="h-7 text-xs"
					value={data.contactEmail ?? ""}
					onChange={(event) =>
						onUpdate({
							contactEmail: event.target.value,
						} as Partial<FlowNodeData>)
					}
				/>
			</Field>
			<RecipientSelector data={data} deviceId={deviceId} onUpdate={onUpdate} />
		</div>
	);
}

export function LinkPreviewConfig({
	data,
	deviceId,
	onUpdate,
}: {
	data: MessageNodeData;
	deviceId?: string | null;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<div className="flex flex-col gap-2">
			<Field label="Texto antes do link (opcional)">
				<Textarea
					className="min-h-[48px] text-xs"
					placeholder="Oi {{nome}}! Seu acesso está aqui:"
					value={data.text ?? ""}
					onChange={(event) => onUpdate({ text: event.target.value })}
				/>
			</Field>
			<Field label="URL do link">
				<Input
					className="h-7 text-xs"
					placeholder="{{link_acesso}} ou https://..."
					value={data.linkUrl ?? ""}
					onChange={(event) =>
						onUpdate({ linkUrl: event.target.value } as Partial<FlowNodeData>)
					}
				/>
			</Field>
			<Field label="Título da prévia (opcional)">
				<Input
					className="h-7 text-xs"
					placeholder="Sem título, busca da página (QR) ou o WhatsApp gera"
					value={data.linkTitle ?? ""}
					onChange={(event) =>
						onUpdate({ linkTitle: event.target.value } as Partial<FlowNodeData>)
					}
				/>
			</Field>
			<Field label="Descrição da prévia (opcional)">
				<Input
					className="h-7 text-xs"
					value={data.linkDescription ?? ""}
					onChange={(event) =>
						onUpdate({
							linkDescription: event.target.value,
						} as Partial<FlowNodeData>)
					}
				/>
			</Field>
			<RecipientSelector data={data} deviceId={deviceId} onUpdate={onUpdate} />
		</div>
	);
}
