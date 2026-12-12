import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "@whatsapp-flow/ui/components/command";
import {
	EmojiPicker,
	EmojiPickerContent,
	EmojiPickerFooter,
	EmojiPickerSearch,
} from "@whatsapp-flow/ui/components/emoji-picker";
import { Input } from "@whatsapp-flow/ui/components/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@whatsapp-flow/ui/components/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@whatsapp-flow/ui/components/select";
import { Separator } from "@whatsapp-flow/ui/components/separator";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import {
	MapControls,
	MapMarker,
	Map as MapView,
	MarkerContent,
	useMap,
} from "@whatsapp-flow/ui/components/ui/map";
import type { Edge, Node } from "@xyflow/react";
import {
	Copy,
	Locate,
	MapPin,
	Plus,
	RefreshCw,
	Smile,
	Trash2,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useActiveOrganization } from "@/components/active-organization";
import { useTRPC } from "@/utils/trpc";
import { ContactCombobox } from "./contact-combobox";
import type {
	ActionNodeData,
	FlowNodeData,
	InteractiveNodeData,
	LogicNodeData,
	MessageNodeData,
	TriggerNodeData,
	WaitForReplyWarning,
	WebhookAuthConfig,
	WebhookHeader,
} from "./flow-nodes";
import { MediaUpload } from "./media-upload";
import {
	ContactCardConfig,
	CtaButtonsConfig,
	LinkPreviewConfig,
	RecipientSelector,
	StickerConfig,
} from "./node-config-zap";

interface NodeConfigPanelProps {
	node: Node | null;
	flowId: string;
	/** Dispositivo do fluxo (conta do Instagram) p/ listar mídias. */
	deviceId?: string | null;
	canRotateWebhookToken: boolean;
	/** All flow nodes, used to extract variable names for autocomplete. */
	allNodes?: Node[];
	edges?: Edge[];
	onUpdate: (id: string, data: Partial<FlowNodeData>) => void;
	onDelete: (id: string) => void;
}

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
			<span className="font-medium text-foreground/75 text-xs">{label}</span>
			{children}
		</label>
	);
}

function SectionTitle({ children }: { children: React.ReactNode }) {
	return <h4 className="font-semibold text-sm">{children}</h4>;
}

function parseKeywordTokens(value: string) {
	return value
		.split(/[\n,]/)
		.map((keyword) => keyword.trim())
		.filter(Boolean);
}

function normalizeKeywordTokens(values: string[]) {
	const seen = new Set<string>();
	return values.filter((value) => {
		const key = value.trim().toLowerCase();
		if (!key || seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

function getTriggerKeywords(data: TriggerNodeData) {
	return normalizeKeywordTokens(
		data.keywords?.length
			? data.keywords
			: parseKeywordTokens(data.keyword ?? ""),
	);
}

function TriggerKeywordConfig({
	data,
	onUpdate,
}: {
	data: TriggerNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const [inputValue, setInputValue] = useState("");
	const keywords = useMemo(() => getTriggerKeywords(data), [data]);

	const commitKeywords = useCallback(
		(nextKeywords: string[]) => {
			const normalized = normalizeKeywordTokens(
				nextKeywords.map((keyword) => keyword.trim()),
			);
			onUpdate({ keywords: normalized, keyword: normalized.join("\n") });
		},
		[onUpdate],
	);

	const addInputKeywords = useCallback(
		(value: string) => {
			const nextKeywords = parseKeywordTokens(value);
			if (nextKeywords.length === 0) return;
			commitKeywords([...keywords, ...nextKeywords]);
			setInputValue("");
		},
		[commitKeywords, keywords],
	);

	return (
		<Field label="Palavras-chave">
			<div className="flex min-h-20 flex-col gap-2 rounded-md border bg-background p-2">
				{keywords.length > 0 && (
					<div className="flex flex-wrap gap-1.5">
						{keywords.map((keyword) => (
							<span
								key={keyword.toLowerCase()}
								className="inline-flex items-center gap-1 rounded-full border bg-muted px-2 py-1 text-xs"
							>
								{keyword}
								<button
									type="button"
									className="text-muted-foreground hover:text-foreground"
									onClick={() =>
										commitKeywords(keywords.filter((item) => item !== keyword))
									}
									aria-label={`Remover ${keyword}`}
								>
									<X className="size-3" />
								</button>
							</span>
						))}
					</div>
				)}
				<Input
					className="h-7 border-0 px-0 text-xs shadow-none focus-visible:ring-0"
					placeholder="Digite a palavra-chave e aperte Enter"
					value={inputValue}
					onBlur={() => addInputKeywords(inputValue)}
					onChange={(e) => setInputValue(e.target.value)}
					onKeyDown={(e) => {
						if (e.key !== "Enter" && e.key !== ",") return;
						e.preventDefault();
						addInputKeywords(inputValue);
					}}
					onPaste={(e) => {
						const text = e.clipboardData.getData("text");
						if (!/[\n,]/.test(text)) return;
						e.preventDefault();
						addInputKeywords(text);
					}}
				/>
			</div>
			<span className="text-[10px] text-muted-foreground">
				Exemplo: a palavra-chave “pedido” casa com “Quero fazer um PEDIDO
				agora”. Maiúsculas e minúsculas não importam.
			</span>
		</Field>
	);
}

function TriggerWebhookConfig({
	flowId,
	canRotateWebhookToken,
}: {
	flowId: string;
	canRotateWebhookToken: boolean;
}) {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const [transientToken, setTransientToken] = useState<string | null>(null);
	const rotateWebhookToken = useMutation(
		trpc.flow.rotateWebhookToken.mutationOptions({
			onSuccess: ({ token }) => {
				setTransientToken(token);
				toast.success(
					"Token do webhook renovado. Copie agora; ele não será mostrado de novo.",
				);
			},
			onError: () => toast.error("Falha ao renovar o token do webhook"),
		}),
	);
	const endpoint = `/api/flows/${flowId}/webhook?token=${transientToken ?? "WEBHOOK_TOKEN"}`;
	const copyEndpoint = async () => {
		await navigator.clipboard.writeText(endpoint);
		toast.success("Endereço do webhook copiado");
	};
	const copyToken = async () => {
		if (!transientToken) return;
		await navigator.clipboard.writeText(transientToken);
		toast.success("Token do webhook copiado");
	};

	return (
		<div className="flex flex-col gap-2">
			<Field label="Endereço do webhook">
				<div className="flex gap-1">
					<Input className="h-7 text-xs" readOnly value={endpoint} />
					<Button
						className="h-7 px-2"
						size="sm"
						variant="outline"
						onClick={copyEndpoint}
					>
						<Copy className="size-3" />
					</Button>
				</div>
			</Field>
			<Field label="Token secreto">
				<div className="flex gap-1">
					<Input
						className="h-7 text-xs"
						readOnly
						value={transientToken ?? ""}
						placeholder="Gere um token para vê-lo uma única vez"
					/>
					{transientToken && (
						<Button
							className="h-7 px-2"
							size="sm"
							variant="outline"
							onClick={copyToken}
						>
							<Copy className="size-3" />
						</Button>
					)}
					{canRotateWebhookToken && (
						<Button
							className="h-7 px-2"
							size="sm"
							variant="outline"
							onClick={() =>
								rotateWebhookToken.mutate({
									id: flowId,
									tenantId: organization.id,
								})
							}
							disabled={rotateWebhookToken.isPending}
						>
							<RefreshCw className="size-3" />
						</Button>
					)}
				</div>
			</Field>
			{!canRotateWebhookToken && (
				<p className="text-[10px] text-muted-foreground">
					Só o dono do fluxo pode renovar o token do webhook.
				</p>
			)}
			<p className="text-[10px] text-muted-foreground">
				Envie um POST com JSON contendo contactNumber e, opcionalmente, os
				campos text/message.
			</p>
		</div>
	);
}

function TriggerScheduleConfig({
	data,
	onUpdate,
}: {
	data: TriggerNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<>
			<Field label="Expressão cron">
				<Input
					className="h-7 text-xs"
					placeholder="*/5 * * * *"
					value={data.cronExpression ?? ""}
					onChange={(e) => onUpdate({ cronExpression: e.target.value })}
				/>
				<p className="text-[10px] text-muted-foreground">
					Use 5 campos: minuto hora dia mês dia-da-semana. Aceita *, listas,
					intervalos e passos.
				</p>
			</Field>
			<Field label="Número do destinatário">
				<Input
					className="h-7 text-xs"
					placeholder="5511999999999"
					value={data.contactNumber ?? ""}
					onChange={(e) => onUpdate({ contactNumber: e.target.value })}
				/>
			</Field>
		</>
	);
}

function TriggerTagSelector({
	label,
	selectedIds,
	onChange,
}: {
	label: string;
	selectedIds: string[];
	onChange: (ids: string[]) => void;
}) {
	const trpc = useTRPC();
	const { data: tags = [] } = useSuspenseQuery(
		trpc.contact.listTags.queryOptions(),
	);
	const selectedTags = tags.filter((tag) => selectedIds.includes(tag.id));

	return (
		<Field label={label}>
			<div className="flex flex-wrap gap-1 rounded-md border bg-background p-1.5">
				{selectedTags.map((tag) => (
					<Button
						key={tag.id}
						type="button"
						variant="secondary"
						size="xs"
						className="h-5 gap-1 px-1.5 text-[10px]"
						onClick={() =>
							onChange(selectedIds.filter((tagId) => tagId !== tag.id))
						}
					>
						{tag.name}
						<X className="size-2.5" />
					</Button>
				))}
				<Popover>
					<PopoverTrigger
						render={
							<Button
								type="button"
								variant="ghost"
								size="xs"
								className="h-5 px-1.5 text-[10px]"
							/>
						}
					>
						<Plus className="size-2.5" />
						Adicionar tag
					</PopoverTrigger>
					<PopoverContent className="w-52 p-1" align="start">
						{tags.length === 0 ? (
							<p className="p-2 text-[10px] text-muted-foreground">
								Crie as tags antes na tela de Contatos.
							</p>
						) : (
							tags.map((tag) => {
								const selected = selectedIds.includes(tag.id);
								return (
									<Button
										key={tag.id}
										type="button"
										variant="ghost"
										className="h-7 w-full justify-start text-xs"
										onClick={() =>
											onChange(
												selected
													? selectedIds.filter((tagId) => tagId !== tag.id)
													: [...selectedIds, tag.id],
											)
										}
									>
										{selected ? "✓ " : ""}
										{tag.name}
									</Button>
								);
							})
						)}
					</PopoverContent>
				</Popover>
			</div>
		</Field>
	);
}

function TriggerChatScopeConfig({
	data,
	onUpdate,
}: {
	data: TriggerNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const chatScope = data.chatScope ?? "any";
	return (
		<>
			<Field label="Escopo da conversa">
				<Select
					items={{
						any: "Qualquer conversa",
						private: "Conversas privadas",
						groups: "Grupos",
					}}
					value={chatScope}
					onValueChange={(value) =>
						onUpdate({ chatScope: value as TriggerNodeData["chatScope"] })
					}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="any">Qualquer conversa</SelectItem>
						<SelectItem value="private">Conversas privadas</SelectItem>
						<SelectItem value="groups">Grupos</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			{chatScope === "groups" && (
				<TriggerTagSelector
					label="O grupo precisa ter alguma destas tags"
					selectedIds={data.groupTagIds ?? []}
					onChange={(groupTagIds) => onUpdate({ groupTagIds })}
				/>
			)}
			<TriggerTagSelector
				label="Quem envia precisa ter alguma destas tags"
				selectedIds={data.senderTagIds ?? []}
				onChange={(senderTagIds) => onUpdate({ senderTagIds })}
			/>
		</>
	);
}

function getUpstreamNodeIds(
	currentNodeId?: string,
	edges?: Edge[],
): Set<string> {
	const upstream = new Set<string>();
	const queue = currentNodeId ? [currentNodeId] : [];

	while (queue.length > 0) {
		const target = queue.shift();
		for (const edge of edges ?? []) {
			if (edge.target !== target || upstream.has(edge.source)) continue;
			upstream.add(edge.source);
			queue.push(edge.source);
		}
	}

	return upstream;
}

function getFlowVariables(
	allNodes?: Node[],
	edges?: Edge[],
	currentNodeId?: string,
): string[] {
	const vars = new Set([
		"contact.number",
		"message.text",
		// Variáveis do Getfy (fluxos disparados por evento do checkout).
		"nome",
		"email",
		"telefone",
		"produto",
		"oferta",
		"valor_formatado",
		"pedido_id",
		"pix_copia_e_cola",
		"boleto_codigo",
		"boleto_url",
		"checkout_url",
		"link_acesso",
		"primeiro_nome",
		"valor_pago_formatado",
		"rotulo_pagamento",
		"pix_qrcode",
		"bumps_lista",
		"bumps_nomes",
		"bumps_total_formatado",
		"itens_lista",
		// Variáveis dos gatilhos de grupo do WhatsApp.
		"grupo_nome",
		"participante_nome",
		"participante_telefone",
		"mensagem",
	]);
	const upstreamNodeIds = getUpstreamNodeIds(currentNodeId, edges);

	for (const node of allNodes ?? []) {
		if (!upstreamNodeIds.has(node.id)) continue;

		const data = node.data as Record<string, unknown>;
		if (
			(data.nodeType === "set-variable" ||
				data.nodeType === "wait-for-reply") &&
			typeof data.variableName === "string" &&
			data.variableName.trim()
		) {
			vars.add(`variables.${data.variableName.trim()}`);
		}
	}

	return Array.from(vars);
}

function getVariableMeta(variable: string) {
	if (variable === "contact.number") {
		return {
			label: "Número do contato",
			description: "Telefone de quem enviou",
		};
	}

	if (variable === "message.text") {
		return {
			label: "Texto da mensagem",
			description: "Texto da mensagem recebida",
		};
	}

	const getfyMeta: Record<string, { label: string; description: string }> = {
		nome: { label: "Nome do cliente (Getfy)", description: "Nome no pedido" },
		email: {
			label: "E-mail do cliente (Getfy)",
			description: "E-mail no pedido",
		},
		telefone: { label: "Telefone (Getfy)", description: "Telefone no pedido" },
		produto: { label: "Produto (Getfy)", description: "Nome do produto" },
		oferta: { label: "Oferta (Getfy)", description: "Nome da oferta/plano" },
		valor_formatado: {
			label: "Valor formatado (Getfy)",
			description: "Ex.: R$ 197,00",
		},
		pedido_id: {
			label: "ID do pedido (Getfy)",
			description: "Número do pedido",
		},
		pix_copia_e_cola: {
			label: "Pix copia e cola (Getfy)",
			description: "Código do Pix gerado",
		},
		boleto_codigo: {
			label: "Linha digitável (Getfy)",
			description: "Código do boleto",
		},
		boleto_url: {
			label: "Link do boleto (Getfy)",
			description: "PDF do boleto",
		},
		checkout_url: {
			label: "Link do checkout (Getfy)",
			description: "Para concluir a compra",
		},
		link_acesso: {
			label: "Link de acesso (Getfy)",
			description: "Área de membros (evento envio de acesso, sem senha)",
		},
	};
	if (getfyMeta[variable]) return getfyMeta[variable];

	if (variable.startsWith("variables.")) {
		return {
			label: variable.slice("variables.".length),
			description: "Variável do fluxo",
		};
	}

	return {
		label: variable,
		description: "Variável",
	};
}

function SendTextConfig({
	data,
	onUpdate,
	allNodes,
	edges,
	currentNodeId,
}: {
	data: MessageNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
	allNodes?: Node[];
	edges?: Edge[];
	currentNodeId?: string;
}) {
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const [showVars, setShowVars] = useState(false);
	const [varQuery, setVarQuery] = useState("");

	const flowVars = getFlowVariables(allNodes, edges, currentNodeId);

	const handleChange = useCallback(
		(e: React.ChangeEvent<HTMLTextAreaElement>) => {
			const value = e.target.value;
			onUpdate({ text: value });

			const cursorPos = e.target.selectionStart ?? 0;
			const textBeforeCursor = value.slice(0, cursorPos);
			const match = textBeforeCursor.match(/\{\{([\w.]*)$/);
			if (match) {
				setVarQuery(match[1] ?? "");
				setShowVars(true);
			} else {
				setShowVars(false);
			}
		},
		[onUpdate],
	);

	const insertVariable = useCallback(
		(variable: string) => {
			const textarea = textareaRef.current;
			if (!textarea) return;

			const value = data.text ?? "";
			const cursorPos = textarea.selectionStart;
			const textBeforeCursor = value.slice(0, cursorPos);
			const match = textBeforeCursor.match(/\{\{([\w.]*)$/);
			const beforeInsert = match
				? textBeforeCursor.slice(0, match.index)
				: textBeforeCursor;
			const inserted = `{{${variable}}}`;
			const afterCursor = value.slice(cursorPos);
			const newValue = `${beforeInsert}${inserted}${afterCursor}`;

			onUpdate({ text: newValue });
			setShowVars(false);
			setVarQuery("");

			const newCursorPos = beforeInsert.length + inserted.length;
			requestAnimationFrame(() => {
				textarea.focus();
				textarea.setSelectionRange(newCursorPos, newCursorPos);
			});
		},
		[data.text, onUpdate],
	);

	const filteredVars = flowVars.filter((v) => {
		const query = varQuery.toLowerCase();
		const meta = getVariableMeta(v);
		return [v, meta.label, meta.description].some((value) =>
			value.toLowerCase().includes(query),
		);
	});

	return (
		<Field label="Mensagem de texto">
			<div className="relative">
				<Textarea
					ref={textareaRef}
					className="min-h-[64px] text-xs"
					placeholder="ex.: Oi! Como posso ajudar?\n\nUse {{variavel}} para inserir um valor."
					value={data.text ?? ""}
					onChange={handleChange}
				/>
				<Popover
					open={showVars && filteredVars.length > 0}
					onOpenChange={setShowVars}
				>
					<PopoverTrigger
						render={
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="mt-1 h-7 w-fit text-xs"
								onClick={() => {
									setVarQuery("");
									setShowVars(true);
								}}
							/>
						}
					>
						Variáveis
					</PopoverTrigger>
					<PopoverContent
						className="w-56 p-0"
						align="start"
						side="bottom"
						sideOffset={4}
					>
						<Command>
							<CommandInput
								placeholder="Buscar variáveis..."
								value={varQuery}
								onValueChange={setVarQuery}
								className="h-8 text-xs"
							/>
							<CommandList>
								<CommandEmpty className="py-3 text-center text-muted-foreground text-xs">
									Nenhuma variável encontrada
								</CommandEmpty>
								<CommandGroup heading="Variáveis disponíveis">
									{filteredVars.map((v) => {
										const meta = getVariableMeta(v);
										return (
											<CommandItem
												key={v}
												value={`${meta.label} ${meta.description} ${v}`}
												className="flex flex-col items-start gap-0.5 text-xs"
												onSelect={() => insertVariable(v)}
											>
												<span>{meta.label}</span>
												<span className="text-[10px] text-muted-foreground">
													{meta.description} · {`{{${v}}}`}
												</span>
											</CommandItem>
										);
									})}
								</CommandGroup>
							</CommandList>
						</Command>
					</PopoverContent>
				</Popover>
			</div>
			<p className="text-[10px] text-muted-foreground">
				Use {"{{variavel}}"} para inserir valores do contexto.
			</p>
		</Field>
	);
}

function MediaConfig({
	data,
	onUpdate,
}: {
	data: MessageNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const nodeType = data.nodeType;
	const accept =
		nodeType === "send-image"
			? "image/*"
			: nodeType === "send-video"
				? "video/*"
				: "audio/*";
	return (
		<>
			<Field label="Mídia">
				<MediaUpload
					accept={accept}
					label="Enviar arquivo ou colar URL"
					value={data.mediaUrl ?? ""}
					onUploaded={(m) =>
						onUpdate({ mediaUrl: m.url, caption: data.caption })
					}
					onUrlChange={(url) => onUpdate({ mediaUrl: url })}
				/>
			</Field>
			<Field label="Legenda (opcional)">
				<Input
					className="h-7 text-xs"
					placeholder="Legenda opcional"
					value={data.caption ?? ""}
					onChange={(e) => onUpdate({ caption: e.target.value })}
				/>
			</Field>
		</>
	);
}

function DocumentConfig({
	data,
	onUpdate,
}: {
	data: MessageNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<>
			<Field label="Documento">
				<MediaUpload
					accept=".pdf,.doc,.docx,.xls,.xlsx,.zip,.txt,application/*,text/*"
					label="Enviar arquivo ou colar URL"
					value={data.mediaUrl ?? ""}
					onUploaded={(m) =>
						onUpdate({ mediaUrl: m.url, fileName: m.fileName })
					}
					onUrlChange={(url) => onUpdate({ mediaUrl: url })}
				/>
			</Field>
			<Field label="Nome do arquivo">
				<Input
					className="h-7 text-xs"
					placeholder="documento.pdf"
					value={data.fileName ?? ""}
					onChange={(e) => onUpdate({ fileName: e.target.value })}
				/>
			</Field>
		</>
	);
}

function isValidLatitude(value: number | undefined): value is number {
	return (
		typeof value === "number" &&
		Number.isFinite(value) &&
		value >= -90 &&
		value <= 90
	);
}

function isValidLongitude(value: number | undefined): value is number {
	return (
		typeof value === "number" &&
		Number.isFinite(value) &&
		value >= -180 &&
		value <= 180
	);
}

function isNullIsland(
	latitude: number | undefined,
	longitude: number | undefined,
) {
	return latitude === 0 && longitude === 0;
}

function parseCoordinateInput(value: string) {
	if (!value.trim()) return undefined;
	const parsed = Number.parseFloat(value);
	return Number.isFinite(parsed) ? parsed : undefined;
}

function LocationMapClickHandler({
	onSelect,
}: {
	onSelect: (coordinates: { latitude: number; longitude: number }) => void;
}) {
	const { map } = useMap();

	useEffect(() => {
		if (!map) return;
		const handleClick = (event: unknown) => {
			const lngLat = (event as { lngLat?: { lng: number; lat: number } })
				.lngLat;
			if (!lngLat) return;
			onSelect({ latitude: lngLat.lat, longitude: lngLat.lng });
		};
		map.on("click", handleClick);
		return () => {
			map.off("click", handleClick);
		};
	}, [map, onSelect]);

	return null;
}

function LocationMapPicker({
	latitude,
	longitude,
	onSelect,
}: {
	latitude?: number;
	longitude?: number;
	onSelect: (coordinates: { latitude: number; longitude: number }) => void;
}) {
	const [mounted, setMounted] = useState(false);
	useEffect(() => setMounted(true), []);

	const hasLocation = isValidLatitude(latitude) && isValidLongitude(longitude);
	const isZeroCoordinate = isNullIsland(latitude, longitude);
	const center: [number, number] = hasLocation
		? [longitude, latitude]
		: [106.8272, -6.1754];
	const zoom = hasLocation ? (isZeroCoordinate ? 2 : 14) : 10;

	if (!mounted) {
		return <div className="h-48 rounded-md border bg-muted" />;
	}

	return (
		<div className="h-48 overflow-hidden rounded-md border">
			<MapView center={center} zoom={zoom}>
				<LocationMapClickHandler onSelect={onSelect} />
				<MapControls showCompass={false} showFullscreen={false} />
				{hasLocation && (
					<MapMarker
						draggable
						latitude={latitude}
						longitude={longitude}
						onDragEnd={(lngLat) =>
							onSelect({ latitude: lngLat.lat, longitude: lngLat.lng })
						}
						offset={[0, -14]}
					>
						<MarkerContent className="cursor-move">
							<MapPin className="size-7 fill-primary stroke-background" />
						</MarkerContent>
					</MapMarker>
				)}
			</MapView>
		</div>
	);
}

function LocationConfig({
	data,
	onUpdate,
}: {
	data: MessageNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const latitudeValid =
		data.latitude === undefined || isValidLatitude(data.latitude);
	const longitudeValid =
		data.longitude === undefined || isValidLongitude(data.longitude);
	const [locationLoading, setLocationLoading] = useState(false);
	const [locationError, setLocationError] = useState<string | null>(null);
	const updateCoordinates = useCallback(
		(coordinates: { latitude: number; longitude: number }) => {
			onUpdate({
				latitude: Number(coordinates.latitude.toFixed(6)),
				longitude: Number(coordinates.longitude.toFixed(6)),
			});
		},
		[onUpdate],
	);
	const useCurrentLocation = useCallback(() => {
		if (typeof navigator === "undefined" || !navigator.geolocation) {
			setLocationError("Seu navegador não suporta detecção de localização.");
			return;
		}

		setLocationLoading(true);
		setLocationError(null);
		navigator.geolocation.getCurrentPosition(
			(position) => {
				setLocationLoading(false);
				updateCoordinates({
					latitude: position.coords.latitude,
					longitude: position.coords.longitude,
				});
			},
			() => {
				setLocationLoading(false);
				setLocationError(
					"Não foi possível detectar sua localização. Permita o acesso ou informe as coordenadas manualmente.",
				);
			},
			{ enableHighAccuracy: true, maximumAge: 60_000, timeout: 10_000 },
		);
	}, [updateCoordinates]);

	return (
		<>
			<div className="grid grid-cols-2 gap-2">
				<Field label="Latitude">
					<Input
						className="h-7 text-xs"
						type="number"
						step="any"
						min={-90}
						max={90}
						value={data.latitude ?? ""}
						onChange={(e) =>
							onUpdate({ latitude: parseCoordinateInput(e.target.value) })
						}
					/>
					{!latitudeValid && (
						<span className="text-[10px] text-destructive">
							A latitude deve ficar entre -90 e 90.
						</span>
					)}
				</Field>
				<Field label="Longitude">
					<Input
						className="h-7 text-xs"
						type="number"
						step="any"
						min={-180}
						max={180}
						value={data.longitude ?? ""}
						onChange={(e) =>
							onUpdate({ longitude: parseCoordinateInput(e.target.value) })
						}
					/>
					{!longitudeValid && (
						<span className="text-[10px] text-destructive">
							A longitude deve ficar entre -180 e 180.
						</span>
					)}
				</Field>
			</div>
			<Field label="Mapa">
				<div className="flex justify-end">
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="h-7 text-xs"
						onClick={useCurrentLocation}
						disabled={locationLoading}
					>
						<Locate className="size-3" />
						{locationLoading ? "Detectando..." : "Usar minha localização"}
					</Button>
				</div>
				<LocationMapPicker
					latitude={data.latitude}
					longitude={data.longitude}
					onSelect={updateCoordinates}
				/>
				<span className="text-[10px] text-muted-foreground">
					Clique no mapa, arraste o marcador ou use sua localização atual.
				</span>
				{isNullIsland(data.latitude, data.longitude) && (
					<span className="text-[10px] text-muted-foreground">
						Coordinates 0,0 are shown zoomed out so the map does not look blank.
					</span>
				)}
				{locationError && (
					<span className="text-[10px] text-destructive">{locationError}</span>
				)}
			</Field>
			<Field label="Endereço (opcional)">
				<Input
					className="h-7 text-xs"
					placeholder="Rua Exemplo, 123"
					value={data.address ?? ""}
					onChange={(e) => onUpdate({ address: e.target.value })}
				/>
			</Field>
		</>
	);
}

function ReactionConfig({
	data,
	onUpdate,
}: {
	data: MessageNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const [pickerOpen, setPickerOpen] = useState(false);

	const handleEmojiSelect = useCallback(
		(emoji: string) => {
			onUpdate({ emoji });
			setPickerOpen(false);
		},
		[onUpdate],
	);

	return (
		<Field label="Emoji">
			<Popover open={pickerOpen} onOpenChange={setPickerOpen}>
				<PopoverTrigger
					render={
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="h-7 w-full justify-start gap-1.5 font-normal text-xs"
						/>
					}
				>
					{data.emoji ? (
						<span className="text-base leading-none">{data.emoji}</span>
					) : (
						<Smile className="size-3.5 text-muted-foreground" />
					)}
					<span className={data.emoji ? "" : "text-muted-foreground"}>
						{data.emoji ? "Emoji selecionado" : "Selecionar emoji"}
					</span>
				</PopoverTrigger>
				<PopoverContent className="h-80 w-72 p-0" align="start">
					<EmojiPicker
						className="h-full"
						onEmojiSelect={(e) => handleEmojiSelect(e.emoji)}
					>
						<EmojiPickerSearch placeholder="Buscar emoji..." />
						<EmojiPickerContent />
						<EmojiPickerFooter />
					</EmojiPicker>
				</PopoverContent>
			</Popover>
		</Field>
	);
}

function TemplateConfig({
	data,
	onUpdate,
}: {
	data: MessageNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const params = data.templateBodyParams ?? [];
	const addParam = () => onUpdate({ templateBodyParams: [...params, ""] });
	const removeParam = (index: number) =>
		onUpdate({ templateBodyParams: params.filter((_, i) => i !== index) });
	const updateParam = (index: number, value: string) => {
		const next = [...params];
		next[index] = value;
		onUpdate({ templateBodyParams: next });
	};

	return (
		<>
			<Field label="Nome do modelo (template)">
				<Input
					className="h-7 text-xs"
					placeholder="hello_world"
					value={data.templateName ?? ""}
					onChange={(e) => onUpdate({ templateName: e.target.value })}
				/>
			</Field>
			<Field label="Código do idioma">
				<Input
					className="h-7 text-xs"
					placeholder="en_US"
					value={data.languageCode ?? "en_US"}
					onChange={(e) => onUpdate({ languageCode: e.target.value })}
				/>
			</Field>
			<div className="flex flex-col gap-1.5">
				<div className="flex items-center justify-between">
					<span className="text-[10px] text-muted-foreground">
						Parâmetros do corpo
					</span>
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						onClick={addParam}
					>
						<Plus className="size-3" />
					</Button>
				</div>
				{params.map((param, index) => (
					<div key={index} className="flex items-center gap-1">
						<Input
							className="h-7 flex-1 text-xs"
							placeholder={`Parâmetro ${index + 1}`}
							value={param}
							onChange={(e) => updateParam(index, e.target.value)}
						/>
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							className="text-muted-foreground hover:text-destructive"
							onClick={() => removeParam(index)}
						>
							<X className="size-3" />
						</Button>
					</div>
				))}
			</div>
			<p className="text-[10px] text-muted-foreground">
				Os modelos precisam já estar aprovados no Gerenciador de Negócios da
				Meta. Use a sintaxe {"{{variavel}}"} nos parâmetros para inserir valores
				do fluxo.
			</p>
		</>
	);
}

function InteractiveButtonsConfig({
	data,
	onUpdate,
}: {
	data: InteractiveNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const addButton = () => {
		const buttons = [...(data.buttons ?? [])];
		buttons.push({ id: `btn_${Date.now()}`, text: "" });
		onUpdate({ buttons } as Partial<FlowNodeData>);
	};
	const removeButton = (idx: number) => {
		const buttons = [...(data.buttons ?? [])];
		buttons.splice(idx, 1);
		onUpdate({ buttons } as Partial<FlowNodeData>);
	};
	const updateButton = (idx: number, text: string) => {
		const buttons = [...(data.buttons ?? [])];
		buttons[idx] = { ...buttons[idx], text };
		onUpdate({ buttons } as Partial<FlowNodeData>);
	};

	return (
		<>
			<Field label="Corpo da mensagem">
				<Input
					className="h-7 text-xs"
					placeholder="Mensagem principal"
					value={data.bodyText ?? ""}
					onChange={(e) => onUpdate({ bodyText: e.target.value })}
				/>
			</Field>
			<Field label="Rodapé (opcional)">
				<Input
					className="h-7 text-xs"
					placeholder="Texto do rodapé"
					value={data.footerText ?? ""}
					onChange={(e) => onUpdate({ footerText: e.target.value })}
				/>
			</Field>
			<div className="flex flex-col gap-1">
				<div className="flex items-center justify-between">
					<span className="text-[10px] text-muted-foreground">
						Botões ({(data.buttons ?? []).length}/3)
					</span>
					{(data.buttons ?? []).length < 3 && (
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							onClick={addButton}
						>
							<Plus className="size-3" />
						</Button>
					)}
				</div>
				{(data.buttons ?? []).map((btn, i) => (
					<div key={btn.id} className="flex items-center gap-1">
						<Input
							className="h-7 flex-1 text-xs"
							placeholder={`Botão ${i + 1}`}
							value={btn.text}
							onChange={(e) => updateButton(i, e.target.value)}
						/>
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							className="text-muted-foreground hover:text-destructive"
							onClick={() => removeButton(i)}
						>
							<X className="size-3" />
						</Button>
					</div>
				))}
			</div>
			<ReplyWaitSettings
				data={data}
				onUpdate={onUpdate}
				description="Aguarda o contato escolher uma destas opções de botão."
			/>
		</>
	);
}

function InteractiveListConfig({
	data,
	onUpdate,
}: {
	data: InteractiveNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const addSection = () => {
		const sections = [...(data.sections ?? [])];
		sections.push({ title: "", rows: [] });
		onUpdate({ sections } as Partial<FlowNodeData>);
	};
	const removeSection = (i: number) => {
		const sections = [...(data.sections ?? [])];
		sections.splice(i, 1);
		onUpdate({ sections } as Partial<FlowNodeData>);
	};
	const updateSectionTitle = (i: number, title: string) => {
		const sections = [...(data.sections ?? [])];
		sections[i] = { ...sections[i], title };
		onUpdate({ sections } as Partial<FlowNodeData>);
	};
	const addRow = (si: number) => {
		const sections = [...(data.sections ?? [])];
		sections[si].rows.push({
			id: `row_${Date.now()}`,
			title: "",
			description: "",
		});
		onUpdate({ sections } as Partial<FlowNodeData>);
	};
	const removeRow = (si: number, ri: number) => {
		const sections = [...(data.sections ?? [])];
		sections[si].rows.splice(ri, 1);
		onUpdate({ sections } as Partial<FlowNodeData>);
	};
	const updateRow = (
		si: number,
		ri: number,
		field: "title" | "description",
		value: string,
	) => {
		const sections = [...(data.sections ?? [])];
		sections[si].rows[ri] = { ...sections[si].rows[ri], [field]: value };
		onUpdate({ sections } as Partial<FlowNodeData>);
	};

	return (
		<>
			<Field label="Corpo da mensagem">
				<Input
					className="h-7 text-xs"
					placeholder="Mensagem principal"
					value={data.bodyText ?? ""}
					onChange={(e) => onUpdate({ bodyText: e.target.value })}
				/>
			</Field>
			<Field label="Rodapé (opcional)">
				<Input
					className="h-7 text-xs"
					placeholder="Texto do rodapé"
					value={data.footerText ?? ""}
					onChange={(e) => onUpdate({ footerText: e.target.value })}
				/>
			</Field>
			<div className="flex flex-col gap-1.5">
				<div className="flex items-center justify-between">
					<span className="text-[10px] text-muted-foreground">Seções</span>
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						onClick={addSection}
					>
						<Plus className="size-3" />
					</Button>
				</div>
				{(data.sections ?? []).map((section, si) => (
					<div key={si} className="flex flex-col gap-1 border-l-2 pl-2">
						<div className="flex items-center gap-1">
							<Input
								className="h-7 flex-1 text-[10px]"
								placeholder="Título da seção"
								value={section.title}
								onChange={(e) => updateSectionTitle(si, e.target.value)}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon-xs"
								className="text-muted-foreground hover:text-destructive"
								onClick={() => removeSection(si)}
							>
								<X className="size-3" />
							</Button>
						</div>
						{section.rows.map((row, ri) => (
							<div key={row.id} className="flex flex-col gap-0.5 pl-2">
								<div className="flex items-center gap-1">
									<Input
										className="h-6 flex-1 text-[10px]"
										placeholder="Título da linha"
										value={row.title}
										onChange={(e) => updateRow(si, ri, "title", e.target.value)}
									/>
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										className="text-muted-foreground hover:text-destructive"
										onClick={() => removeRow(si, ri)}
									>
										<X className="size-3" />
									</Button>
								</div>
								<Input
									className="h-6 text-[10px]"
									placeholder="Descrição (opcional)"
									value={row.description ?? ""}
									onChange={(e) =>
										updateRow(si, ri, "description", e.target.value)
									}
								/>
							</div>
						))}
						<Button
							type="button"
							variant="ghost"
							size="xs"
							className="h-6 w-fit gap-1 px-1.5 text-[10px]"
							onClick={() => addRow(si)}
						>
							<Plus className="size-2.5" /> Linha
						</Button>
					</div>
				))}
			</div>
			<ReplyWaitSettings
				data={data}
				onUpdate={onUpdate}
				description="Aguarda o contato escolher uma destas linhas da lista."
			/>
		</>
	);
}

function InteractiveQuickReplyConfig({
	data,
	onUpdate,
}: {
	data: InteractiveNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const addButton = () => {
		const buttons = [...(data.buttons ?? [])];
		buttons.push({ id: `btn_${Date.now()}`, text: "" });
		onUpdate({ buttons } as Partial<FlowNodeData>);
	};
	const removeButton = (idx: number) => {
		const buttons = [...(data.buttons ?? [])];
		buttons.splice(idx, 1);
		onUpdate({ buttons } as Partial<FlowNodeData>);
	};
	const updateButton = (idx: number, text: string) => {
		const buttons = [...(data.buttons ?? [])];
		buttons[idx] = { ...buttons[idx], text };
		onUpdate({ buttons } as Partial<FlowNodeData>);
	};

	return (
		<>
			<Field label="Texto da pergunta">
				<Input
					className="h-7 text-xs"
					placeholder="Escolha uma opção..."
					value={data.bodyText ?? ""}
					onChange={(e) => onUpdate({ bodyText: e.target.value })}
				/>
			</Field>
			<div className="flex flex-col gap-1">
				<div className="flex items-center justify-between">
					<span className="text-[10px] text-muted-foreground">Opções</span>
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						onClick={addButton}
					>
						<Plus className="size-3" />
					</Button>
				</div>
				{(data.buttons ?? []).map((btn, i) => (
					<div key={btn.id} className="flex items-center gap-1">
						<Input
							className="h-7 flex-1 text-xs"
							placeholder={`Opção ${i + 1}`}
							value={btn.text}
							onChange={(e) => updateButton(i, e.target.value)}
						/>
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							className="text-muted-foreground hover:text-destructive"
							onClick={() => removeButton(i)}
						>
							<X className="size-3" />
						</Button>
					</div>
				))}
			</div>
			<ReplyWaitSettings
				data={data}
				onUpdate={onUpdate}
				description="Aguarda o contato escolher uma destas respostas rápidas."
			/>
		</>
	);
}

function createPollOptionId() {
	return globalThis.crypto.randomUUID();
}

function PollConfig({
	data,
	onUpdate,
}: {
	data: InteractiveNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const options = data.options ?? [];
	const trimmedLabels = options.map((option) => option.text.trim());
	const duplicateLabels = new Set(
		trimmedLabels.filter(
			(label, index) => label && trimmedLabels.indexOf(label) !== index,
		),
	);
	const updateOptions = (nextOptions: { id: string; text: string }[]) =>
		onUpdate({ options: nextOptions });
	const updateOption = (index: number, text: string) => {
		const nextOptions = [...options];
		nextOptions[index] = { ...nextOptions[index], text };
		updateOptions(nextOptions);
	};
	const moveOption = (index: number, direction: -1 | 1) => {
		const targetIndex = index + direction;
		if (targetIndex < 0 || targetIndex >= options.length) return;
		const nextOptions = [...options];
		[nextOptions[index], nextOptions[targetIndex]] = [
			nextOptions[targetIndex],
			nextOptions[index],
		];
		updateOptions(nextOptions);
	};

	return (
		<>
			<Field label="Pergunta">
				<Textarea
					className="min-h-16 text-xs"
					maxLength={255}
					placeholder="Faça uma pergunta..."
					value={data.question ?? ""}
					onChange={(event) => onUpdate({ question: event.target.value })}
				/>
				{!data.question?.trim() && (
					<p className="text-[10px] text-destructive">
						A pergunta não pode ficar vazia.
					</p>
				)}
				<p className="text-[10px] text-muted-foreground">
					{data.question?.length ?? 0}/255 characters
				</p>
			</Field>
			<Field label={`Opções (${options.length}/12)`}>
				<div className="flex flex-col gap-1.5">
					{options.map((option, index) => {
						const trimmedLabel = option.text.trim();
						const isDuplicate = duplicateLabels.has(trimmedLabel);
						return (
							<div key={option.id} className="flex flex-col gap-1">
								<div className="flex items-center gap-1">
									<Input
										className="h-7 flex-1 text-xs"
										maxLength={100}
										placeholder={`Opção ${index + 1}`}
										value={option.text}
										onChange={(event) =>
											updateOption(index, event.target.value)
										}
									/>
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										disabled={index === 0}
										onClick={() => moveOption(index, -1)}
										aria-label={`Mover a opção ${index + 1} para cima`}
									>
										↑
									</Button>
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										disabled={index === options.length - 1}
										onClick={() => moveOption(index, 1)}
										aria-label={`Mover a opção ${index + 1} para baixo`}
									>
										↓
									</Button>
									{options.length > 2 && (
										<Button
											type="button"
											variant="ghost"
											size="icon-xs"
											className="text-muted-foreground hover:text-destructive"
											onClick={() =>
												updateOptions(
													options.filter((item) => item.id !== option.id),
												)
											}
											aria-label={`Remover a opção ${index + 1}`}
										>
											<X className="size-3" />
										</Button>
									)}
								</div>
								{!trimmedLabel && (
									<p className="text-[10px] text-destructive">
										A opção não pode ficar vazia.
									</p>
								)}
								{isDuplicate && (
									<p className="text-[10px] text-destructive">
										Os rótulos das opções devem ser únicos.
									</p>
								)}
							</div>
						);
					})}
					{options.length < 12 && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="h-7 justify-start text-xs"
							onClick={() =>
								updateOptions([
									...options,
									{ id: createPollOptionId(), text: "" },
								])
							}
						>
							<Plus className="size-3.5" />
							Adicionar opção
						</Button>
					)}
				</div>
			</Field>
			<ReplyWaitSettings
				data={data}
				onUpdate={onUpdate}
				description="Aguarda o contato escolher uma destas opções da enquete."
			/>
		</>
	);
}

function ConditionConfig({
	data,
	onUpdate,
	allNodes,
	edges,
	currentNodeId,
}: {
	data: LogicNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
	allNodes?: Node[];
	edges?: Edge[];
	currentNodeId?: string;
}) {
	const flowVars = getFlowVariables(allNodes, edges, currentNodeId);
	const presets: Record<
		string,
		{ field: string; operator: LogicNodeData["operator"]; value: string }
	> = {
		metodo_pix: {
			field: "variables.metodo_pagamento",
			operator: "equals",
			value: "pix",
		},
		metodo_cartao: {
			field: "variables.metodo_pagamento",
			operator: "equals",
			value: "card",
		},
		metodo_boleto: {
			field: "variables.metodo_pagamento",
			operator: "equals",
			value: "boleto",
		},
		evento_pix: {
			field: "variables.evento",
			operator: "equals",
			value: "pix_gerado",
		},
		evento_pago: {
			field: "variables.evento",
			operator: "equals",
			value: "pedido_pago",
		},
		status_pago: {
			field: "variables.status_pedido",
			operator: "equals",
			value: "completed",
		},
		tem_telefone: {
			field: "variables.telefone",
			operator: "not-empty",
			value: "",
		},
		tem_bumps: {
			field: "variables.tem_bumps",
			operator: "equals",
			value: "sim",
		},
	};

	return (
		<>
			<Field label="Condição pronta (Getfy)">
				<Select
					items={{
						manual: "Manual (campo abaixo)",
						metodo_pix: "Método de pagamento é Pix",
						metodo_cartao: "Método de pagamento é cartão",
						metodo_boleto: "Método de pagamento é boleto",
						evento_pix: "Evento é Pix gerado",
						evento_pago: "Evento é pedido pago",
						status_pago: "Status registrado é pago/concluído",
						tem_telefone: "Cliente tem telefone",
						tem_bumps: "Comprou order bump",
					}}
					value="manual"
					onValueChange={(value) => {
						const preset = value ? presets[value] : undefined;
						if (preset) onUpdate(preset);
					}}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue placeholder="Escolher condição pronta" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="manual">Manual (campo abaixo)</SelectItem>
						<SelectItem value="metodo_pix">
							Método de pagamento é Pix
						</SelectItem>
						<SelectItem value="metodo_cartao">
							Método de pagamento é cartão
						</SelectItem>
						<SelectItem value="metodo_boleto">
							Método de pagamento é boleto
						</SelectItem>
						<SelectItem value="evento_pix">Evento é Pix gerado</SelectItem>
						<SelectItem value="evento_pago">Evento é pedido pago</SelectItem>
						<SelectItem value="status_pago">
							Status registrado é pago/concluído
						</SelectItem>
						<SelectItem value="tem_telefone">Cliente tem telefone</SelectItem>
						<SelectItem value="tem_bumps">Comprou order bump</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			<Field label="Campo">
				<Select
					items={Object.fromEntries(
						flowVars.map((variable) => [
							variable,
							getVariableMeta(variable).label,
						]),
					)}
					value={data.field ?? "message.text"}
					onValueChange={(value) => {
						if (value) onUpdate({ field: value });
					}}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue placeholder="Selecione a variável" />
					</SelectTrigger>
					<SelectContent>
						{flowVars.map((variable) => {
							const meta = getVariableMeta(variable);
							return (
								<SelectItem key={variable} value={variable}>
									{meta.label}
								</SelectItem>
							);
						})}
					</SelectContent>
				</Select>
			</Field>
			<Field label="Operador">
				<Select
					items={{
						equals: "é igual a",
						contains: "contém",
						"starts-with": "começa com",
						regex: "regex",
						"not-empty": "não está vazio",
						empty: "está vazio",
					}}
					value={data.operator ?? "contains"}
					onValueChange={(value) =>
						onUpdate({ operator: value as LogicNodeData["operator"] })
					}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="equals">é igual a</SelectItem>
						<SelectItem value="contains">contém</SelectItem>
						<SelectItem value="starts-with">começa com</SelectItem>
						<SelectItem value="regex">regex</SelectItem>
						<SelectItem value="not-empty">não está vazio</SelectItem>
						<SelectItem value="empty">está vazio</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			<Field label="Valor">
				<Input
					className="h-7 text-xs"
					placeholder="Valor a comparar"
					value={data.value ?? ""}
					onChange={(e) => onUpdate({ value: e.target.value })}
				/>
			</Field>
		</>
	);
}

function DelayConfig({
	data,
	onUpdate,
}: {
	data: LogicNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const mode = data.delayMode ?? "fixed";
	const unit = data.delayUnit ?? "seconds";
	const value = data.delayValue ?? data.delaySeconds ?? 5;
	const numberInput = (
		label: string,
		current: number,
		onChange: (next: number) => void,
	) => (
		<Field label={label}>
			<Input
				className="h-7 text-xs"
				type="number"
				min={0}
				value={current}
				onChange={(e) => onChange(Number.parseInt(e.target.value, 10) || 0)}
			/>
		</Field>
	);
	return (
		<>
			<Field label="Modo de espera">
				<Select
					items={{
						fixed: "Tempo fixo",
						random: "Tempo aleatório (entre mínimo e máximo)",
					}}
					value={mode}
					onValueChange={(next) =>
						onUpdate({
							delayMode: next as LogicNodeData["delayMode"],
							delayValue: value,
							delayMin: data.delayMin ?? value,
							delayMax: data.delayMax ?? value,
							delayUnit: unit,
						})
					}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="fixed">Tempo fixo</SelectItem>
						<SelectItem value="random">
							Tempo aleatório (entre mínimo e máximo)
						</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			<Field label="Unidade">
				<Select
					items={{
						seconds: "Segundos",
						minutes: "Minutos",
						hours: "Horas",
					}}
					value={unit}
					onValueChange={(next) =>
						onUpdate({ delayUnit: next as LogicNodeData["delayUnit"] })
					}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="seconds">Segundos</SelectItem>
						<SelectItem value="minutes">Minutos</SelectItem>
						<SelectItem value="hours">Horas</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			{mode === "random" ? (
				<>
					{numberInput("Mínimo", data.delayMin ?? value, (next) =>
						onUpdate({ delayMin: next }),
					)}
					{numberInput("Máximo", data.delayMax ?? value, (next) =>
						onUpdate({ delayMax: next }),
					)}
					<p className="text-[10px] text-muted-foreground">
						A cada execução, espera um tempo sorteado entre o mínimo e o máximo
						(atraso inteligente, como no UaiFlow).
					</p>
				</>
			) : (
				numberInput("Aguardar", value, (next) =>
					onUpdate({
						delayValue: next,
						delayMode: "fixed",
						delayUnit: unit,
						delaySeconds:
							unit === "hours"
								? next * 3600
								: unit === "minutes"
									? next * 60
									: next,
					}),
				)
			)}
		</>
	);
}

function SetVariableConfig({
	data,
	onUpdate,
}: {
	data: LogicNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<>
			<Field label="Nome da variável">
				<Input
					className="h-7 text-xs"
					placeholder="minhaVariavel"
					value={data.variableName ?? ""}
					onChange={(e) => onUpdate({ variableName: e.target.value })}
				/>
			</Field>
			<Field label="Valor">
				<Input
					className="h-7 text-xs"
					placeholder="Valor"
					value={data.variableValue ?? ""}
					onChange={(e) => onUpdate({ variableValue: e.target.value })}
				/>
			</Field>
		</>
	);
}

function createWarningId() {
	return globalThis.crypto?.randomUUID?.() ?? `warning-${Date.now()}`;
}

function ReplyWaitSettings({
	data,
	onUpdate,
	description,
}: {
	data: {
		timeoutMinutes?: number;
		replyWarnings?: WaitForReplyWarning[];
	};
	onUpdate: (d: Partial<FlowNodeData>) => void;
	description: string;
}) {
	const timeoutMinutes = data.timeoutMinutes ?? 1440;
	const warnings = data.replyWarnings ?? [];
	const updateWarnings = useCallback(
		(nextWarnings: WaitForReplyWarning[]) => {
			onUpdate({ replyWarnings: nextWarnings });
		},
		[onUpdate],
	);

	return (
		<>
			<Field label="Tempo limite (minutos)">
				<Input
					className="h-7 text-xs"
					min={1}
					max={10_080}
					type="number"
					value={timeoutMinutes}
					onChange={(e) =>
						onUpdate({
							timeoutMinutes: Number.parseInt(e.target.value, 10) || 1,
						})
					}
				/>
				<p className="text-[10px] text-muted-foreground">{description}</p>
			</Field>
			<Field label="Avisos antes do tempo limite">
				<div className="flex flex-col gap-2">
					{warnings.map((warning, index) => {
						const invalidTime =
							!Number.isInteger(warning.afterMinutes) ||
							warning.afterMinutes < 1 ||
							warning.afterMinutes >= timeoutMinutes;
						const invalidMessage = warning.message.trim().length === 0;
						return (
							<div
								key={warning.id}
								className="flex flex-col gap-2 rounded-md border p-2"
							>
								<div className="flex items-center gap-2">
									<Input
										className="h-7 text-xs"
										min={1}
										max={Math.max(timeoutMinutes - 1, 1)}
										type="number"
										value={warning.afterMinutes}
										onChange={(e) => {
											const nextWarnings = [...warnings];
											nextWarnings[index] = {
												...warning,
												afterMinutes: Number.parseInt(e.target.value, 10) || 1,
											};
											updateWarnings(nextWarnings);
										}}
									/>
									<span className="whitespace-nowrap text-[10px] text-muted-foreground">
										minutos de espera
									</span>
									<Button
										type="button"
										variant="ghost"
										size="icon"
										className="size-7"
										onClick={() =>
											updateWarnings(
												warnings.filter((item) => item.id !== warning.id),
											)
										}
									>
										<Trash2 className="size-3.5" />
									</Button>
								</div>
								<Textarea
									className="min-h-16 text-xs"
									placeholder="Ainda está aí? Responda antes que esta sessão expire."
									value={warning.message}
									onChange={(e) => {
										const nextWarnings = [...warnings];
										nextWarnings[index] = {
											...warning,
											message: e.target.value,
										};
										updateWarnings(nextWarnings);
									}}
								/>
								{(invalidTime || invalidMessage) && (
									<p className="text-[10px] text-destructive">
										{invalidTime
											? "O tempo do aviso deve ser anterior ao tempo limite."
											: "A mensagem do aviso não pode ficar vazia."}
									</p>
								)}
							</div>
						);
					})}
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="h-7 justify-start text-xs"
						onClick={() =>
							updateWarnings([
								...warnings,
								{
									id: createWarningId(),
									afterMinutes: Math.min(5, Math.max(timeoutMinutes - 1, 1)),
									message: "",
								},
							])
						}
					>
						<Plus className="size-3.5" />
						Adicionar aviso
					</Button>
				</div>
				<p className="text-[10px] text-muted-foreground">
					Os avisos só são enviados se a pessoa ainda não tiver respondido.
				</p>
			</Field>
		</>
	);
}

function WaitForReplyConfig({
	data,
	onUpdate,
}: {
	data: LogicNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<>
			<Field label="Nome da variável">
				<Input
					className="h-7 text-xs"
					placeholder="resposta"
					value={data.variableName ?? "reply"}
					onChange={(e) => onUpdate({ variableName: e.target.value })}
				/>
			</Field>
			<ReplyWaitSettings
				data={data}
				onUpdate={onUpdate}
				description="Pausa apenas para o mesmo contato do WhatsApp no mesmo dispositivo."
			/>
		</>
	);
}

function ForwardConfig({
	data,
	onUpdate,
}: {
	data: ActionNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const forwardData = data as ActionNodeData & { messageTemplate?: string };

	return (
		<>
			<Field label="Encaminhar para">
				<ContactCombobox
					value={data.targetNumber ?? ""}
					onChange={(jid) => onUpdate({ targetNumber: jid })}
					includeGroups={false}
					placeholder="Selecione o contato..."
				/>
			</Field>
			<Field label="Ou informe o número manualmente">
				<Input
					className="h-7 text-xs"
					placeholder="5511999999999"
					value={data.targetNumber ?? ""}
					onChange={(e) => onUpdate({ targetNumber: e.target.value })}
				/>
			</Field>
			<Field label="Modelo da mensagem (opcional)">
				<Textarea
					className="min-h-[48px] text-xs"
					placeholder="Deixe vazio para encaminhar a mensagem original"
					value={forwardData.messageTemplate ?? ""}
					onChange={(e) =>
						onUpdate({
							...data,
							messageTemplate: e.target.value,
						} as Partial<ActionNodeData>)
					}
				/>
			</Field>
		</>
	);
}

function createWebhookHeaderId() {
	return globalThis.crypto?.randomUUID?.() ?? `header-${Date.now()}`;
}

function getWebhookHeaders(
	value: ActionNodeData["webhookHeaders"],
): WebhookHeader[] {
	if (Array.isArray(value)) return value;
	if (value && typeof value === "object") {
		return Object.entries(value).map(([key, item]) => ({
			id: createWebhookHeaderId(),
			key,
			value: String(item ?? ""),
		}));
	}
	return [];
}

function getWebhookAuth(
	value: ActionNodeData["webhookAuth"],
): WebhookAuthConfig {
	return value ?? { type: "none" };
}

function WebhookCallConfig({
	data,
	onUpdate,
}: {
	data: ActionNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const auth = getWebhookAuth(data.webhookAuth);
	const headers = getWebhookHeaders(data.webhookHeaders);
	const updateHeader = (index: number, patch: Partial<WebhookHeader>) => {
		const nextHeaders = [...headers];
		nextHeaders[index] = { ...nextHeaders[index], ...patch };
		onUpdate({ webhookHeaders: nextHeaders } as Partial<ActionNodeData>);
	};
	const updateAuth = (nextAuth: WebhookAuthConfig) => {
		onUpdate({ webhookAuth: nextAuth } as Partial<ActionNodeData>);
	};

	return (
		<>
			<Field label="Método">
				<Select
					items={{ GET: "GET", POST: "POST", PUT: "PUT" }}
					value={data.webhookMethod ?? "POST"}
					onValueChange={(value) =>
						onUpdate({
							webhookMethod: value as ActionNodeData["webhookMethod"],
						})
					}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="GET">GET</SelectItem>
						<SelectItem value="POST">POST</SelectItem>
						<SelectItem value="PUT">PUT</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			<Field label="URL">
				<Input
					className="h-7 text-xs"
					placeholder="https://..."
					value={data.webhookUrl ?? ""}
					onChange={(e) => onUpdate({ webhookUrl: e.target.value })}
				/>
			</Field>
			<Field label="Autenticação">
				<div className="flex flex-col gap-2">
					<Select
						items={{
							none: "Nenhuma",
							bearer: "Bearer token",
							basic: "Autenticação básica",
							api_key: "Chave de API",
						}}
						value={auth.type}
						onValueChange={(value) => {
							if (value === "bearer") updateAuth({ type: "bearer" });
							else if (value === "basic")
								updateAuth({ type: "basic", username: "" });
							else if (value === "api_key") {
								updateAuth({ type: "api_key", apiKeyName: "X-API-Key" });
							} else updateAuth({ type: "none" });
						}}
					>
						<SelectTrigger className="h-7 w-full text-xs" size="sm">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="none">Nenhuma</SelectItem>
							<SelectItem value="bearer">Bearer token</SelectItem>
							<SelectItem value="basic">Autenticação básica</SelectItem>
							<SelectItem value="api_key">Chave de API</SelectItem>
						</SelectContent>
					</Select>
					{auth.type === "bearer" && (
						<Input
							className="h-7 text-xs"
							placeholder={
								auth.hasSecret ? "Token salvo, sem alteração" : "Token Bearer"
							}
							type="password"
							value={auth.secretValue ?? ""}
							onChange={(e) =>
								updateAuth({ ...auth, secretValue: e.target.value })
							}
						/>
					)}
					{auth.type === "basic" && (
						<div className="grid grid-cols-2 gap-2">
							<Input
								className="h-7 text-xs"
								placeholder="Usuário"
								value={auth.username ?? ""}
								onChange={(e) =>
									updateAuth({ ...auth, username: e.target.value })
								}
							/>
							<Input
								className="h-7 text-xs"
								placeholder={
									auth.hasSecret ? "Senha salva, sem alteração" : "Senha"
								}
								type="password"
								value={auth.secretValue ?? ""}
								onChange={(e) =>
									updateAuth({ ...auth, secretValue: e.target.value })
								}
							/>
						</div>
					)}
					{auth.type === "api_key" && (
						<div className="grid grid-cols-2 gap-2">
							<Input
								className="h-7 text-xs"
								placeholder="X-API-Key"
								value={auth.apiKeyName ?? ""}
								onChange={(e) =>
									updateAuth({ ...auth, apiKeyName: e.target.value })
								}
							/>
							<Input
								className="h-7 text-xs"
								placeholder={
									auth.hasSecret
										? "Chave salva, sem alteração"
										: "Valor da chave de API"
								}
								type="password"
								value={auth.secretValue ?? ""}
								onChange={(e) =>
									updateAuth({ ...auth, secretValue: e.target.value })
								}
							/>
						</div>
					)}
					<p className="text-[10px] text-muted-foreground">
						Os segredos de autenticação são criptografados ao salvar. Use
						cabeçalhos personalizados só para valores que não sejam segredo.
					</p>
				</div>
			</Field>
			<Field label="Cabeçalhos personalizados">
				<div className="flex flex-col gap-2">
					{headers.map((header, index) => (
						<div key={header.id} className="flex items-center gap-2">
							<Input
								className="h-7 text-xs"
								placeholder="Cabeçalho"
								value={header.key}
								onChange={(e) => updateHeader(index, { key: e.target.value })}
							/>
							<Input
								className="h-7 text-xs"
								placeholder="Valor"
								value={header.value}
								onChange={(e) => updateHeader(index, { value: e.target.value })}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								className="size-7 shrink-0"
								onClick={() =>
									onUpdate({
										webhookHeaders: headers.filter(
											(item) => item.id !== header.id,
										),
									} as Partial<ActionNodeData>)
								}
							>
								<Trash2 className="size-3.5" />
							</Button>
						</div>
					))}
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="h-7 justify-start text-xs"
						onClick={() =>
							onUpdate({
								webhookHeaders: [
									...headers,
									{ id: createWebhookHeaderId(), key: "", value: "" },
								],
							} as Partial<ActionNodeData>)
						}
					>
						<Plus className="size-3.5" />
						Adicionar cabeçalho
					</Button>
				</div>
			</Field>
		</>
	);
}

function TagNameConfig({
	tagName,
	hint,
	onUpdate,
}: {
	tagName?: string;
	hint: string;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const trpc = useTRPC();
	const { data: tags = [] } = useSuspenseQuery(
		trpc.contact.listTags.queryOptions(),
	);
	return (
		<Field label="Nome da tag">
			<Input
				className="h-7 text-xs"
				placeholder="ex.: aguardando-pagamento"
				list="flow-tag-names"
				maxLength={64}
				value={tagName ?? ""}
				onChange={(e) => onUpdate({ tagName: e.target.value })}
			/>
			<datalist id="flow-tag-names">
				{tags.map((tag) => (
					<option key={tag.id} value={tag.name} />
				))}
			</datalist>
			<p className="text-[10px] text-muted-foreground">{hint}</p>
		</Field>
	);
}

function SendEmailConfig({
	data,
	onUpdate,
}: {
	data: ActionNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<>
			<Field label="Para (opcional)">
				<Input
					className="h-7 text-xs"
					placeholder="{{email}} — e-mail do contato"
					value={data.emailTo ?? ""}
					onChange={(e) => onUpdate({ emailTo: e.target.value })}
				/>
				<p className="text-[10px] text-muted-foreground">
					Vazio usa a variável {"{{email}}"} do contato. Aceita variáveis, ex.:{" "}
					{"{{variables.email}}"}.
				</p>
			</Field>
			<Field label="Assunto">
				<Input
					className="h-7 text-xs"
					placeholder="ex.: Seu pedido foi aprovado"
					value={data.emailSubject ?? ""}
					onChange={(e) => onUpdate({ emailSubject: e.target.value })}
				/>
			</Field>
			<Field label="Corpo do e-mail">
				<Textarea
					className="min-h-[80px] text-xs"
					placeholder={
						"Olá!\n\nUse {{variavel}} para inserir valores do fluxo."
					}
					value={data.emailBody ?? ""}
					onChange={(e) => onUpdate({ emailBody: e.target.value })}
				/>
				<p className="text-[10px] text-muted-foreground">
					Enviado pelo SMTP configurado nas configurações. Assunto e corpo
					aceitam {"{{variavel}}"}.
				</p>
			</Field>
		</>
	);
}

function IgTextField({
	data,
	label,
	placeholder,
	onUpdate,
}: {
	data: ActionNodeData;
	label: string;
	placeholder: string;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<Field label={label}>
			<Textarea
				className="min-h-[80px] text-xs"
				placeholder={placeholder}
				value={data.igText ?? ""}
				onChange={(e) => onUpdate({ igText: e.target.value })}
			/>
			<p className="text-[10px] text-muted-foreground">
				Aceita variáveis: {"{{username}}"}, {"{{nome}}"}, {"{{comentario}}"}.
			</p>
		</Field>
	);
}

function IgSendDmConfig({
	data,
	onUpdate,
}: {
	data: ActionNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<>
			<IgTextField
				data={data}
				label="Texto da DM"
				placeholder="Oi, {{username}}! Toque no botão para receber o link."
				onUpdate={onUpdate}
			/>
			<Field label="Modo de envio">
				<Select
					items={{
						auto: "Automático (resposta privada no comentário, depois DM)",
						dm: "Sempre DM",
						private_reply: "Sempre resposta privada ao comentário",
					}}
					value={data.igDmMode ?? "auto"}
					onValueChange={(value) =>
						onUpdate({
							igDmMode: value as ActionNodeData["igDmMode"],
						})
					}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="auto">
							Automático (resposta privada no comentário, depois DM)
						</SelectItem>
						<SelectItem value="dm">Sempre DM</SelectItem>
						<SelectItem value="private_reply">
							Sempre resposta privada ao comentário
						</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			<Field label="Botão de link (opcional)">
				<Input
					className="h-7 text-xs"
					placeholder="Rótulo, ex.: Abrir link"
					value={data.igButtonLabel ?? ""}
					onChange={(e) => onUpdate({ igButtonLabel: e.target.value })}
				/>
				<Input
					className="mt-1 h-7 text-xs"
					placeholder="https://..."
					value={data.igButtonUrl ?? ""}
					onChange={(e) => onUpdate({ igButtonUrl: e.target.value })}
				/>
			</Field>
			<Field label="Resposta rápida (opcional, sem botão de link)">
				<Input
					className="h-7 text-xs"
					placeholder="ex.: Quero receber"
					value={data.igQuickReplyLabel ?? ""}
					onChange={(e) => onUpdate({ igQuickReplyLabel: e.target.value })}
				/>
				<p className="text-[10px] text-muted-foreground">
					Combine com o bloco Aguardar resposta para continuar o fluxo quando a
					pessoa tocar.
				</p>
			</Field>
		</>
	);
}

function IgSendMediaConfig({
	data,
	onUpdate,
}: {
	data: ActionNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<>
			<Field label="Tipo de mídia">
				<Select
					items={{
						image: "Imagem",
						gif: "GIF (enviado como imagem)",
						video: "Vídeo",
						audio: "Áudio",
					}}
					value={data.igMediaType ?? "image"}
					onValueChange={(value) =>
						onUpdate({
							igMediaType: value as ActionNodeData["igMediaType"],
						})
					}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="image">Imagem</SelectItem>
						<SelectItem value="gif">GIF (enviado como imagem)</SelectItem>
						<SelectItem value="video">Vídeo</SelectItem>
						<SelectItem value="audio">Áudio</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			<Field label="URL pública da mídia">
				<Input
					className="h-7 text-xs"
					placeholder="https://..."
					value={data.igMediaUrl ?? ""}
					onChange={(e) => onUpdate({ igMediaUrl: e.target.value })}
				/>
			</Field>
			<IgTextField
				data={data}
				label="Texto antes da mídia (opcional)"
				placeholder="Olha isso, {{username}}!"
				onUpdate={onUpdate}
			/>
		</>
	);
}

function IgPublicReplyConfig({
	data,
	onUpdate,
}: {
	data: ActionNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const texts = data.igPublicReplies?.length
		? data.igPublicReplies
		: [data.igText ?? ""];
	const updateTexts = (next: string[]) => onUpdate({ igPublicReplies: next });
	return (
		<>
			<Field label="Modo de rotação">
				<Select
					items={{
						random: "Rotação aleatória entre os textos",
						fixed: "Sempre o primeiro texto",
					}}
					value={data.igPublicReplyMode ?? "random"}
					onValueChange={(value) =>
						onUpdate({
							igPublicReplyMode: value as ActionNodeData["igPublicReplyMode"],
						})
					}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="random">
							Rotação aleatória entre os textos
						</SelectItem>
						<SelectItem value="fixed">Sempre o primeiro texto</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			<div className="flex flex-col gap-1">
				<div className="flex items-center justify-between">
					<span className="text-[10px] text-muted-foreground">
						Textos da resposta pública ({texts.length})
					</span>
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						onClick={() => updateTexts([...texts, ""])}
						aria-label="Adicionar texto"
					>
						<Plus className="size-3" />
					</Button>
				</div>
				{texts.map((item, index) => (
					<div key={index} className="flex items-start gap-1">
						<Textarea
							className="min-h-[44px] flex-1 text-xs"
							placeholder="Te chamei na DM, {{username}}!"
							value={item}
							onChange={(e) => {
								const next = [...texts];
								next[index] = e.target.value;
								updateTexts(next);
							}}
						/>
						{texts.length > 1 && (
							<Button
								type="button"
								variant="ghost"
								size="icon-xs"
								className="text-muted-foreground hover:text-destructive"
								onClick={() => updateTexts(texts.filter((_, i) => i !== index))}
								aria-label="Remover texto"
							>
								<X className="size-3" />
							</Button>
						)}
					</div>
				))}
				<p className="text-[10px] text-muted-foreground">
					Variar o texto evita respostas repetidas no comentário. Aceita{" "}
					{"{{username}}"} e {"{{comentario}}"}.
				</p>
			</div>
		</>
	);
}

function IgButtonsConfig({
	data,
	onUpdate,
}: {
	data: ActionNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const buttons = data.igButtons ?? [];
	const updateButtons = (next: NonNullable<ActionNodeData["igButtons"]>) =>
		onUpdate({ igButtons: next });
	const patchButton = (
		index: number,
		patch: Partial<NonNullable<ActionNodeData["igButtons"]>[number]>,
	) => {
		const next = [...buttons];
		next[index] = { ...next[index], ...patch } as (typeof next)[number];
		updateButtons(next);
	};
	return (
		<>
			<IgTextField
				data={data}
				label="Texto da mensagem"
				placeholder="Escolha uma opção abaixo, {{username}}"
				onUpdate={onUpdate}
			/>
			<div className="flex flex-col gap-2">
				<div className="flex items-center justify-between">
					<span className="text-[10px] text-muted-foreground">
						Botões ({buttons.length}/3)
					</span>
					{buttons.length < 3 && (
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							onClick={() =>
								updateButtons([
									...buttons,
									{
										id: `btn_${Date.now()}`,
										title: "",
										kind: "postback",
										payload: `opcao_${buttons.length + 1}`,
									},
								])
							}
							aria-label="Adicionar botão"
						>
							<Plus className="size-3" />
						</Button>
					)}
				</div>
				{buttons.map((button, index) => (
					<div
						key={button.id}
						className="flex flex-col gap-1 rounded-md border p-2"
					>
						<div className="flex items-center gap-1">
							<Input
								className="h-7 flex-1 text-xs"
								maxLength={20}
								placeholder={`Botão ${index + 1} (máx. 20 caracteres)`}
								value={button.title}
								onChange={(e) => patchButton(index, { title: e.target.value })}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon-xs"
								className="text-muted-foreground hover:text-destructive"
								onClick={() =>
									updateButtons(buttons.filter((_, i) => i !== index))
								}
								aria-label="Remover botão"
							>
								<X className="size-3" />
							</Button>
						</div>
						<Select
							items={{
								postback: "Payload (ramifica o fluxo ao tocar)",
								web_url: "Link (abre uma URL)",
							}}
							value={button.kind}
							onValueChange={(value) =>
								patchButton(index, {
									kind: value as "web_url" | "postback",
								})
							}
						>
							<SelectTrigger className="h-7 w-full text-xs" size="sm">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="postback">
									Payload (ramifica o fluxo ao tocar)
								</SelectItem>
								<SelectItem value="web_url">Link (abre uma URL)</SelectItem>
							</SelectContent>
						</Select>
						{button.kind === "postback" ? (
							<Input
								className="h-7 text-xs"
								placeholder="Payload, ex.: etapa:bonus"
								value={button.payload ?? ""}
								onChange={(e) =>
									patchButton(index, { payload: e.target.value })
								}
							/>
						) : (
							<Input
								className="h-7 text-xs"
								placeholder="https://..."
								value={button.url ?? ""}
								onChange={(e) => patchButton(index, { url: e.target.value })}
							/>
						)}
					</div>
				))}
				<p className="text-[10px] text-muted-foreground">
					Botão de payload: o fluxo aguarda o toque e segue pela saída daquela
					opção no canvas. Botão de link não aguarda resposta.
				</p>
			</div>
			<Button
				type="button"
				variant="outline"
				size="sm"
				className="h-7 text-xs"
				onClick={() =>
					onUpdate({
						igText:
							data.igText ||
							"Para receber, siga o perfil e toque em Já Segui 👇",
						igButtons: [
							{
								id: `btn_${Date.now()}_seguir`,
								title: "🔗 Seguir Agora",
								kind: "web_url",
								url: "{{perfil_conta_url}}",
							},
							{
								id: `btn_${Date.now()}_segui`,
								title: "✅ Já Segui",
								kind: "postback",
								payload: "ja_segui",
							},
						],
					})
				}
			>
				Usar botões Seguir Agora / Já Segui
			</Button>
			<ReplyWaitSettings
				data={data}
				onUpdate={onUpdate}
				description="Tempo aguardando o toque num botão de payload."
			/>
		</>
	);
}

function IgQuickRepliesConfig({
	data,
	onUpdate,
}: {
	data: ActionNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const replies = data.igQuickReplies ?? [];
	const updateReplies = (next: NonNullable<ActionNodeData["igQuickReplies"]>) =>
		onUpdate({ igQuickReplies: next });
	const patchReply = (
		index: number,
		patch: Partial<NonNullable<ActionNodeData["igQuickReplies"]>[number]>,
	) => {
		const next = [...replies];
		next[index] = { ...next[index], ...patch } as (typeof next)[number];
		updateReplies(next);
	};
	return (
		<>
			<IgTextField
				data={data}
				label="Texto da pergunta"
				placeholder="Você quer receber o link, {{username}}?"
				onUpdate={onUpdate}
			/>
			<div className="flex flex-col gap-2">
				<div className="flex items-center justify-between">
					<span className="text-[10px] text-muted-foreground">
						Respostas rápidas ({replies.length}/13)
					</span>
					{replies.length < 13 && (
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							onClick={() =>
								updateReplies([
									...replies,
									{
										id: `qr_${Date.now()}`,
										title: "",
										payload: `opcao_${replies.length + 1}`,
									},
								])
							}
							aria-label="Adicionar resposta rápida"
						>
							<Plus className="size-3" />
						</Button>
					)}
				</div>
				{replies.map((reply, index) => (
					<div
						key={reply.id}
						className="flex flex-col gap-1 rounded-md border p-2"
					>
						<div className="flex items-center gap-1">
							<Input
								className="h-7 flex-1 text-xs"
								maxLength={20}
								placeholder={`Resposta ${index + 1} (máx. 20 caracteres)`}
								value={reply.title}
								onChange={(e) => patchReply(index, { title: e.target.value })}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon-xs"
								className="text-muted-foreground hover:text-destructive"
								onClick={() =>
									updateReplies(replies.filter((_, i) => i !== index))
								}
								aria-label="Remover resposta rápida"
							>
								<X className="size-3" />
							</Button>
						</div>
						<Input
							className="h-7 text-xs"
							placeholder="Payload, ex.: quero_receber"
							value={reply.payload}
							onChange={(e) => patchReply(index, { payload: e.target.value })}
						/>
					</div>
				))}
				<p className="text-[10px] text-muted-foreground">
					O fluxo aguarda a pessoa tocar numa resposta e segue pela saída
					daquela opção no canvas.
				</p>
			</div>
			<ReplyWaitSettings
				data={data}
				onUpdate={onUpdate}
				description="Tempo aguardando o toque numa resposta rápida."
			/>
		</>
	);
}

function IgLinkConfig({
	data,
	onUpdate,
}: {
	data: ActionNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<>
			<IgTextField
				data={data}
				label="Texto com link"
				placeholder="Aqui está o seu acesso, {{username}} 👇"
				onUpdate={onUpdate}
			/>
			<Field label="Botão do link">
				<Input
					className="h-7 text-xs"
					maxLength={20}
					placeholder="Ex.: Acessar agora"
					value={data.igButtonLabel ?? ""}
					onChange={(e) => onUpdate({ igButtonLabel: e.target.value })}
				/>
			</Field>
			<Field label="URL">
				<Input
					className="h-7 text-xs"
					placeholder="https://..."
					value={data.igButtonUrl ?? ""}
					onChange={(e) => onUpdate({ igButtonUrl: e.target.value })}
				/>
			</Field>
		</>
	);
}

function IgConnectFlowConfig({
	data,
	flowId,
	onUpdate,
}: {
	data: ActionNodeData;
	flowId: string;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const flowsQuery = useQuery(
		trpc.flow.list.queryOptions({ tenantId: organization.id }),
	);
	const flows = (flowsQuery.data ?? []).filter((item) => item.id !== flowId);
	return (
		<>
			<Field label="Fluxo de destino">
				<Select
					items={Object.fromEntries(
						flows.map((item) => [
							item.id,
							`${item.name}${item.status !== "active" ? " (inativo)" : ""}`,
						]),
					)}
					value={data.igTargetFlowId || undefined}
					onValueChange={(value) => {
						if (!value) return;
						const target = flows.find((item) => item.id === value);
						onUpdate({
							igTargetFlowId: value,
							igTargetFlowName: target?.name ?? "",
						});
					}}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue placeholder="Escolha o outro fluxo" />
					</SelectTrigger>
					<SelectContent>
						{flows.map((item) => (
							<SelectItem key={item.id} value={item.id}>
								{item.name}
								{item.status !== "active" ? " (inativo)" : ""}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</Field>
			<p className="text-[10px] text-muted-foreground">
				Ao chegar aqui, a pessoa pula para o outro fluxo (mesma conta do
				Instagram, mesmas variáveis e tags) e este fluxo termina. O fluxo de
				destino precisa estar ativo e vinculado à mesma conta.
			</p>
		</>
	);
}

function IgFollowerConditionConfig({
	data,
	onUpdate,
}: {
	data: LogicNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	return (
		<>
			<p className="text-[10px] text-muted-foreground">
				Consulta a Meta na execução: segue pela saída “sim” se a pessoa segue o
				perfil conectado; senão, pela saída “não”.
			</p>
			<Field label="Portão de seguidor (opcional)">
				<Textarea
					className="min-h-[64px] text-xs"
					placeholder="Mensagem para quem não segue. Vazio = só ramifica sim/não."
					value={data.igGateText ?? ""}
					onChange={(e) => onUpdate({ igGateText: e.target.value })}
				/>
			</Field>
			{data.igGateText?.trim() ? (
				<>
					<Field label="Botão para seguir">
						<Input
							className="h-7 text-xs"
							maxLength={20}
							placeholder="🔗 Seguir Agora"
							value={data.igGateFollowLabel ?? ""}
							onChange={(e) => onUpdate({ igGateFollowLabel: e.target.value })}
						/>
					</Field>
					<Field label="URL do perfil (vazio = perfil da conta conectada)">
						<Input
							className="h-7 text-xs"
							placeholder="{{perfil_conta_url}}"
							value={data.igGateFollowUrl ?? ""}
							onChange={(e) => onUpdate({ igGateFollowUrl: e.target.value })}
						/>
					</Field>
					<Field label="Botão de confirmação">
						<Input
							className="h-7 text-xs"
							maxLength={20}
							placeholder="✅ Já Segui"
							value={data.igGateConfirmLabel ?? ""}
							onChange={(e) => onUpdate({ igGateConfirmLabel: e.target.value })}
						/>
					</Field>
					<ReplyWaitSettings
						data={data}
						onUpdate={onUpdate}
						description="Tempo aguardando o toque em “Já Segui”; ao tocar, confere de novo se segue."
					/>
					<p className="text-[10px] text-muted-foreground">
						Quem não segue recebe a mensagem com os botões e o fluxo aguarda o
						“Já Segui” para conferir novamente. Ligue a saída “sim” na entrega e
						a “não” no que acontece se desistir.
					</p>
				</>
			) : null}
		</>
	);
}

function IgMediaPicker({
	data,
	deviceId,
	onUpdate,
}: {
	data: TriggerNodeData;
	deviceId?: string | null;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const selectedIds = [
		...new Set([
			...(data.postIds ?? []),
			...(data.postId?.trim() ? [data.postId.trim()] : []),
		]),
	];
	const [specific, setSpecific] = useState(selectedIds.length > 0);
	const [manualId, setManualId] = useState("");
	const mediaQuery = useQuery({
		...trpc.instagram.listMedia.queryOptions({
			tenantId: organization.id,
			deviceId: deviceId ?? null,
		}),
		enabled: specific,
	});
	const midias = mediaQuery.data?.midias ?? [];
	const setSelected = (ids: string[]) =>
		onUpdate({ postIds: ids, postId: ids[0] ?? "" });
	const toggle = (id: string) =>
		setSelected(
			selectedIds.includes(id)
				? selectedIds.filter((item) => item !== id)
				: [...selectedIds, id],
		);
	return (
		<div className="flex flex-col gap-2">
			<Field label="Post / Reel / Story">
				<Select
					items={{
						all: "Todos os posts/stories",
						specific: "Específicos (escolher)",
					}}
					value={specific ? "specific" : "all"}
					onValueChange={(value) => {
						if (value === "all") {
							setSpecific(false);
							setSelected([]);
						} else {
							setSpecific(true);
						}
					}}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="all">Todos os posts/stories</SelectItem>
						<SelectItem value="specific">Específicos (escolher)</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			{specific && (
				<>
					{selectedIds.length > 0 && (
						<p className="text-[10px] text-muted-foreground">
							{selectedIds.length} selecionado(s): {selectedIds.join(", ")}
						</p>
					)}
					{mediaQuery.isLoading ? (
						<p className="text-[10px] text-muted-foreground">
							Carregando posts, reels e stories da conta...
						</p>
					) : mediaQuery.data?.erro ? (
						<p className="text-[10px] text-muted-foreground">
							{mediaQuery.data.erro}. Você ainda pode colar o ID da mídia
							abaixo.
						</p>
					) : midias.length === 0 ? (
						<p className="text-[10px] text-muted-foreground">
							Nenhum post, reel ou story ativo retornado pela Meta.
						</p>
					) : (
						<div className="flex max-h-64 flex-col gap-1 overflow-y-auto pr-1">
							{midias.map((midia) => {
								const selected = selectedIds.includes(midia.id);
								const imageUrl = midia.thumbnailUrl || midia.mediaUrl;
								return (
									<button
										key={midia.id}
										type="button"
										onClick={() => toggle(midia.id)}
										className={`flex items-center gap-2 rounded-md border p-1.5 text-left text-[10px] ${
											selected
												? "border-emerald-500 bg-emerald-500/10"
												: "border-border hover:bg-muted/50"
										}`}
									>
										{imageUrl ? (
											<img
												alt=""
												src={imageUrl}
												className="size-10 shrink-0 rounded object-cover"
												onError={(event) => {
													event.currentTarget.style.display = "none";
												}}
											/>
										) : (
											<span className="grid size-10 shrink-0 place-items-center rounded bg-muted text-muted-foreground">
												{midia.isStory ? "Story" : "Mídia"}
											</span>
										)}
										<span className="min-w-0 flex-1">
											<span className="block font-medium">
												{midia.isStory
													? "Story"
													: midia.mediaType === "VIDEO"
														? "Reel/vídeo"
														: midia.mediaType === "CAROUSEL_ALBUM"
															? "Carrossel"
															: "Post"}
												{selected ? " · selecionado" : ""}
											</span>
											<span className="block truncate text-muted-foreground">
												{midia.caption || midia.id}
											</span>
										</span>
									</button>
								);
							})}
						</div>
					)}
					<div className="flex gap-1">
						<Input
							className="h-7 flex-1 text-xs"
							placeholder="Ou cole o ID da mídia"
							value={manualId}
							onChange={(e) => setManualId(e.target.value)}
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="h-7 text-xs"
							onClick={() => {
								const id = manualId.trim();
								if (id && !selectedIds.includes(id)) {
									setSelected([...selectedIds, id]);
								}
								setManualId("");
							}}
						>
							Adicionar
						</Button>
					</div>
					{selectedIds.length > 0 && (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							className="h-6 w-fit px-1 text-[10px]"
							onClick={() => setSelected([])}
						>
							Limpar seleção
						</Button>
					)}
				</>
			)}
		</div>
	);
}

function TriggerInstagramConfig({
	data,
	deviceId,
	onUpdate,
}: {
	data: TriggerNodeData;
	deviceId?: string | null;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const isComment = data.triggerKind === "instagram_comment";
	const isStory = data.triggerKind === "instagram_story";
	return (
		<>
			<Field label="Correspondência da palavra-chave">
				<Select
					items={{
						contains: "Contém a palavra-chave",
						exact: "Texto exato",
						any: "Qualquer texto",
					}}
					value={data.matchType ?? "contains"}
					onValueChange={(value) =>
						onUpdate({
							matchType: value as TriggerNodeData["matchType"],
						})
					}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="contains">Contém a palavra-chave</SelectItem>
						<SelectItem value="exact">Texto exato</SelectItem>
						<SelectItem value="any">Qualquer texto</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			{data.matchType !== "any" && (
				<TriggerKeywordConfig data={data} onUpdate={onUpdate} />
			)}
			{(isComment || isStory) && (
				<IgMediaPicker data={data} deviceId={deviceId} onUpdate={onUpdate} />
			)}
			<Field label="Gatilho por tag (opcional)">
				<Input
					className="h-7 text-xs"
					placeholder="Tags separadas por vírgula, ex.: quente, vip"
					value={(data.tagNames ?? []).join(", ")}
					onChange={(e) =>
						onUpdate({
							tagNames: e.target.value
								.split(",")
								.map((item) => item.trim())
								.filter(Boolean),
						})
					}
				/>
				<p className="text-[10px] text-muted-foreground">
					Vazio = qualquer pessoa. Com tags, só dispara para quem já tiver pelo
					menos uma delas.
				</p>
			</Field>
			<p className="text-[10px] text-muted-foreground">
				Configure a resposta nos blocos do Instagram: Resposta pública com
				rotação, Responder no privado, Botão/link/payload, Respostas rápidas e o
				portão de seguidor no bloco Segue o perfil? (Seguir Agora / Já Segui). O
				fluxo precisa estar vinculado à conta do Instagram (campo Dispositivo do
				fluxo) e ativo para disparar.
			</p>
		</>
	);
}

function TriggerGroupConfig({
	data,
	deviceId,
	onUpdate,
}: {
	data: TriggerNodeData;
	deviceId?: string | null;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const trpc = useTRPC();
	const { data: groups = [], isLoading } = useQuery({
		...trpc.group.list.queryOptions({
			deviceId: deviceId ?? undefined,
			limit: 100,
		}),
	});
	const isMessage = data.triggerKind === "group_message";
	return (
		<>
			<Field label="Grupo">
				<Select
					items={{
						"": "Qualquer grupo do dispositivo",
						...Object.fromEntries(
							groups.map((group) => [group.jid, group.subject]),
						),
						...(data.groupJid && !groups.some((g) => g.jid === data.groupJid)
							? { [data.groupJid]: data.groupName || data.groupJid }
							: {}),
					}}
					value={data.groupJid ?? ""}
					onValueChange={(value) => {
						const group = groups.find((g) => g.jid === value);
						onUpdate({
							groupJid: value || undefined,
							groupName: group?.subject ?? "",
						});
					}}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue
							placeholder={
								isLoading ? "Carregando grupos..." : "Qualquer grupo"
							}
						/>
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="">Qualquer grupo do dispositivo</SelectItem>
						{groups.map((group) => (
							<SelectItem key={group.jid} value={group.jid}>
								{group.subject} ({group.participantCount} participantes)
							</SelectItem>
						))}
						{data.groupJid && !groups.some((g) => g.jid === data.groupJid) && (
							<SelectItem value={data.groupJid}>
								{data.groupName || data.groupJid} (não sincronizado)
							</SelectItem>
						)}
					</SelectContent>
				</Select>
			</Field>
			{isMessage && (
				<>
					<Field label="Correspondência da palavra-chave">
						<Select
							items={{
								contains: "Contém a palavra-chave",
								exact: "Texto exato",
								any: "Qualquer mensagem",
							}}
							value={data.matchType ?? "contains"}
							onValueChange={(value) =>
								onUpdate({
									matchType: value as TriggerNodeData["matchType"],
								})
							}
						>
							<SelectTrigger className="h-7 w-full text-xs" size="sm">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="contains">Contém a palavra-chave</SelectItem>
								<SelectItem value="exact">Texto exato</SelectItem>
								<SelectItem value="any">Qualquer mensagem</SelectItem>
							</SelectContent>
						</Select>
					</Field>
					{data.matchType !== "any" && (
						<TriggerKeywordConfig data={data} onUpdate={onUpdate} />
					)}
					<Field label="Quem pode disparar">
						<Select
							items={{
								qualquer: "Qualquer participante",
								admins: "Só admins do grupo",
								numeros: "Números específicos",
							}}
							value={data.senderFilter ?? "qualquer"}
							onValueChange={(value) =>
								onUpdate({
									senderFilter: value as TriggerNodeData["senderFilter"],
								})
							}
						>
							<SelectTrigger className="h-7 w-full text-xs" size="sm">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="qualquer">Qualquer participante</SelectItem>
								<SelectItem value="admins">Só admins do grupo</SelectItem>
								<SelectItem value="numeros">Números específicos</SelectItem>
							</SelectContent>
						</Select>
					</Field>
					{data.senderFilter === "numeros" && (
						<Field label="Números que podem disparar (com DDI e DDD)">
							<Input
								className="h-7 text-xs"
								placeholder="5586999990000, 5586888880000"
								value={(data.senderNumbers ?? []).join(", ")}
								onChange={(e) =>
									onUpdate({
										senderNumbers: e.target.value
											.split(/[,;\n]/)
											.map((item) => item.trim())
											.filter(Boolean),
									})
								}
							/>
						</Field>
					)}
				</>
			)}
			<p className="text-[10px] text-muted-foreground">
				Variáveis disponíveis: {"{{grupo_nome}}"}, {"{{participante_nome}}"},{" "}
				{"{{participante_telefone}}"} e {"{{mensagem}}"}. Mensagem do próprio
				número não redispara o gatilho. Nos blocos de envio, destinatário "grupo
				do gatilho" responde neste grupo
				{isMessage
					? '; "cliente da conversa" também responde no grupo.'
					: '; "cliente da conversa" manda DM para o participante.'}{" "}
				O fluxo precisa estar vinculado ao dispositivo (número por QR) e ativo.
				Boas-vindas simples e moderação ficam na tela de Grupos.
			</p>
		</>
	);
}

function TriggerConfigForm({
	data,
	flowId,
	deviceId,
	canRotateWebhookToken,
	onUpdate,
}: {
	data: TriggerNodeData;
	flowId: string;
	deviceId?: string | null;
	canRotateWebhookToken: boolean;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	const kind = data.triggerKind ?? "keyword";
	return (
		<div className="flex flex-col gap-3">
			<Field label="Tipo de gatilho">
				<Select
					items={{
						keyword: "Palavra-chave",
						any_message: "Qualquer mensagem",
						webhook: "Webhook",
						schedule: "Agendamento",
						instagram_comment: "Comentário no Instagram",
						instagram_dm: "DM no Instagram",
						instagram_story: "Resposta a story no Instagram",
						group_message: "Mensagem em grupo do WhatsApp",
						group_member_joined: "Novo participante em grupo",
						group_member_left: "Saída de participante de grupo",
					}}
					value={kind}
					onValueChange={(value) =>
						onUpdate({ triggerKind: value as TriggerNodeData["triggerKind"] })
					}
				>
					<SelectTrigger className="h-7 w-full text-xs" size="sm">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="keyword">Palavra-chave</SelectItem>
						<SelectItem value="any_message">Qualquer mensagem</SelectItem>
						<SelectItem value="webhook">Webhook</SelectItem>
						<SelectItem value="schedule">Agendamento</SelectItem>
						<SelectItem value="instagram_comment">
							Comentário no Instagram
						</SelectItem>
						<SelectItem value="instagram_dm">DM no Instagram</SelectItem>
						<SelectItem value="instagram_story">
							Resposta a story no Instagram
						</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			{(kind === "keyword" || kind === "any_message") && (
				<TriggerChatScopeConfig data={data} onUpdate={onUpdate} />
			)}
			{kind === "keyword" && (
				<TriggerKeywordConfig data={data} onUpdate={onUpdate} />
			)}
			{kind === "webhook" && (
				<TriggerWebhookConfig
					flowId={flowId}
					canRotateWebhookToken={canRotateWebhookToken}
				/>
			)}
			{kind === "schedule" && (
				<TriggerScheduleConfig data={data} onUpdate={onUpdate} />
			)}
			{(kind === "group_message" ||
				kind === "group_member_joined" ||
				kind === "group_member_left") && (
				<TriggerGroupConfig
					data={data}
					deviceId={deviceId}
					onUpdate={onUpdate}
				/>
			)}
			{(kind === "instagram_comment" ||
				kind === "instagram_dm" ||
				kind === "instagram_story") && (
				<TriggerInstagramConfig
					data={data}
					deviceId={deviceId}
					onUpdate={onUpdate}
				/>
			)}
			{kind === "any_message" && (
				<p className="text-[10px] text-muted-foreground">
					Dispara a cada mensagem recebida que combine com o escopo de conversa
					selecionado e com os filtros de tag.
				</p>
			)}
		</div>
	);
}

function MessageConfigForm({
	data,
	deviceId,
	onUpdate,
	allNodes,
	edges,
	currentNodeId,
}: {
	data: MessageNodeData;
	deviceId?: string | null;
	onUpdate: (d: Partial<FlowNodeData>) => void;
	allNodes?: Node[];
	edges?: Edge[];
	currentNodeId?: string;
}) {
	switch (data.nodeType) {
		case "send-text":
			return (
				<div className="flex flex-col gap-2">
					<SendTextConfig
						data={data}
						onUpdate={onUpdate}
						allNodes={allNodes}
						edges={edges}
						currentNodeId={currentNodeId}
					/>
					<RecipientSelector
						data={data}
						deviceId={deviceId}
						onUpdate={onUpdate}
					/>
				</div>
			);
		case "send-sticker":
			return (
				<StickerConfig data={data} deviceId={deviceId} onUpdate={onUpdate} />
			);
		case "send-contact-card":
			return (
				<ContactCardConfig
					data={data}
					deviceId={deviceId}
					onUpdate={onUpdate}
				/>
			);
		case "send-link-preview":
			return (
				<LinkPreviewConfig
					data={data}
					deviceId={deviceId}
					onUpdate={onUpdate}
				/>
			);
		case "send-image":
		case "send-video":
		case "send-audio":
			return <MediaConfig data={data} onUpdate={onUpdate} />;
		case "send-document":
			return <DocumentConfig data={data} onUpdate={onUpdate} />;
		case "send-location":
			return <LocationConfig data={data} onUpdate={onUpdate} />;
		case "send-reaction":
			return <ReactionConfig data={data} onUpdate={onUpdate} />;
		case "send-template":
			return <TemplateConfig data={data} onUpdate={onUpdate} />;
		default:
			return null;
	}
}

function InteractiveConfigForm({
	data,
	deviceId,
	onUpdate,
}: {
	data: InteractiveNodeData;
	deviceId?: string | null;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	switch (data.nodeType) {
		case "send-cta-buttons":
			return (
				<CtaButtonsConfig data={data} deviceId={deviceId} onUpdate={onUpdate} />
			);
		case "send-button":
			return <InteractiveButtonsConfig data={data} onUpdate={onUpdate} />;
		case "send-list":
			return <InteractiveListConfig data={data} onUpdate={onUpdate} />;
		case "send-quick-reply":
			return <InteractiveQuickReplyConfig data={data} onUpdate={onUpdate} />;
		case "send-poll":
			return <PollConfig data={data} onUpdate={onUpdate} />;
		default:
			return null;
	}
}

function LogicConfigForm({
	data,
	onUpdate,
	allNodes,
	edges,
	currentNodeId,
}: {
	data: LogicNodeData;
	onUpdate: (d: Partial<FlowNodeData>) => void;
	allNodes?: Node[];
	edges?: Edge[];
	currentNodeId?: string;
}) {
	switch (data.nodeType) {
		case "condition":
			return (
				<ConditionConfig
					data={data}
					onUpdate={onUpdate}
					allNodes={allNodes}
					edges={edges}
					currentNodeId={currentNodeId}
				/>
			);
		case "tag-condition":
			return (
				<TagNameConfig
					tagName={data.tagName}
					hint="Na execução, segue pela saída “sim” se o contato tiver a tag naquele momento; senão, pela saída “não”."
					onUpdate={onUpdate}
				/>
			);
		case "ig-follower-condition":
			return <IgFollowerConditionConfig data={data} onUpdate={onUpdate} />;
		case "delay":
			return <DelayConfig data={data} onUpdate={onUpdate} />;
		case "set-variable":
			return <SetVariableConfig data={data} onUpdate={onUpdate} />;
		case "wait-for-reply":
			return <WaitForReplyConfig data={data} onUpdate={onUpdate} />;
		default:
			return (
				<p className="text-[10px] text-muted-foreground">
					Nenhuma configuração necessária
				</p>
			);
	}
}

function ActionConfigForm({
	data,
	flowId,
	onUpdate,
}: {
	data: ActionNodeData;
	flowId: string;
	onUpdate: (d: Partial<FlowNodeData>) => void;
}) {
	switch (data.nodeType) {
		case "forward":
			return <ForwardConfig data={data} onUpdate={onUpdate} />;
		case "webhook-call":
			return <WebhookCallConfig data={data} onUpdate={onUpdate} />;
		case "add-tag":
			return (
				<TagNameConfig
					tagName={data.tagName}
					hint="A tag é criada se ainda não existir e aplicada ao contato da conversa."
					onUpdate={onUpdate}
				/>
			);
		case "remove-tag":
			return (
				<TagNameConfig
					tagName={data.tagName}
					hint="Remove a tag do contato da conversa, se ele a tiver."
					onUpdate={onUpdate}
				/>
			);
		case "send-email":
			return <SendEmailConfig data={data} onUpdate={onUpdate} />;
		case "ig-send-dm":
			return <IgSendDmConfig data={data} onUpdate={onUpdate} />;
		case "ig-reply-comment":
			return (
				<IgTextField
					data={data}
					label="Resposta pública no comentário"
					placeholder="Te chamei na DM, {{username}}!"
					onUpdate={onUpdate}
				/>
			);
		case "ig-send-media":
			return <IgSendMediaConfig data={data} onUpdate={onUpdate} />;
		case "ig-private-reply":
			return (
				<IgTextField
					data={data}
					label="Mensagem privada"
					placeholder="Oi, {{username}}! Aqui está o acesso 👇"
					onUpdate={onUpdate}
				/>
			);
		case "ig-public-reply":
			return <IgPublicReplyConfig data={data} onUpdate={onUpdate} />;
		case "ig-button-message":
			return <IgButtonsConfig data={data} onUpdate={onUpdate} />;
		case "ig-quick-replies":
			return <IgQuickRepliesConfig data={data} onUpdate={onUpdate} />;
		case "ig-link":
			return <IgLinkConfig data={data} onUpdate={onUpdate} />;
		case "ig-send-reaction":
			return (
				<>
					<Field label="Emoji da reação">
						<Input
							className="h-7 text-xs"
							maxLength={8}
							placeholder="❤️"
							value={data.igReactionEmoji ?? ""}
							onChange={(e) => onUpdate({ igReactionEmoji: e.target.value })}
						/>
					</Field>
					<p className="text-[10px] text-muted-foreground">
						Reage à última DM recebida da pessoa. Em fluxo de comentário não há
						DM para reagir e o bloco registra erro.
					</p>
				</>
			);
		case "ig-connect-flow":
			return (
				<IgConnectFlowConfig data={data} flowId={flowId} onUpdate={onUpdate} />
			);
		default:
			return (
				<p className="text-[10px] text-muted-foreground">
					Nenhuma configuração necessária
				</p>
			);
	}
}

export function NodeConfigPanel({
	node,
	flowId,
	deviceId,
	canRotateWebhookToken,
	allNodes,
	edges,
	onUpdate,
	onDelete,
}: NodeConfigPanelProps) {
	if (!node) {
		return (
			<div className="flex h-full items-center justify-center p-6 text-center text-muted-foreground text-sm">
				Selecione um bloco no canvas para editar as propriedades dele.
			</div>
		);
	}

	const data = node.data as unknown as FlowNodeData;
	const isTriggerNode = data.category === "trigger";

	const handleUpdate = (partial: Partial<FlowNodeData>) => {
		onUpdate(node.id, partial);
	};

	let configForm: React.ReactNode;
	switch (data.category) {
		case "trigger":
			configForm = (
				<TriggerConfigForm
					data={data as TriggerNodeData}
					flowId={flowId}
					deviceId={deviceId}
					canRotateWebhookToken={canRotateWebhookToken}
					onUpdate={handleUpdate}
				/>
			);
			break;
		case "message":
		case "media":
			configForm = (
				<MessageConfigForm
					data={data as MessageNodeData}
					deviceId={deviceId}
					onUpdate={handleUpdate}
					allNodes={allNodes}
					edges={edges}
					currentNodeId={node.id}
				/>
			);
			break;
		case "interactive":
			configForm = (
				<InteractiveConfigForm
					data={data as InteractiveNodeData}
					deviceId={deviceId}
					onUpdate={handleUpdate}
				/>
			);
			break;
		case "logic":
			configForm = (
				<LogicConfigForm
					data={data as LogicNodeData}
					onUpdate={handleUpdate}
					allNodes={allNodes}
					edges={edges}
					currentNodeId={node.id}
				/>
			);
			break;
		case "action":
			configForm = (
				<ActionConfigForm
					data={data as ActionNodeData}
					flowId={flowId}
					onUpdate={handleUpdate}
				/>
			);
			break;
		default:
			configForm = null;
	}

	return (
		<div className="flex flex-col gap-3.5 p-4">
			<SectionTitle>Propriedades do bloco</SectionTitle>
			{!isTriggerNode && (
				<Field label="Rótulo">
					<Input
						className="h-7 text-xs"
						value={data.label}
						onChange={(e) => handleUpdate({ label: e.target.value })}
					/>
				</Field>
			)}
			{!isTriggerNode && <Separator />}
			{configForm}
			{!isTriggerNode && (
				<>
					<Separator />
					<Button
						variant="outline"
						size="sm"
						className="mt-1 h-9 text-destructive text-sm"
						onClick={() => onDelete(node.id)}
					>
						<Trash2 className="size-3" />
						Excluir bloco
					</Button>
				</>
			)}
		</div>
	);
}
