import { Button } from "@whatsapp-flow/ui/components/button";
import { cn } from "@whatsapp-flow/ui/lib/utils";
import {
	type Edge,
	Handle,
	type Node,
	type NodeProps,
	Position,
	useReactFlow,
} from "@xyflow/react";
import {
	Camera,
	Clock,
	File,
	Forward,
	GitBranch,
	Globe,
	Grid3X3,
	Hash,
	Heart,
	Image,
	Link as LinkIcon,
	List,
	type LucideIcon,
	Mail,
	MapPin,
	MessageCircleReply,
	MessageSquare,
	MousePointerClick,
	Music,
	Reply,
	Send,
	Shuffle,
	Sticker,
	StopCircle,
	Tag,
	Tags,
	TagX,
	ThumbsUp,
	Trash2,
	UserRound,
	Variable,
	Video,
	Webhook,
	Workflow,
} from "lucide-react";

// ── Node Data Types ──────────────────────────────────────────────

export type NodeCategory =
	| "trigger"
	| "message"
	| "media"
	| "interactive"
	| "logic"
	| "action";

export type TriggerKind =
	| "keyword"
	| "any_message"
	| "webhook"
	| "schedule"
	| "instagram_comment"
	| "instagram_dm"
	| "instagram_story";

export interface TriggerNodeData {
	id: "trigger";
	nodeType: "trigger";
	label: string;
	category: "trigger";
	triggerKind: TriggerKind;
	keyword?: string;
	keywords?: string[];
	webhookToken?: string;
	cronExpression?: string;
	contactNumber?: string;
	chatScope?: "any" | "private" | "groups";
	groupTagIds?: string[];
	senderTagIds?: string[];
	/** Instagram: contains = contém, exact = exata, any = qualquer texto. */
	matchType?: "contains" | "exact" | "any";
	/** Instagram: post específico (media id); vazio = qualquer post. */
	postId?: string;
	/** Instagram: posts/stories específicos (media ids); vazio = qualquer um. */
	postIds?: string[];
	/** Instagram: gatilho por tag — só dispara se o contato tiver uma destas. */
	tagNames?: string[];
}

export type RecipientType = "contato" | "grupo" | "numero";

export interface RecipientFields {
	/** Destinatário do bloco: cliente, grupo do WhatsApp ou número fixo. */
	recipientType?: RecipientType;
	groupJid?: string;
	groupName?: string;
	targetNumber?: string;
}

export interface MessageNodeData extends RecipientFields {
	id: string;
	nodeType:
		| "send-text"
		| "send-image"
		| "send-video"
		| "send-audio"
		| "send-document"
		| "send-location"
		| "send-reaction"
		| "send-template"
		| "send-sticker"
		| "send-contact-card"
		| "send-link-preview";
	label: string;
	category: "message" | "media";
	text?: string;
	mediaUrl?: string;
	caption?: string;
	fileName?: string;
	latitude?: number;
	longitude?: number;
	address?: string;
	emoji?: string;
	templateName?: string;
	languageCode?: string;
	templateBodyParams?: string[];
	/** Cartão de contato. */
	contactName?: string;
	contactPhone?: string;
	contactOrganization?: string;
	contactEmail?: string;
	/** Link com prévia. */
	linkUrl?: string;
	linkTitle?: string;
	linkDescription?: string;
}

export type WaitForReplyWarning = {
	id: string;
	afterMinutes: number;
	message: string;
};

export interface InteractiveNodeData extends RecipientFields {
	id: string;
	nodeType:
		| "send-button"
		| "send-list"
		| "send-quick-reply"
		| "send-poll"
		| "send-cta-buttons";
	/** Botões copiar código / abrir link (send-cta-buttons). */
	ctaButtons?: {
		id: string;
		kind: "copiar" | "link";
		label: string;
		value: string;
	}[];
	label: string;
	category: "interactive";
	bodyText?: string;
	footerText?: string;
	buttonText?: string;
	buttons?: { id: string; text: string }[];
	question?: string;
	options?: { id: string; text: string }[];
	sections?: {
		title: string;
		rows: { id: string; title: string; description?: string }[];
	}[];
	timeoutMinutes?: number;
	replyWarnings?: WaitForReplyWarning[];
}

export interface LogicNodeData {
	id: string;
	nodeType:
		| "condition"
		| "tag-condition"
		| "ig-follower-condition"
		| "delay"
		| "set-variable"
		| "wait-for-reply"
		| "random";
	label: string;
	category: "logic";
	field?: string;
	tagName?: string;
	operator?: "equals" | "contains" | "starts-with" | "regex";
	value?: string;
	delaySeconds?: number;
	/** Aguardar (opções do UaiFlow): fixo ou aleatório, com unidade. */
	delayMode?: "fixed" | "random";
	delayValue?: number;
	delayMin?: number;
	delayMax?: number;
	delayUnit?: "seconds" | "minutes" | "hours";
	/** Instagram: portão de seguidor do bloco Segue o perfil?. */
	igGateText?: string;
	igGateFollowLabel?: string;
	igGateConfirmLabel?: string;
	igGateFollowUrl?: string;
	variableName?: string;
	variableValue?: string;
	timeoutMinutes?: number;
	replyWarnings?: WaitForReplyWarning[];
}

export type WebhookAuthConfig =
	| { type: "none" }
	| { type: "bearer"; secretValue?: string; hasSecret?: boolean }
	| {
			type: "basic";
			username?: string;
			secretValue?: string;
			hasSecret?: boolean;
	  }
	| {
			type: "api_key";
			apiKeyName?: string;
			secretValue?: string;
			hasSecret?: boolean;
	  };

export type WebhookHeader = {
	id: string;
	key: string;
	value: string;
};

export interface ActionNodeData {
	id: string;
	nodeType:
		| "forward"
		| "webhook-call"
		| "end"
		| "add-tag"
		| "remove-tag"
		| "send-email"
		| "ig-send-dm"
		| "ig-private-reply"
		| "ig-reply-comment"
		| "ig-public-reply"
		| "ig-button-message"
		| "ig-quick-replies"
		| "ig-link"
		| "ig-send-media"
		| "ig-send-reaction"
		| "ig-connect-flow";
	label: string;
	category: "action";
	targetNumber?: string;
	webhookMethod?: "GET" | "POST" | "PUT";
	webhookUrl?: string;
	webhookAuth?: WebhookAuthConfig;
	webhookHeaders?: WebhookHeader[] | Record<string, string>;
	tagName?: string;
	emailTo?: string;
	emailSubject?: string;
	emailBody?: string;
	/** Instagram: texto da DM/resposta/legenda. */
	igText?: string;
	igButtonLabel?: string;
	igButtonUrl?: string;
	igQuickReplyLabel?: string;
	igDmMode?: "auto" | "dm" | "private_reply";
	igMediaUrl?: string;
	igMediaType?: "image" | "gif" | "audio" | "video";
	/** Instagram: botões de link/payload (máx. 3). */
	igButtons?: {
		id: string;
		title: string;
		kind: "web_url" | "postback";
		url?: string;
		payload?: string;
	}[];
	/** Instagram: respostas rápidas que ramificam (máx. 13). */
	igQuickReplies?: { id: string; title: string; payload: string }[];
	/** Instagram: textos da resposta pública com rotação. */
	igPublicReplies?: string[];
	igPublicReplyMode?: "fixed" | "random";
	igReactionEmoji?: string;
	/** Instagram: fluxo de destino do Conectar automação. */
	igTargetFlowId?: string;
	igTargetFlowName?: string;
	timeoutMinutes?: number;
	replyWarnings?: WaitForReplyWarning[];
}

export type FlowNodeData =
	| TriggerNodeData
	| MessageNodeData
	| InteractiveNodeData
	| LogicNodeData
	| ActionNodeData;

export type InteractiveOptionHandle = {
	id: string;
	optionId: string;
	label: string;
	index: number;
};

export function isInteractiveBranchNode(data: FlowNodeData): boolean {
	return (
		data.nodeType === "send-button" ||
		data.nodeType === "send-list" ||
		data.nodeType === "send-quick-reply" ||
		data.nodeType === "send-poll" ||
		// Instagram: ramifica conforme botão de payload/resposta rápida.
		data.nodeType === "ig-button-message" ||
		data.nodeType === "ig-quick-replies"
	);
}

export function getInteractiveOptionHandles(
	data: FlowNodeData,
): InteractiveOptionHandle[] {
	if (!isInteractiveBranchNode(data)) return [];
	const options =
		data.nodeType === "ig-button-message"
			? ((data as ActionNodeData).igButtons ?? [])
					.filter((button) => button.kind === "postback" && button.payload)
					.map((button) => ({
						id: button.payload as string,
						label: button.title,
					}))
			: data.nodeType === "ig-quick-replies"
				? ((data as ActionNodeData).igQuickReplies ?? []).map((reply) => ({
						id: reply.payload || reply.title,
						label: reply.title,
					}))
				: data.nodeType === "send-list"
					? ((data as InteractiveNodeData).sections ?? []).flatMap((section) =>
							(section.rows ?? []).map((row) => ({
								id: row.id,
								label: row.title,
							})),
						)
					: (data.nodeType === "send-poll"
							? ((data as InteractiveNodeData).options ?? [])
							: ((data as InteractiveNodeData).buttons ?? [])
						).map((option) => ({ id: option.id, label: option.text }));

	return options.map((option, index) => ({
		id: `option:${option.id}`,
		optionId: option.id,
		label: option.label.trim() || `Opção ${index + 1}`,
		index: index + 1,
	}));
}

// ── Node Visual Components ───────────────────────────────────────

export const categoryAccents: Record<
	NodeCategory,
	{ accent: string; chip: string; icon: string }
> = {
	trigger: {
		accent: "bg-primary",
		chip: "bg-primary/10",
		icon: "text-primary",
	},
	message: {
		accent: "bg-violet-500/70",
		chip: "bg-violet-500/10",
		icon: "text-violet-600 dark:text-violet-400",
	},
	media: {
		accent: "bg-sky-500/70",
		chip: "bg-sky-500/10",
		icon: "text-sky-600 dark:text-sky-400",
	},
	interactive: {
		accent: "bg-amber-500/70",
		chip: "bg-amber-500/10",
		icon: "text-amber-600 dark:text-amber-400",
	},
	logic: {
		accent: "bg-blue-500/70",
		chip: "bg-blue-500/10",
		icon: "text-blue-600 dark:text-blue-400",
	},
	action: {
		accent: "bg-rose-500/70",
		chip: "bg-rose-500/10",
		icon: "text-rose-600 dark:text-rose-400",
	},
};

function BaseFlowNode({
	data,
	selected,
	icon: Icon,
	category,
	children,
}: {
	data: FlowNodeData;
	selected: boolean;
	icon: LucideIcon;
	category: NodeCategory;
	children?: React.ReactNode;
}) {
	const c = categoryAccents[category];
	const { deleteElements } = useReactFlow();
	const isTrigger = data.category === "trigger";
	const isCondition =
		data.nodeType === "condition" ||
		data.nodeType === "tag-condition" ||
		data.nodeType === "ig-follower-condition";
	const isEnd = data.nodeType === "end" || data.nodeType === "ig-connect-flow";
	const optionHandles = getInteractiveOptionHandles(data);

	return (
		<div
			className={cn(
				"group relative flex min-w-56 flex-col overflow-visible rounded-2xl border border-border/80 bg-card text-card-foreground text-xs shadow-sm ring-1 ring-foreground/5 transition-all hover:border-border hover:shadow-md",
				selected && "border-primary/60 shadow-md ring-2 ring-primary/15",
			)}
		>
			{!isTrigger && (
				<Handle
					type="target"
					position={Position.Left}
					className="flow-node-handle"
				/>
			)}

			<div className="flex items-center gap-2 border-b bg-muted/20 px-2.5 py-2">
				<span
					className={cn(
						"flex size-7 shrink-0 items-center justify-center rounded-lg border bg-background shadow-xs",
						c.chip,
					)}
				>
					<Icon className={cn("size-3.5", c.icon)} />
				</span>
				<span className="min-w-0 flex-1 truncate font-medium">
					{data.label}
				</span>
				{!isTrigger && (
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						className="nodrag size-6 opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 data-[state=open]:opacity-100"
						onClick={(event) => {
							event.stopPropagation();
							deleteElements({ nodes: [{ id: data.id }] });
						}}
						aria-label="Excluir bloco"
					>
						<Trash2 className="size-3" />
					</Button>
				)}
			</div>

			<div className="flex min-h-9 flex-col gap-1.5 px-3 py-2.5">
				{children ?? (
					<span className="text-[10px] text-muted-foreground">
						Configure esta etapa no painel ao lado.
					</span>
				)}
			</div>

			<div className={cn("absolute inset-x-4 bottom-0 h-px", c.accent)} />
			{isCondition ? (
				<>
					<Handle
						id="true"
						type="source"
						position={Position.Right}
						style={{ top: "38%" }}
						className="flow-node-handle"
					/>
					<Handle
						id="false"
						type="source"
						position={Position.Right}
						style={{ top: "68%" }}
						className="flow-node-handle"
					/>
					<span className="absolute top-[30%] -right-8 rounded-md border bg-background px-1 text-[9px] text-muted-foreground shadow-xs">
						sim
					</span>
					<span className="absolute top-[60%] -right-9 rounded-md border bg-background px-1 text-[9px] text-muted-foreground shadow-xs">
						não
					</span>
				</>
			) : optionHandles.length > 0 ? (
				optionHandles.map((option, index) => {
					const top =
						optionHandles.length === 1
							? 52
							: 30 + (index * 46) / Math.max(optionHandles.length - 1, 1);
					return (
						<div key={option.id}>
							<Handle
								id={option.id}
								type="source"
								position={Position.Right}
								style={{ top: `${top}%` }}
								className="flow-node-handle"
							/>
							<span
								className="absolute -right-24 max-w-20 truncate rounded-md border bg-background px-1 text-[9px] text-muted-foreground shadow-xs"
								style={{ top: `calc(${top}% - 8px)` }}
								title={option.label}
							>
								{option.index}. {option.label}
							</span>
						</div>
					);
				})
			) : (
				!isEnd && (
					<Handle
						type="source"
						position={Position.Right}
						className="flow-node-handle"
					/>
				)
			)}
		</div>
	);
}

function normalizeKeywords(
	data: Pick<TriggerNodeData, "keyword" | "keywords">,
) {
	const keywords = data.keywords?.length
		? data.keywords
		: (data.keyword ?? "").split(/[\n,]/);
	const seen = new Set<string>();
	return keywords
		.map((keyword) => keyword.trim())
		.filter((keyword) => {
			const key = keyword.toLowerCase();
			if (!key || seen.has(key)) return false;
			seen.add(key);
			return true;
		});
}

export function TriggerNode({ data, selected }: NodeProps) {
	const d = data as unknown as TriggerNodeData;
	const triggerKind = d.triggerKind ?? "keyword";
	const summary = () => {
		switch (triggerKind) {
			case "keyword": {
				const keywords = normalizeKeywords(d);
				if (keywords.length === 0) return "Defina as palavras-chave abaixo";
				if (keywords.length === 1) return `Palavra-chave: "${keywords[0]}"`;
				return `${keywords.length} palavras-chave: ${keywords.slice(0, 3).join(", ")}`;
			}
			case "any_message":
				return "Qualquer mensagem recebida";
			case "webhook":
				return d.webhookToken ? "Webhook protegido" : "Gatilho por webhook";
			case "schedule":
				return d.cronExpression ?? "Defina o agendamento abaixo";
			case "instagram_comment":
			case "instagram_dm":
			case "instagram_story": {
				const onde =
					triggerKind === "instagram_comment"
						? "Comentário no Instagram"
						: triggerKind === "instagram_story"
							? "Resposta a story"
							: "DM no Instagram";
				if (d.matchType === "any") return `${onde}: qualquer texto`;
				const keywords = normalizeKeywords(d);
				return keywords.length
					? `${onde}: ${keywords.slice(0, 3).join(", ")}`
					: `${onde}: defina as palavras-chave`;
			}
		}
	};
	const triggerIcon = () => {
		switch (triggerKind) {
			case "keyword":
				return Hash;
			case "any_message":
				return MessageSquare;
			case "webhook":
				return Globe;
			case "schedule":
				return Clock;
			case "instagram_comment":
			case "instagram_dm":
			case "instagram_story":
				return Camera;
		}
	};
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={triggerIcon()}
			category="trigger"
		>
			<span className="text-[10px] text-muted-foreground">{summary()}</span>
		</BaseFlowNode>
	);
}

// Message nodes
export function SendTextNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Send} category="message">
			{d.text && (
				<span className="max-w-44 truncate text-[10px] text-muted-foreground">
					"{d.text}"
				</span>
			)}
		</BaseFlowNode>
	);
}

export function SendImageNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Image} category="media">
			{d.mediaUrl && (
				<span className="text-[10px] text-muted-foreground">{d.mediaUrl}</span>
			)}
		</BaseFlowNode>
	);
}

export function SendVideoNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Video} category="media">
			{d.mediaUrl && (
				<span className="text-[10px] text-muted-foreground">{d.mediaUrl}</span>
			)}
		</BaseFlowNode>
	);
}

export function SendAudioNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Music} category="media">
			{d.mediaUrl && (
				<span className="text-[10px] text-muted-foreground">{d.mediaUrl}</span>
			)}
		</BaseFlowNode>
	);
}

export function SendDocumentNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={File} category="media">
			{d.fileName && (
				<span className="text-[10px] text-muted-foreground">{d.fileName}</span>
			)}
		</BaseFlowNode>
	);
}

export function SendLocationNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={MapPin} category="media">
			{d.address && (
				<span className="text-[10px] text-muted-foreground">{d.address}</span>
			)}
		</BaseFlowNode>
	);
}

export function SendReactionNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={ThumbsUp}
			category="message"
		>
			{d.emoji && <span className="text-[10px]">{d.emoji}</span>}
		</BaseFlowNode>
	);
}

export function SendTemplateNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={MessageSquare}
			category="message"
		>
			{d.templateName && (
				<span className="text-[10px] text-muted-foreground">
					{d.templateName} · {d.languageCode ?? "en_US"}
				</span>
			)}
		</BaseFlowNode>
	);
}

function getReplyWarningCount(data: { replyWarnings?: WaitForReplyWarning[] }) {
	return data.replyWarnings?.filter((warning) => warning.message.trim()).length;
}

function getWaitSummary(data: {
	timeoutMinutes?: number;
	replyWarnings?: WaitForReplyWarning[];
}) {
	const warningCount = getReplyWarningCount(data);
	return `espera de ${data.timeoutMinutes ?? 1440} min${warningCount ? ` · ${warningCount} avisos` : ""}`;
}

// Interactive nodes
export function SendButtonNode({ data, selected }: NodeProps) {
	const d = data as unknown as InteractiveNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={Grid3X3}
			category="interactive"
		>
			{d.bodyText && (
				<span className="max-w-44 truncate text-[10px] text-muted-foreground">
					"{d.bodyText}"
				</span>
			)}
			<span className="text-[10px] text-muted-foreground">
				{getWaitSummary(d)}
			</span>
		</BaseFlowNode>
	);
}

export function SendListNode({ data, selected }: NodeProps) {
	const d = data as unknown as InteractiveNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={List}
			category="interactive"
		>
			<span className="text-[10px] text-muted-foreground">
				{d.sections?.length ?? 0} seções
			</span>
			<span className="text-[10px] text-muted-foreground">
				{getWaitSummary(d)}
			</span>
		</BaseFlowNode>
	);
}

export function SendQuickReplyNode({ data, selected }: NodeProps) {
	const d = data as unknown as InteractiveNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={Reply}
			category="interactive"
		>
			<span className="text-[10px] text-muted-foreground">
				{d.buttons?.length ?? 0} botões
			</span>
			<span className="text-[10px] text-muted-foreground">
				{getWaitSummary(d)}
			</span>
		</BaseFlowNode>
	);
}

export function SendPollNode({ data, selected }: NodeProps) {
	const d = data as unknown as InteractiveNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={List}
			category="interactive"
		>
			{d.question && (
				<span className="max-w-44 truncate text-[10px] text-muted-foreground">
					{d.question}
				</span>
			)}
			<span className="text-[10px] text-muted-foreground">
				{d.options?.length ?? 0} opções · {getWaitSummary(d)}
			</span>
		</BaseFlowNode>
	);
}

// Logic nodes
export function ConditionNode({ data, selected }: NodeProps) {
	const d = data as unknown as LogicNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={GitBranch}
			category="logic"
		>
			{d.field && (
				<span className="text-[10px] text-muted-foreground">
					{d.field} {d.operator} {d.value}
				</span>
			)}
		</BaseFlowNode>
	);
}

export function DelayNode({ data, selected }: NodeProps) {
	const d = data as unknown as LogicNodeData;
	const unit =
		d.delayUnit === "hours" ? "h" : d.delayUnit === "minutes" ? "min" : "s";
	const summary =
		d.delayMode === "random"
			? `espera aleatória de ${d.delayMin ?? 0} a ${d.delayMax ?? 0}${unit}`
			: d.delayMode === "fixed" && d.delayValue != null
				? `atraso de ${d.delayValue}${unit}`
				: d.delaySeconds != null
					? `atraso de ${d.delaySeconds}s`
					: "Defina o tempo no painel";
	return (
		<BaseFlowNode data={d} selected={selected} icon={Clock} category="logic">
			<span className="text-[10px] text-muted-foreground">{summary}</span>
		</BaseFlowNode>
	);
}

export function SetVariableNode({ data, selected }: NodeProps) {
	const d = data as unknown as LogicNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Variable} category="logic">
			{d.variableName && (
				<span className="text-[10px] text-muted-foreground">
					{d.variableName} = {d.variableValue}
				</span>
			)}
		</BaseFlowNode>
	);
}

export function WaitForReplyNode({ data, selected }: NodeProps) {
	const d = data as unknown as LogicNodeData;
	const warningCount = getReplyWarningCount(d);
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={MessageCircleReply}
			category="logic"
		>
			<span className="text-[10px] text-muted-foreground">
				{d.variableName ?? "resposta"} · {d.timeoutMinutes ?? 1440} min
				{warningCount ? ` · ${warningCount} avisos` : ""}
			</span>
		</BaseFlowNode>
	);
}

export function RandomNode({ data, selected }: NodeProps) {
	const d = data as unknown as LogicNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Shuffle} category="logic">
			<span className="text-[10px] text-muted-foreground">
				Divisão aleatória
			</span>
		</BaseFlowNode>
	);
}

// Action nodes
export function ForwardNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Forward} category="action">
			{d.targetNumber && (
				<span className="text-[10px] text-muted-foreground">
					{d.targetNumber}
				</span>
			)}
		</BaseFlowNode>
	);
}

export function WebhookCallNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Webhook} category="action">
			{d.webhookUrl && (
				<span className="max-w-44 truncate text-[10px] text-muted-foreground">
					{d.webhookMethod} {d.webhookUrl}
				</span>
			)}
		</BaseFlowNode>
	);
}

export function EndNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={StopCircle}
			category="action"
		>
			<span className="text-[10px] text-muted-foreground">Fim do fluxo</span>
		</BaseFlowNode>
	);
}

export function TagConditionNode({ data, selected }: NodeProps) {
	const d = data as unknown as LogicNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Tags} category="logic">
			<span className="text-[10px] text-muted-foreground">
				{d.tagName ? `Tem a tag "${d.tagName}"?` : "Defina a tag no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function AddTagNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Tag} category="action">
			<span className="text-[10px] text-muted-foreground">
				{d.tagName ? `Tag: ${d.tagName}` : "Defina a tag no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function RemoveTagNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={TagX} category="action">
			<span className="text-[10px] text-muted-foreground">
				{d.tagName ? `Tag: ${d.tagName}` : "Defina a tag no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function SendEmailNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Mail} category="action">
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.emailSubject
					? `${d.emailTo ? `${d.emailTo} · ` : ""}${d.emailSubject}`
					: "Defina o e-mail no painel"}
			</span>
		</BaseFlowNode>
	);
}

// Instagram nodes
export function IgSendDmNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Camera} category="action">
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.igText ? `"${d.igText}"` : "Defina a DM no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function IgReplyCommentNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={MessageCircleReply}
			category="action"
		>
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.igText ? `"${d.igText}"` : "Defina a resposta no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function IgSendMediaNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Camera} category="action">
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.igMediaUrl ?? "Defina a mídia no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function IgFollowerConditionNode({ data, selected }: NodeProps) {
	const d = data as unknown as LogicNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Camera} category="logic">
			<span className="text-[10px] text-muted-foreground">
				Segue o perfil do Instagram?
			</span>
		</BaseFlowNode>
	);
}

export function IgPrivateReplyNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Send} category="action">
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.igText ? `"${d.igText}"` : "Defina a mensagem privada no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function IgPublicReplyNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	const texts = (d.igPublicReplies ?? []).filter((item) => item.trim());
	return (
		<BaseFlowNode data={d} selected={selected} icon={Shuffle} category="action">
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{texts.length
					? `${texts.length} texto(s) · ${d.igPublicReplyMode === "fixed" ? "fixo" : "rotação aleatória"}`
					: "Defina os textos no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function IgButtonMessageNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	const buttons = d.igButtons ?? [];
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={MousePointerClick}
			category="action"
		>
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.igText
					? `"${d.igText}" · ${buttons.length} botão(ões)`
					: "Defina a mensagem e os botões no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function IgQuickRepliesNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	const replies = d.igQuickReplies ?? [];
	return (
		<BaseFlowNode data={d} selected={selected} icon={Reply} category="action">
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{replies.length
					? replies.map((reply) => reply.title).join(", ")
					: "Defina as respostas rápidas no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function IgLinkNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={LinkIcon}
			category="action"
		>
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.igButtonUrl ?? "Defina o link no painel"}
			</span>
		</BaseFlowNode>
	);
}

export function IgSendReactionNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Heart} category="action">
			<span className="text-[10px] text-muted-foreground">
				Reagir com {d.igReactionEmoji || "❤️"} na última DM
			</span>
		</BaseFlowNode>
	);
}

export function IgConnectFlowNode({ data, selected }: NodeProps) {
	const d = data as unknown as ActionNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={Workflow}
			category="action"
		>
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.igTargetFlowName
					? `Pula para: ${d.igTargetFlowName}`
					: "Escolha o fluxo de destino no painel"}
			</span>
		</BaseFlowNode>
	);
}

// Blocos do ZapRei (itens 14–16)
function recipientSummary(d: RecipientFields): string | null {
	if (d.recipientType === "grupo")
		return `→ grupo ${d.groupName || d.groupJid || "(escolher)"}`;
	if (d.recipientType === "numero")
		return `→ número ${d.targetNumber || "(informar)"}`;
	return null;
}

export function SendCtaButtonsNode({ data, selected }: NodeProps) {
	const d = data as unknown as InteractiveNodeData;
	const buttons = d.ctaButtons ?? [];
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={MousePointerClick}
			category="interactive"
		>
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{buttons.length
					? buttons
							.map(
								(b) =>
									`[${b.label || (b.kind === "copiar" ? "Copiar" : "Link")}]`,
							)
							.join(" ")
					: "Defina os botões no painel"}
			</span>
			{recipientSummary(d) && (
				<span className="text-[10px] text-muted-foreground">
					{recipientSummary(d)}
				</span>
			)}
		</BaseFlowNode>
	);
}

export function SendStickerNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode data={d} selected={selected} icon={Sticker} category="media">
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.mediaUrl || "Defina a URL da figurinha (.webp)"}
			</span>
			{recipientSummary(d) && (
				<span className="text-[10px] text-muted-foreground">
					{recipientSummary(d)}
				</span>
			)}
		</BaseFlowNode>
	);
}

export function SendContactCardNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={UserRound}
			category="message"
		>
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.contactName
					? `${d.contactName} · ${d.contactPhone ?? ""}`
					: "Defina o contato no painel"}
			</span>
			{recipientSummary(d) && (
				<span className="text-[10px] text-muted-foreground">
					{recipientSummary(d)}
				</span>
			)}
		</BaseFlowNode>
	);
}

export function SendLinkPreviewNode({ data, selected }: NodeProps) {
	const d = data as unknown as MessageNodeData;
	return (
		<BaseFlowNode
			data={d}
			selected={selected}
			icon={LinkIcon}
			category="message"
		>
			<span className="max-w-44 truncate text-[10px] text-muted-foreground">
				{d.linkUrl || "Defina o link no painel"}
			</span>
			{recipientSummary(d) && (
				<span className="text-[10px] text-muted-foreground">
					{recipientSummary(d)}
				</span>
			)}
		</BaseFlowNode>
	);
}

// ── Node Type Registry ───────────────────────────────────────────

export const nodeTypes = {
	trigger: TriggerNode,
	"send-text": SendTextNode,
	"send-image": SendImageNode,
	"send-video": SendVideoNode,
	"send-audio": SendAudioNode,
	"send-document": SendDocumentNode,
	"send-location": SendLocationNode,
	"send-reaction": SendReactionNode,
	"send-template": SendTemplateNode,
	"send-button": SendButtonNode,
	"send-list": SendListNode,
	"send-quick-reply": SendQuickReplyNode,
	"send-poll": SendPollNode,
	"send-cta-buttons": SendCtaButtonsNode,
	"send-sticker": SendStickerNode,
	"send-contact-card": SendContactCardNode,
	"send-link-preview": SendLinkPreviewNode,
	condition: ConditionNode,
	"tag-condition": TagConditionNode,
	delay: DelayNode,
	"set-variable": SetVariableNode,
	"wait-for-reply": WaitForReplyNode,
	random: RandomNode,
	forward: ForwardNode,
	"add-tag": AddTagNode,
	"remove-tag": RemoveTagNode,
	"send-email": SendEmailNode,
	"webhook-call": WebhookCallNode,
	"ig-send-dm": IgSendDmNode,
	"ig-private-reply": IgPrivateReplyNode,
	"ig-reply-comment": IgReplyCommentNode,
	"ig-public-reply": IgPublicReplyNode,
	"ig-button-message": IgButtonMessageNode,
	"ig-quick-replies": IgQuickRepliesNode,
	"ig-link": IgLinkNode,
	"ig-send-media": IgSendMediaNode,
	"ig-send-reaction": IgSendReactionNode,
	"ig-connect-flow": IgConnectFlowNode,
	"ig-follower-condition": IgFollowerConditionNode,
	end: EndNode,
};

export type NodeTypeName = keyof typeof nodeTypes;
export type PaletteNodeTypeName = Exclude<NodeTypeName, "trigger">;

// ── Palette Definition ───────────────────────────────────────────

export interface PaletteCategory {
	label: string;
	items: PaletteItem[];
}

export interface PaletteItem {
	type: PaletteNodeTypeName;
	label: string;
	icon: LucideIcon;
	category: NodeCategory;
}

export const paletteCategories: PaletteCategory[] = [
	{
		label: "Mensagens",
		items: [
			{ type: "send-text", label: "Texto", icon: Send, category: "message" },
			{
				type: "send-template",
				label: "Modelo (template)",
				icon: MessageSquare,
				category: "message",
			},
			{
				type: "send-reaction",
				label: "Reação",
				icon: ThumbsUp,
				category: "message",
			},
			{
				type: "send-contact-card",
				label: "Cartão de contato",
				icon: UserRound,
				category: "message",
			},
			{
				type: "send-link-preview",
				label: "Link com prévia",
				icon: LinkIcon,
				category: "message",
			},
		],
	},
	{
		label: "Mídia",
		items: [
			{ type: "send-image", label: "Imagem", icon: Image, category: "media" },
			{ type: "send-video", label: "Vídeo", icon: Video, category: "media" },
			{ type: "send-audio", label: "Áudio", icon: Music, category: "media" },
			{
				type: "send-document",
				label: "Documento",
				icon: File,
				category: "media",
			},
			{
				type: "send-location",
				label: "Localização",
				icon: MapPin,
				category: "media",
			},
			{
				type: "send-sticker",
				label: "Figurinha",
				icon: Sticker,
				category: "media",
			},
		],
	},
	{
		label: "Interativo",
		items: [
			{
				type: "send-button",
				label: "Botões",
				icon: Grid3X3,
				category: "interactive",
			},
			{
				type: "send-list",
				label: "Lista",
				icon: List,
				category: "interactive",
			},
			{
				type: "send-quick-reply",
				label: "Resposta rápida",
				icon: Reply,
				category: "interactive",
			},
			{
				type: "send-poll",
				label: "Enquete",
				icon: List,
				category: "interactive",
			},
			{
				type: "send-cta-buttons",
				label: "Botões copiar/link",
				icon: MousePointerClick,
				category: "interactive",
			},
		],
	},
	{
		label: "Lógica",
		items: [
			{
				type: "condition",
				label: "Condição",
				icon: GitBranch,
				category: "logic",
			},
			{
				type: "tag-condition",
				label: "Condição por tag",
				icon: Tags,
				category: "logic",
			},
			{
				type: "delay",
				label: "Aguardar (delay)",
				icon: Clock,
				category: "logic",
			},
			{
				type: "set-variable",
				label: "Definir variável",
				icon: Variable,
				category: "logic",
			},
			{
				type: "wait-for-reply",
				label: "Aguardar resposta",
				icon: MessageCircleReply,
				category: "logic",
			},
			{ type: "random", label: "Aleatório", icon: Shuffle, category: "logic" },
		],
	},
	{
		label: "Instagram",
		items: [
			{
				type: "ig-send-dm",
				label: "Enviar DM (Instagram)",
				icon: Camera,
				category: "action",
			},
			{
				type: "ig-private-reply",
				label: "Responder no privado (Instagram)",
				icon: Send,
				category: "action",
			},
			{
				type: "ig-reply-comment",
				label: "Responder comentário (Instagram)",
				icon: MessageCircleReply,
				category: "action",
			},
			{
				type: "ig-public-reply",
				label: "Resposta pública com rotação (Instagram)",
				icon: Shuffle,
				category: "action",
			},
			{
				type: "ig-button-message",
				label: "Botão/link/payload (Instagram)",
				icon: MousePointerClick,
				category: "action",
			},
			{
				type: "ig-quick-replies",
				label: "Respostas rápidas (Instagram)",
				icon: Reply,
				category: "action",
			},
			{
				type: "ig-link",
				label: "Link (Instagram)",
				icon: LinkIcon,
				category: "action",
			},
			{
				type: "ig-send-media",
				label: "Enviar mídia na DM (Instagram)",
				icon: Camera,
				category: "action",
			},
			{
				type: "ig-send-reaction",
				label: "Enviar reação (Instagram)",
				icon: Heart,
				category: "action",
			},
			{
				type: "ig-connect-flow",
				label: "Conectar automação (Instagram)",
				icon: Workflow,
				category: "action",
			},
			{
				type: "ig-follower-condition",
				label: "Segue o perfil? (Instagram)",
				icon: Camera,
				category: "logic",
			},
		],
	},
	{
		label: "Ações",
		items: [
			{
				type: "add-tag",
				label: "Adicionar tag",
				icon: Tag,
				category: "action",
			},
			{
				type: "remove-tag",
				label: "Remover tag",
				icon: TagX,
				category: "action",
			},
			{
				type: "send-email",
				label: "Enviar e-mail",
				icon: Mail,
				category: "action",
			},
			{
				type: "forward",
				label: "Encaminhar",
				icon: Forward,
				category: "action",
			},
			{
				type: "webhook-call",
				label: "Chamar webhook",
				icon: Webhook,
				category: "action",
			},
			{ type: "end", label: "Fim", icon: StopCircle, category: "action" },
		],
	},
];

// ── Node Factory ─────────────────────────────────────────────────

let nodeIdCounter = 0;
export function resetNodeIdCounter() {
	nodeIdCounter = 0;
}
function nextNodeId() {
	nodeIdCounter += 1;
	return `node_${Date.now()}_${nodeIdCounter}`;
}

function createPollOptionId() {
	return globalThis.crypto.randomUUID();
}

const defaultLabels: Record<NodeTypeName, string> = {
	trigger: "Gatilho",
	"send-text": "Enviar texto",
	"send-image": "Enviar imagem",
	"send-video": "Enviar vídeo",
	"send-audio": "Enviar áudio",
	"send-document": "Enviar documento",
	"send-location": "Enviar localização",
	"send-reaction": "Enviar reação",
	"send-template": "Enviar modelo (template)",
	"send-button": "Enviar botões",
	"send-list": "Enviar lista",
	"send-quick-reply": "Resposta rápida",
	"send-poll": "Enviar enquete",
	"send-cta-buttons": "Botões copiar/link",
	"send-sticker": "Enviar figurinha",
	"send-contact-card": "Cartão de contato",
	"send-link-preview": "Link com prévia",
	condition: "Condição",
	"tag-condition": "Condição por tag",
	delay: "Aguardar (delay)",
	"set-variable": "Definir variável",
	"wait-for-reply": "Aguardar resposta",
	random: "Aleatório",
	forward: "Encaminhar",
	"add-tag": "Adicionar tag",
	"remove-tag": "Remover tag",
	"send-email": "Enviar e-mail",
	"ig-send-dm": "Enviar DM (Instagram)",
	"ig-private-reply": "Responder no privado (Instagram)",
	"ig-reply-comment": "Responder comentário (Instagram)",
	"ig-public-reply": "Resposta pública com rotação (Instagram)",
	"ig-button-message": "Botão/link/payload (Instagram)",
	"ig-quick-replies": "Respostas rápidas (Instagram)",
	"ig-link": "Link (Instagram)",
	"ig-send-media": "Enviar mídia na DM (Instagram)",
	"ig-send-reaction": "Enviar reação (Instagram)",
	"ig-connect-flow": "Conectar automação (Instagram)",
	"ig-follower-condition": "Segue o perfil? (Instagram)",
	"webhook-call": "Chamar webhook",
	end: "Fim",
};

export function createTriggerNode(): Node {
	return {
		id: "trigger",
		type: "trigger",
		position: { x: 40, y: 120 },
		deletable: false,
		data: {
			id: "trigger",
			nodeType: "trigger",
			label: "Gatilho",
			category: "trigger",
			triggerKind: "keyword",
			keyword: "",
			chatScope: "any",
			groupTagIds: [],
			senderTagIds: [],
		},
	};
}

// Backward-compat alias for any external callers still referencing the old name.
export const createStartNode = createTriggerNode;

export function createNode(type: PaletteNodeTypeName, x = 300, y = 50): Node {
	const id = nextNodeId();
	const item = paletteCategories
		.flatMap((c) => c.items)
		.find((i) => i.type === type);
	const category = item?.category ?? "message";

	const base = {
		id,
		type,
		position: { x, y },
		data: { id, nodeType: type, label: defaultLabels[type], category },
	};

	switch (type) {
		case "send-text":
			return { ...base, data: { ...base.data, text: "" } };
		case "send-image":
		case "send-video":
		case "send-audio":
			return { ...base, data: { ...base.data, mediaUrl: "", caption: "" } };
		case "send-document":
			return { ...base, data: { ...base.data, mediaUrl: "", fileName: "" } };
		case "send-location":
			return { ...base, data: { ...base.data, address: "" } };
		case "send-sticker":
			return { ...base, data: { ...base.data, mediaUrl: "" } };
		case "send-contact-card":
			return {
				...base,
				data: {
					...base.data,
					contactName: "",
					contactPhone: "",
					contactOrganization: "",
					contactEmail: "",
				},
			};
		case "send-link-preview":
			return {
				...base,
				data: {
					...base.data,
					text: "",
					linkUrl: "",
					linkTitle: "",
					linkDescription: "",
				},
			};
		case "send-cta-buttons":
			return {
				...base,
				data: {
					...base.data,
					bodyText: "",
					footerText: "",
					ctaButtons: [
						{
							id: `cta_${Date.now()}`,
							kind: "copiar" as const,
							label: "Copiar código PIX",
							value: "{{pix_copia_e_cola}}",
						},
					],
				},
			};
		case "send-reaction":
			return { ...base, data: { ...base.data, emoji: "" } };
		case "send-template":
			return {
				...base,
				data: {
					...base.data,
					templateName: "",
					languageCode: "en_US",
					templateBodyParams: [],
				},
			};
		case "send-button":
			return {
				...base,
				data: {
					...base.data,
					bodyText: "",
					footerText: "",
					buttons: [],
					timeoutMinutes: 1440,
					replyWarnings: [],
				},
			};
		case "send-list":
			return {
				...base,
				data: {
					...base.data,
					bodyText: "",
					footerText: "",
					buttonText: "Menu",
					sections: [],
					timeoutMinutes: 1440,
					replyWarnings: [],
				},
			};
		case "send-quick-reply":
			return {
				...base,
				data: {
					...base.data,
					bodyText: "",
					buttons: [],
					timeoutMinutes: 1440,
					replyWarnings: [],
				},
			};
		case "send-poll":
			return {
				...base,
				data: {
					...base.data,
					question: "",
					options: [
						{ id: createPollOptionId(), text: "" },
						{ id: createPollOptionId(), text: "" },
					],
					timeoutMinutes: 1440,
					replyWarnings: [],
				},
			};
		case "condition":
			return {
				...base,
				data: {
					...base.data,
					field: "message.text",
					operator: "contains" as const,
					value: "",
				},
			};
		case "tag-condition":
			return { ...base, data: { ...base.data, tagName: "" } };
		case "add-tag":
		case "remove-tag":
			return { ...base, data: { ...base.data, tagName: "" } };
		case "send-email":
			return {
				...base,
				data: { ...base.data, emailTo: "", emailSubject: "", emailBody: "" },
			};
		case "ig-send-dm":
			return {
				...base,
				data: {
					...base.data,
					igText: "",
					igButtonLabel: "",
					igButtonUrl: "",
					igQuickReplyLabel: "",
					igDmMode: "auto" as const,
				},
			};
		case "ig-reply-comment":
		case "ig-private-reply":
			return { ...base, data: { ...base.data, igText: "" } };
		case "ig-public-reply":
			return {
				...base,
				data: {
					...base.data,
					igPublicReplies: [""],
					igPublicReplyMode: "random" as const,
				},
			};
		case "ig-button-message":
			return {
				...base,
				data: {
					...base.data,
					igText: "",
					igButtons: [
						{
							id: `btn_${Date.now()}`,
							title: "",
							kind: "postback" as const,
							payload: "opcao_1",
						},
					],
					timeoutMinutes: 1440,
					replyWarnings: [],
				},
			};
		case "ig-quick-replies":
			return {
				...base,
				data: {
					...base.data,
					igText: "",
					igQuickReplies: [
						{ id: `qr_${Date.now()}`, title: "", payload: "opcao_1" },
					],
					timeoutMinutes: 1440,
					replyWarnings: [],
				},
			};
		case "ig-link":
			return {
				...base,
				data: { ...base.data, igText: "", igButtonLabel: "", igButtonUrl: "" },
			};
		case "ig-send-reaction":
			return { ...base, data: { ...base.data, igReactionEmoji: "❤️" } };
		case "ig-connect-flow":
			return {
				...base,
				data: { ...base.data, igTargetFlowId: "", igTargetFlowName: "" },
			};
		case "ig-send-media":
			return {
				...base,
				data: {
					...base.data,
					igText: "",
					igMediaUrl: "",
					igMediaType: "image" as const,
				},
			};
		case "ig-follower-condition":
			return base;
		case "delay":
			return {
				...base,
				data: {
					...base.data,
					delaySeconds: 5,
					delayMode: "fixed" as const,
					delayValue: 5,
					delayMin: 5,
					delayMax: 15,
					delayUnit: "seconds" as const,
				},
			};
		case "set-variable":
			return {
				...base,
				data: { ...base.data, variableName: "", variableValue: "" },
			};
		case "wait-for-reply":
			return {
				...base,
				data: {
					...base.data,
					variableName: "reply",
					timeoutMinutes: 1440,
					replyWarnings: [],
				},
			};
		case "forward":
			return { ...base, data: { ...base.data, targetNumber: "" } };
		case "webhook-call":
			return {
				...base,
				data: {
					...base.data,
					webhookMethod: "POST" as const,
					webhookUrl: "",
					webhookAuth: { type: "none" as const },
					webhookHeaders: [],
				},
			};
		default:
			return base;
	}
}

// ── Legacy Node Migration ────────────────────────────────────────
// Maps old node shapes (separate `start` + `trigger-*` nodes) onto the unified
// `trigger` node so existing flows stored as JSONB keep working.

const TRIGGER_TYPE_TO_KIND: Record<string, TriggerKind> = {
	"trigger-keyword": "keyword",
	"trigger-any": "any_message",
	"trigger-webhook": "webhook",
	"trigger-schedule": "schedule",
};

export function migrateLegacyNodes(nodes: Node[]): Node[] {
	const hasTrigger = nodes.some((n) => n.type === "trigger");
	if (hasTrigger) {
		// Drop any leftover `start` node; keep the unified trigger.
		return nodes.filter((n) => n.type !== "start");
	}

	const legacyTrigger = nodes.find((n) => n.type?.startsWith("trigger-"));
	const startNode = nodes.find((n) => n.type === "start");

	if (!legacyTrigger && !startNode) return nodes;

	const kind = legacyTrigger?.type
		? TRIGGER_TYPE_TO_KIND[legacyTrigger.type]
		: "keyword";
	const legacyData = (legacyTrigger?.data ?? {}) as Record<string, unknown>;
	const triggerData: TriggerNodeData = {
		id: "trigger",
		nodeType: "trigger",
		label: "Gatilho",
		category: "trigger",
		triggerKind: kind,
		keyword: typeof legacyData.keyword === "string" ? legacyData.keyword : "",
		webhookToken:
			typeof legacyData.webhookToken === "string"
				? legacyData.webhookToken
				: undefined,
		cronExpression:
			typeof legacyData.cronExpression === "string"
				? legacyData.cronExpression
				: undefined,
		contactNumber:
			typeof legacyData.contactNumber === "string"
				? legacyData.contactNumber
				: undefined,
	};

	const triggerNode: Node = {
		id: "trigger",
		type: "trigger",
		position: startNode?.position ??
			legacyTrigger?.position ?? { x: 40, y: 120 },
		deletable: false,
		data: { ...triggerData },
	};

	// Re-point edges that referenced the old start/trigger node ids onto "trigger".
	const remapped = nodes
		.filter((n) => n.type !== "start" && !n.type?.startsWith("trigger-"))
		.map((n) => {
			if (n.id === (legacyTrigger?.id ?? startNode?.id)) return triggerNode;
			return n;
		});

	if (!remapped.some((n) => n.id === "trigger")) remapped.unshift(triggerNode);
	return remapped;
}

export function remapLegacyEdges(edges: Edge[], nodes: Node[] = []): Edge[] {
	// Edges are plain objects; remap source/target from old start/trigger node ids to "trigger".
	const legacyTriggerIds = new Set(
		nodes
			.filter(
				(node) => node.type === "start" || node.type?.startsWith("trigger-"),
			)
			.map((node) => node.id),
	);

	return edges.map((e) => {
		const edge = { ...e };
		if (legacyTriggerIds.has(edge.source)) {
			edge.source = "trigger";
			// Legacy trigger nodes often had specific handle IDs (like "next").
			// The new TriggerNode uses the default handle (no id), so we must clear it.
			delete edge.sourceHandle;
		}
		if (legacyTriggerIds.has(edge.target)) {
			edge.target = "trigger";
			delete edge.targetHandle;
		}
		return edge;
	});
}
