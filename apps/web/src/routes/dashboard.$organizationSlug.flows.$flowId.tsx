import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	Outlet,
	useLocation,
} from "@tanstack/react-router";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button, buttonVariants } from "@whatsapp-flow/ui/components/button";
import { Card, CardContent } from "@whatsapp-flow/ui/components/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@whatsapp-flow/ui/components/dialog";
import { Input } from "@whatsapp-flow/ui/components/input";
import {
	NativeSelect,
	NativeSelectOption,
} from "@whatsapp-flow/ui/components/native-select";
import { cn } from "@whatsapp-flow/ui/lib/utils";
import {
	addEdge,
	Background,
	BackgroundVariant,
	type Connection,
	Controls,
	type Edge,
	MiniMap,
	type Node,
	ReactFlow,
	type ReactFlowInstance,
	useEdgesState,
	useNodesState,
} from "@xyflow/react";
import {
	AlertTriangle,
	ArrowLeft,
	Blocks,
	GripVertical,
	Map as MapIcon,
	Maximize,
	Pencil,
	Play,
	Redo2,
	Save,
	ScrollText,
	Search,
	Share2,
	SlidersHorizontal,
	Trash2,
	Undo2,
	Users,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useActiveOrganization } from "@/components/active-organization";
import {
	channelStyles,
	createNode,
	createTriggerNode,
	type FlowChannel,
	type FlowNodeData,
	flowChannelLabels,
	getChannelForNodeType,
	getInteractiveOptionHandles,
	isInteractiveBranchNode,
	migrateLegacyNodes,
	nodeTypes,
	type PaletteNodeTypeName,
	paletteCategories,
	paletteDescriptions,
	paletteSearchKeywords,
	remapLegacyEdges,
	resetNodeIdCounter,
} from "@/components/flow-nodes";
import { NodeConfigPanel } from "@/components/node-config-panel";
import { SimuladorFluxoZap } from "@/components/simulador-fluxo-zap";
import { useEditorStore } from "@/stores/editor-store";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute(
	"/dashboard/$organizationSlug/flows/$flowId",
)({
	component: FlowRoute,
});

function FlowRoute() {
	const location = useLocation();

	if (
		location.pathname.endsWith("/logs") ||
		location.pathname.endsWith("/sessions")
	) {
		return <Outlet />;
	}

	return <FlowEditor />;
}

function isTriggerType(type: string | undefined) {
	return type === "trigger";
}

function hasTriggerNode(nodes: Node[]) {
	return nodes.some((node) => isTriggerType(node.type));
}

function parseTriggerKeywords(data: { keyword?: string; keywords?: string[] }) {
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

function getTriggerPayload(nodes: Node[]) {
	const triggerNode = nodes.find((node) => isTriggerType(node.type));
	const data = triggerNode?.data as FlowNodeData | undefined;
	if (data?.nodeType !== "trigger") return null;

	const messageTriggerConfig = {
		chatScope: data.chatScope ?? "any",
		groupTagIds: data.groupTagIds ?? [],
		senderTagIds: data.senderTagIds ?? [],
	};

	switch (data.triggerKind) {
		case "keyword":
			return {
				triggerType: "keyword" as const,
				triggerConfig: {
					keywords: parseTriggerKeywords(data),
					...messageTriggerConfig,
				},
			};
		case "any_message":
			return {
				triggerType: "any_message" as const,
				triggerConfig: messageTriggerConfig,
			};
		case "webhook":
			return {
				triggerType: "webhook" as const,
				triggerConfig: {},
			};
		case "schedule":
			return {
				triggerType: "schedule" as const,
				triggerConfig: {
					cronExpression: data.cronExpression ?? "",
					contactNumber: data.contactNumber ?? "",
				},
			};
		case "instagram_comment":
		case "instagram_dm":
		case "instagram_story":
			return {
				triggerType: "instagram" as const,
				triggerConfig: {
					triggerKind: data.triggerKind,
					keywords: parseTriggerKeywords(data),
					matchType: data.matchType ?? "contains",
					postId: data.postId?.trim() ? data.postId.trim() : null,
					postIds: [
						...new Set(
							[
								...(data.postIds ?? []),
								...(data.postId?.trim() ? [data.postId.trim()] : []),
							].filter(Boolean),
						),
					],
					tagNames: data.tagNames ?? [],
				},
			};
		case "group_message":
		case "group_member_joined":
		case "group_member_left":
			return {
				triggerType: "group" as const,
				triggerConfig: {
					triggerKind: data.triggerKind,
					keywords: parseTriggerKeywords(data),
					matchType: data.matchType ?? "contains",
					groupJid: data.groupJid?.trim() ? data.groupJid.trim() : null,
					groupName: data.groupName?.trim() ? data.groupName.trim() : null,
					senderFilter: data.senderFilter ?? "qualquer",
					senderNumbers: data.senderNumbers ?? [],
				},
			};
		default:
			return null;
	}
}

function ensureTriggerNode(nodes: Node[]) {
	// Migrate legacy start/trigger-* nodes onto the unified trigger node.
	const migrated = migrateLegacyNodes(nodes);
	const existing = migrated.find((node) => node.id === "trigger");
	if (existing) {
		return migrated.map((node) =>
			node.id === "trigger"
				? {
						...node,
						type: "trigger",
						deletable: false,
						data: { ...createTriggerNode().data, ...(node.data as object) },
					}
				: node,
		);
	}

	return [createTriggerNode(), ...migrated];
}

function getSourceHandleLabel(
	nodes: Node[],
	sourceId?: string | null,
	handle?: string | null,
) {
	if (!handle) return undefined;
	if (handle === "true" || handle === "false") return handle;
	if (!handle.startsWith("option:") || !sourceId) return undefined;

	const sourceNode = nodes.find((node) => node.id === sourceId);
	const sourceData = sourceNode?.data as FlowNodeData | undefined;
	if (!sourceData || !isInteractiveBranchNode(sourceData)) return undefined;
	const option = getInteractiveOptionHandles(sourceData).find(
		(item) => item.id === handle,
	);
	return option ? `${option.index}. ${option.label}` : undefined;
}

function reconcileInteractiveEdges(
	edges: Edge[],
	nodeId: string,
	data: FlowNodeData,
) {
	if (!isInteractiveBranchNode(data)) return edges;
	const validOptions = new Map(
		getInteractiveOptionHandles(data).map((option) => [option.id, option]),
	);

	return edges.map((edge) => {
		if (edge.source !== nodeId || !edge.sourceHandle?.startsWith("option:")) {
			return edge;
		}
		const option = validOptions.get(edge.sourceHandle);
		return option
			? { ...edge, label: `${option.index}. ${option.label}` }
			: edge;
	});
}

function ShareFlowDialog({
	flowId,
	tenantId,
	ownerId,
}: {
	flowId: string;
	tenantId: string;
	ownerId: string;
}) {
	const trpc = useTRPC();
	const [open, setOpen] = useState(false);
	const [memberId, setMemberId] = useState("");
	const [capability, setCapability] = useState<"viewer" | "editor">("viewer");
	const membersQuery = useQuery({
		...trpc.tenant.listMembers.queryOptions({ tenantId }),
		enabled: open,
	});
	const grantsQuery = useQuery({
		...trpc.tenant.listFlowGrants.queryOptions({ tenantId, flowId }),
		enabled: open,
	});
	const refetchSharing = () => {
		void grantsQuery.refetch();
		void membersQuery.refetch();
	};
	const grantAccess = useMutation(
		trpc.tenant.grantFlowAccess.mutationOptions({
			onSuccess: () => {
				setMemberId("");
				toast.success("Acesso ao fluxo atualizado");
				refetchSharing();
			},
			onError: () =>
				toast.error("Não foi possível atualizar o acesso ao fluxo"),
		}),
	);
	const revokeAccess = useMutation(
		trpc.tenant.revokeFlowAccess.mutationOptions({
			onSuccess: () => {
				toast.success("Acesso ao fluxo revogado");
				refetchSharing();
			},
			onError: () => toast.error("Não foi possível revogar o acesso ao fluxo"),
		}),
	);
	const grants = grantsQuery.data ?? [];
	const grantedUserIds = new Set(grants.map((grant) => grant.userId));
	const eligibleMembers = (membersQuery.data ?? []).filter(
		(member) => member.id !== ownerId && !grantedUserIds.has(member.id),
	);
	const isLoading = membersQuery.isLoading || grantsQuery.isLoading;

	return (
		<Dialog
			open={open}
			onOpenChange={(nextOpen) => {
				setOpen(nextOpen);
				if (!nextOpen) setMemberId("");
			}}
		>
			<DialogTrigger
				render={
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="h-9 px-3 text-sm"
					/>
				}
			>
				<Share2 className="size-4" />
				<span className="hidden sm:inline">Compartilhar</span>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Compartilhar fluxo</DialogTitle>
					<DialogDescription>
						Dê a membros ativos deste espaço acesso de leitura ou de edição.
					</DialogDescription>
				</DialogHeader>
				{isLoading ? (
					<p className="py-6 text-center text-muted-foreground text-sm">
						Carregando configurações de compartilhamento...
					</p>
				) : membersQuery.error || grantsQuery.error ? (
					<div className="space-y-3 rounded-md border border-destructive/30 bg-destructive/5 p-3">
						<p className="text-destructive text-sm">
							Não foi possível carregar o compartilhamento. Tente de novo.
						</p>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={refetchSharing}
						>
							Tentar de novo
						</Button>
					</div>
				) : (
					<div className="space-y-5">
						<div className="grid gap-2 sm:grid-cols-[1fr_9rem_auto]">
							<NativeSelect
								value={memberId}
								onChange={(event) => setMemberId(event.target.value)}
							>
								<NativeSelectOption value="">
									Selecione um membro
								</NativeSelectOption>
								{eligibleMembers.map((member) => (
									<NativeSelectOption key={member.id} value={member.id}>
										{member.name || member.email}
									</NativeSelectOption>
								))}
							</NativeSelect>
							<NativeSelect
								value={capability}
								onChange={(event) =>
									setCapability(event.target.value as "viewer" | "editor")
								}
							>
								<NativeSelectOption value="viewer">Leitor</NativeSelectOption>
								<NativeSelectOption value="editor">Editor</NativeSelectOption>
							</NativeSelect>
							<Button
								type="button"
								disabled={!memberId || grantAccess.isPending}
								onClick={() =>
									grantAccess.mutate({
										tenantId,
										flowId,
										userId: memberId,
										capability,
									})
								}
							>
								{grantAccess.isPending ? "Compartilhando..." : "Compartilhar"}
							</Button>
						</div>
						{grants.length === 0 ? (
							<p className="text-muted-foreground text-sm">
								Só você tem acesso a este fluxo.
							</p>
						) : (
							<div className="divide-y rounded-md border">
								{grants.map((grant) => (
									<div
										key={grant.userId}
										className="flex flex-wrap items-center gap-3 p-3"
									>
										<div className="min-w-0 flex-1">
											<p className="truncate font-medium text-sm">
												{grant.name || grant.email}
											</p>
											<p className="truncate text-muted-foreground text-xs">
												{grant.email}
											</p>
										</div>
										<NativeSelect
											value={grant.capability}
											disabled={grantAccess.isPending || revokeAccess.isPending}
											onChange={(event) =>
												grantAccess.mutate({
													tenantId,
													flowId,
													userId: grant.userId,
													capability: event.target.value as "viewer" | "editor",
												})
											}
										>
											<NativeSelectOption value="viewer">
												Leitor
											</NativeSelectOption>
											<NativeSelectOption value="editor">
												Editor
											</NativeSelectOption>
										</NativeSelect>
										<Button
											type="button"
											variant="ghost"
											size="icon-sm"
											disabled={grantAccess.isPending || revokeAccess.isPending}
											onClick={() =>
												revokeAccess.mutate({
													tenantId,
													flowId,
													userId: grant.userId,
												})
											}
											title={`Revogar acesso de ${grant.name || grant.email}`}
										>
											<Trash2 className="size-3.5" />
											<span className="sr-only">Revogar acesso</span>
										</Button>
									</div>
								))}
							</div>
						)}
					</div>
				)}
				<DialogFooter>
					<Button
						type="button"
						variant="outline"
						onClick={() => setOpen(false)}
					>
						Concluir
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

type PaletteTab = "todos" | FlowChannel;

const PALETTE_TABS: { id: PaletteTab; label: string }[] = [
	{ id: "todos", label: "Todos" },
	{ id: "whatsapp", label: "WhatsApp" },
	{ id: "instagram", label: "Instagram" },
	{ id: "email", label: "E-mail" },
	{ id: "logica", label: "Lógica" },
];

function normalizeSearchText(text: string) {
	return text
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.trim();
}

function isMobileViewport() {
	return (
		typeof window !== "undefined" &&
		window.matchMedia("(max-width: 767px)").matches
	);
}

function FlowEditor() {
	const organization = useActiveOrganization();
	const { flowId } = Route.useParams();
	const trpc = useTRPC();
	const { data: flow, refetch } = useSuspenseQuery(
		trpc.flow.getById.queryOptions({ id: flowId, tenantId: organization.id }),
	);
	const isOwner = flow.accessCapability === "owner";
	const canEdit = isOwner;

	const [nodes, setNodes, onNodesChange] = useNodesState(
		ensureTriggerNode((flow.nodes as Node[]) ?? []),
	);
	const [edges, setEdges, onEdgesChange] = useEdgesState(
		remapLegacyEdges(
			(flow.edges as Edge[]) ?? [],
			(flow.nodes as Node[]) ?? [],
		),
	);

	const initialized = useRef(false);
	const validationRequest = useRef(0);
	const [reactFlowInstance, setReactFlowInstance] =
		useState<ReactFlowInstance | null>(null);
	const [renameOpen, setRenameOpen] = useState(false);
	const [renameValue, setRenameValue] = useState(flow.name);
	const [graphDiagnostics, setGraphDiagnostics] = useState(
		flow.graphDiagnostics,
	);
	const [paletteOpen, setPaletteOpen] = useState(true);
	const [configOpen, setConfigOpen] = useState(true);
	const [showMinimap, setShowMinimap] = useState(true);
	const [paletteTab, setPaletteTab] = useState<PaletteTab>("todos");
	const [paletteSearch, setPaletteSearch] = useState("");

	// No celular o canvas vem primeiro: paleta, painel e minimapa
	// começam fechados e abrem como gaveta quando a pessoa pede.
	useEffect(() => {
		if (isMobileViewport()) {
			setPaletteOpen(false);
			setConfigOpen(false);
			setShowMinimap(false);
		}
	}, []);

	const pushHistory = useEditorStore((s) => s.pushHistory);
	const undo = useEditorStore((s) => s.undo);
	const redo = useEditorStore((s) => s.redo);
	const canUndo = useEditorStore((s) => s.canUndo);
	const canRedo = useEditorStore((s) => s.canRedo);
	const selectedNodeId = useEditorStore((s) => s.selectedNodeId);
	const selectNode = useEditorStore((s) => s.selectNode);
	const isDirty = useEditorStore((s) => s.isDirty);
	const markSaved = useEditorStore((s) => s.markSaved);
	const reset = useEditorStore((s) => s.reset);
	const { mutate: validateGraph } = useMutation(
		trpc.flow.validateGraph.mutationOptions(),
	);
	const validationGraph = useMemo(
		() =>
			JSON.stringify({
				nodes: nodes.map((node) => ({
					id: node.id,
					type: node.type,
					data: node.data,
				})),
				edges: edges.map((edge) => ({
					id: edge.id,
					source: edge.source,
					target: edge.target,
					sourceHandle: edge.sourceHandle,
				})),
			}),
		[nodes, edges],
	);

	const paletteCounts = useMemo(() => {
		const counts: Record<PaletteTab, number> = {
			todos: 0,
			whatsapp: 0,
			instagram: 0,
			email: 0,
			logica: 0,
		};
		for (const cat of paletteCategories) {
			for (const item of cat.items) {
				counts.todos += 1;
				counts[getChannelForNodeType(item.type)] += 1;
			}
		}
		return counts;
	}, []);

	const filteredPalette = useMemo(() => {
		const query = normalizeSearchText(paletteSearch);
		return paletteCategories
			.map((cat) => ({
				label: cat.label,
				items: cat.items.filter((item) => {
					const channel = getChannelForNodeType(item.type);
					if (paletteTab !== "todos" && channel !== paletteTab) return false;
					if (!query) return true;
					const haystack = normalizeSearchText(
						[
							item.label,
							paletteDescriptions[item.type],
							paletteSearchKeywords[item.type] ?? "",
							cat.label,
							flowChannelLabels[channel],
						].join(" "),
					);
					return query.split(/\s+/).every((term) => haystack.includes(term));
				}),
			}))
			.filter((cat) => cat.items.length > 0);
	}, [paletteTab, paletteSearch]);

	const filteredPaletteCount = filteredPalette.reduce(
		(total, cat) => total + cat.items.length,
		0,
	);

	useEffect(() => {
		resetNodeIdCounter();
		reset();
		initialized.current = false;
	}, [reset]);

	useEffect(() => {
		setRenameValue(flow.name);
	}, [flow.name]);

	useEffect(() => {
		setGraphDiagnostics(flow.graphDiagnostics);
	}, [flow.graphDiagnostics]);

	useEffect(() => {
		const requestId = ++validationRequest.current;
		const timeout = window.setTimeout(() => {
			const graph = JSON.parse(validationGraph) as {
				nodes: Record<string, unknown>[];
				edges: Record<string, unknown>[];
			};
			validateGraph(
				{
					id: flowId,
					tenantId: organization.id,
					nodes: graph.nodes,
					edges: graph.edges,
				},
				{
					onSuccess: (diagnostics) => {
						if (requestId === validationRequest.current) {
							setGraphDiagnostics(diagnostics);
						}
					},
				},
			);
		}, 250);
		return () => window.clearTimeout(timeout);
	}, [flowId, organization.id, validateGraph, validationGraph]);

	useEffect(() => {
		if (initialized.current) return;
		if (nodes.length > 0 || edges.length > 0) {
			pushHistory(nodes, edges);
			initialized.current = true;
		}
	}, [nodes, edges, pushHistory]);

	const onConnect = useCallback(
		(connection: Connection) => {
			if (!canEdit) return;
			setEdges((eds) => {
				const label = getSourceHandleLabel(
					nodes,
					connection.source,
					connection.sourceHandle,
				);
				const next = addEdge({ ...connection, label, type: "smoothstep" }, eds);
				pushHistory(nodes, next);
				return next;
			});
		},
		[canEdit, setEdges, pushHistory, nodes],
	);

	const onNodeClick = useCallback(
		(_e: React.MouseEvent, node: Node) => {
			selectNode(node.id);
			setConfigOpen(true);
		},
		[selectNode],
	);

	const onPaneClick = useCallback(() => selectNode(null), [selectNode]);

	const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
	const diagnosticNodeIds = useMemo(
		() => new Set(graphDiagnostics.map((diagnostic) => diagnostic.nodeId)),
		[graphDiagnostics],
	);
	const diagnosticEdgeIds = useMemo(
		() =>
			new Set(
				graphDiagnostics.flatMap((diagnostic) =>
					diagnostic.edgeId ? [diagnostic.edgeId] : [],
				),
			),
		[graphDiagnostics],
	);
	// O erro vai como marca só de exibição nos dados do bloco (selo
	// "Verificar" + anel vermelho); o estado salvo não é alterado.
	const displayNodes = useMemo(
		() =>
			nodes.map((node) =>
				diagnosticNodeIds.has(node.id)
					? { ...node, data: { ...node.data, __diagnostic: true } }
					: node,
			),
		[nodes, diagnosticNodeIds],
	);
	const displayEdges = useMemo(
		() =>
			edges.map((edge) =>
				diagnosticEdgeIds.has(edge.id)
					? {
							...edge,
							animated: true,
							style: {
								...edge.style,
								stroke: "var(--destructive)",
								strokeWidth: 2.5,
							},
						}
					: edge,
			),
		[edges, diagnosticEdgeIds],
	);

	const updateNodeData = useCallback(
		(id: string, data: Partial<FlowNodeData>) => {
			if (!canEdit) return;
			setNodes((nds) => {
				let updatedData: FlowNodeData | null = null;
				const nextNodes = nds.map((node) => {
					if (node.id !== id) return node;
					const nextData = {
						...(node.data as unknown as FlowNodeData),
						...data,
					} as FlowNodeData;
					updatedData = nextData;
					return {
						...node,
						data: nextData as unknown as Record<string, unknown>,
					};
				});

				const nextEdges = updatedData
					? reconcileInteractiveEdges(edges, id, updatedData)
					: edges;
				if (nextEdges !== edges) setEdges(nextEdges);
				pushHistory(nextNodes, nextEdges);
				return nextNodes;
			});
		},
		[canEdit, setNodes, setEdges, pushHistory, edges],
	);

	const deleteNode = useCallback(
		(id: string) => {
			if (!canEdit || id === "trigger") return;
			setNodes((nds) => {
				const nextNodes = nds.filter((n) => n.id !== id);
				setEdges((eds) => {
					const nextEdges = eds.filter(
						(e) => e.source !== id && e.target !== id,
					);
					pushHistory(nextNodes, nextEdges);
					return nextEdges;
				});
				if (selectedNodeId === id) selectNode(null);
				return nextNodes;
			});
		},
		[canEdit, setNodes, setEdges, pushHistory, selectedNodeId, selectNode],
	);

	const focusDiagnostic = useCallback(
		(diagnostic: (typeof graphDiagnostics)[number]) => {
			selectNode(diagnostic.nodeId);
			setConfigOpen(true);
			setNodes((current) =>
				current.map((node) => ({
					...node,
					selected: node.id === diagnostic.nodeId,
				})),
			);
			setEdges((current) =>
				current.map((edge) => ({
					...edge,
					selected: edge.id === diagnostic.edgeId,
				})),
			);
			const target = nodes.find((node) => node.id === diagnostic.nodeId);
			if (target) {
				void reactFlowInstance?.fitView({
					nodes: [target],
					padding: 0.8,
					duration: 300,
				});
			}
		},
		[selectNode, setNodes, setEdges, nodes, reactFlowInstance],
	);

	const removeDiagnosticEdge = useCallback(
		(edgeId: string) => {
			setEdges((current) => {
				const nextEdges = current.filter((edge) => edge.id !== edgeId);
				pushHistory(nodes, nextEdges);
				return nextEdges;
			});
		},
		[setEdges, pushHistory, nodes],
	);

	const saveMut = useMutation(
		trpc.flow.update.mutationOptions({
			onSuccess: (updated) => {
				setGraphDiagnostics(updated.graphDiagnostics);
				markSaved();
				toast.success("Fluxo salvo");
				refetch();
			},
			onError: () => toast.error("Falha ao salvar"),
		}),
	);
	const renameMut = useMutation(
		trpc.flow.update.mutationOptions({
			onSuccess: () => {
				setRenameOpen(false);
				toast.success("Fluxo renomeado");
				refetch();
			},
			onError: () => toast.error("Falha ao renomear o fluxo"),
		}),
	);

	const handleRename = () => {
		const name = renameValue.trim();
		if (!name || name === flow.name) return;
		renameMut.mutate({ id: flowId, name, tenantId: organization.id });
	};

	const handleSave = () => {
		const triggerPayload = getTriggerPayload(nodes);

		saveMut.mutate({
			id: flowId,
			tenantId: organization.id,
			nodes: nodes as unknown as Record<string, unknown>[],
			edges: edges as unknown as Record<string, unknown>[],
			...(triggerPayload && {
				triggerType: triggerPayload.triggerType,
				triggerConfig: triggerPayload.triggerConfig,
			}),
		});
	};

	const handleAddNode = (type: PaletteNodeTypeName) => {
		if (!canEdit) return;
		// Nasce no meio da área visível do canvas, já selecionado.
		const centre = reactFlowInstance
			? reactFlowInstance.screenToFlowPosition({
					x: window.innerWidth / 2,
					y: window.innerHeight / 2,
				})
			: { x: 320, y: 160 };
		const jitter = Math.random() * 48;
		const newNode = createNode(
			type,
			centre.x - 140 + jitter,
			centre.y - 70 + jitter,
		);
		setNodes((nds) => {
			const next = [
				...nds.map((node) => ({ ...node, selected: false })),
				{ ...newNode, selected: true },
			];
			pushHistory(next, edges);
			return next;
		});
		selectNode(newNode.id);
		if (isMobileViewport()) {
			// Fecha a paleta para a pessoa ver o bloco no canvas;
			// a configuração abre tocando no bloco ou em "Configurar".
			setPaletteOpen(false);
		} else {
			setConfigOpen(true);
		}
	};

	const handlePaletteDragStart = (
		e: React.DragEvent,
		type: PaletteNodeTypeName,
	) => {
		e.dataTransfer.setData("application/whatsapp-flow-node", type);
		e.dataTransfer.effectAllowed = "move";
	};

	const handleCanvasDragOver = useCallback((e: React.DragEvent) => {
		e.preventDefault();
		e.dataTransfer.dropEffect = "move";
	}, []);

	const handleCanvasDrop = useCallback(
		(e: React.DragEvent) => {
			e.preventDefault();
			if (!canEdit) return;
			const type = e.dataTransfer.getData(
				"application/whatsapp-flow-node",
			) as PaletteNodeTypeName;
			if (!type || !reactFlowInstance) return;

			if (isTriggerType(type) && hasTriggerNode(nodes)) {
				toast.error("Só é permitido um bloco de gatilho por fluxo");
				return;
			}

			const position = reactFlowInstance.screenToFlowPosition({
				x: e.clientX,
				y: e.clientY,
			});
			const newNode = createNode(type, position.x, position.y);
			setNodes((nds) => {
				const next = [
					...nds.map((node) => ({ ...node, selected: false })),
					{ ...newNode, selected: true },
				];
				pushHistory(next, edges);
				return next;
			});
			selectNode(newNode.id);
		},
		[
			canEdit,
			reactFlowInstance,
			setNodes,
			pushHistory,
			edges,
			nodes,
			selectNode,
		],
	);

	const handleUndo = useCallback(() => {
		const entry = undo();
		if (entry) {
			setNodes(entry.nodes);
			setEdges(entry.edges);
		}
	}, [undo, setNodes, setEdges]);

	const handleRedo = useCallback(() => {
		const entry = redo();
		if (entry) {
			setNodes(entry.nodes);
			setEdges(entry.edges);
		}
	}, [redo, setNodes, setEdges]);

	const handleDeleteKey = useCallback(
		(e: KeyboardEvent) => {
			if (
				(e.key === "Delete" || e.key === "Backspace") &&
				selectedNodeId &&
				(e.target as HTMLElement)?.tagName !== "INPUT" &&
				(e.target as HTMLElement)?.tagName !== "TEXTAREA" &&
				(e.target as HTMLElement)?.tagName !== "SELECT"
			) {
				deleteNode(selectedNodeId);
			}
			if ((e.ctrlKey || e.metaKey) && e.key === "z" && !e.shiftKey) {
				e.preventDefault();
				handleUndo();
			}
			if ((e.ctrlKey || e.metaKey) && e.key === "z" && e.shiftKey) {
				e.preventDefault();
				handleRedo();
			}
		},
		[selectedNodeId, deleteNode, handleUndo, handleRedo],
	);

	useEffect(() => {
		window.addEventListener("keydown", handleDeleteKey);
		return () => window.removeEventListener("keydown", handleDeleteKey);
	}, [handleDeleteKey]);

	return (
		<div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
			<div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b bg-background px-3 py-2 sm:px-4">
				<div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
					<Link
						to="/dashboard/$organizationSlug/flows"
						params={{ organizationSlug: organization.slug }}
						className="flex items-center gap-1 py-1 font-medium text-muted-foreground text-sm hover:text-foreground"
					>
						<ArrowLeft className="size-4" />
						Voltar
					</Link>
					<Button
						type="button"
						variant={paletteOpen ? "secondary" : "outline"}
						size="sm"
						className="h-9 gap-1.5 px-3 text-sm"
						onClick={() => setPaletteOpen((open) => !open)}
						aria-pressed={paletteOpen}
						title={
							paletteOpen ? "Fechar paleta de blocos" : "Abrir paleta de blocos"
						}
					>
						<Blocks className="size-4" />
						Blocos
					</Button>
					<Dialog open={renameOpen} onOpenChange={setRenameOpen}>
						<div className="flex items-center gap-1">
							<h1 className="max-w-[42vw] truncate font-semibold text-base sm:max-w-xs">
								{flow.name}
								{isDirty && (
									<span className="ml-1 font-normal text-muted-foreground text-xs">
										(não salvo)
									</span>
								)}
							</h1>
							<DialogTrigger
								render={
									<Button
										type="button"
										variant="ghost"
										size="icon-xs"
										title={
											isOwner
												? "Renomear fluxo"
												: "Só o dono pode renomear este fluxo"
										}
										disabled={!isOwner}
									/>
								}
							>
								<Pencil className="size-3" />
							</DialogTrigger>
						</div>
						<DialogContent className="sm:max-w-sm">
							<DialogHeader>
								<DialogTitle>Renomear fluxo</DialogTitle>
								<DialogDescription>
									Atualize o nome de exibição deste fluxo.
								</DialogDescription>
							</DialogHeader>
							<Input
								value={renameValue}
								onChange={(event) => setRenameValue(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter") handleRename();
								}}
								placeholder="Nome do fluxo"
							/>
							<DialogFooter>
								<Button
									type="button"
									variant="outline"
									onClick={() => setRenameOpen(false)}
								>
									Cancelar
								</Button>
								<Button
									type="button"
									onClick={handleRename}
									disabled={
										renameMut.isPending ||
										!renameValue.trim() ||
										renameValue.trim() === flow.name
									}
								>
									{renameMut.isPending ? "Salvando..." : "Renomear"}
								</Button>
							</DialogFooter>
						</DialogContent>
					</Dialog>
					<Badge
						variant={
							flow.status === "active"
								? "default"
								: flow.status === "paused"
									? "secondary"
									: "outline"
						}
						className="hidden h-5 px-2 text-[11px] md:inline-flex"
					>
						{flow.status === "active"
							? "ativo"
							: flow.status === "paused"
								? "pausado"
								: "rascunho"}
					</Badge>
					<Badge
						variant={isOwner ? "secondary" : "outline"}
						className="hidden h-5 px-2 text-[11px] md:inline-flex"
					>
						{isOwner
							? "Seu fluxo"
							: `Compartilhado · ${(flow.accessCapability as string) === "editor" ? "editor" : "leitor"}`}
					</Badge>
					{!isOwner && flow.owner && (
						<span className="hidden max-w-52 truncate text-muted-foreground text-xs xl:block">
							Compartilhado por {flow.owner.name} · {flow.owner.email}
						</span>
					)}

					<Link
						to="/dashboard/$organizationSlug/flows/$flowId/sessions"
						params={{ organizationSlug: organization.slug, flowId }}
						className="flex items-center gap-1 py-1 font-medium text-muted-foreground text-sm hover:text-foreground"
						title="Sessões"
					>
						<Users className="size-4" />
						<span className="hidden sm:inline">Sessões</span>
					</Link>
					<Link
						to="/dashboard/$organizationSlug/flows/$flowId/logs"
						params={{ organizationSlug: organization.slug, flowId }}
						className="flex items-center gap-1 py-1 font-medium text-muted-foreground text-sm hover:text-foreground"
						title="Registros"
					>
						<ScrollText className="size-4" />
						<span className="hidden sm:inline">Registros</span>
					</Link>
				</div>
				<div className="flex flex-wrap items-center justify-end gap-1.5">
					{isOwner && (
						<ShareFlowDialog
							flowId={flowId}
							tenantId={flow.tenantId}
							ownerId={flow.userId}
						/>
					)}

					<Button
						variant="ghost"
						size="icon"
						className="size-9"
						disabled={!canEdit || !canUndo}
						onClick={handleUndo}
						title="Desfazer (Ctrl+Z)"
					>
						<Undo2 className="size-4" />
					</Button>
					<Button
						variant="ghost"
						size="icon"
						className="size-9"
						disabled={!canEdit || !canRedo}
						onClick={handleRedo}
						title="Refazer (Ctrl+Shift+Z)"
					>
						<Redo2 className="size-4" />
					</Button>
					<SimuladorFluxoZap nodes={nodes} edges={edges} flowId={flowId} />
					<DeployDialog
						flowId={flowId}
						flowName={flow.name}
						disabled={!canEdit || nodes.length === 0}
					/>
					<Button
						size="sm"
						className="h-9 px-3.5 text-sm"
						onClick={handleSave}
						disabled={!canEdit || saveMut.isPending}
					>
						<Save className="size-4" />
						{saveMut.isPending ? "Salvando..." : "Salvar"}
					</Button>
				</div>
			</div>

			<div className="relative flex min-h-0 flex-1 overflow-hidden">
				{/* Fundo escuro das gavetas no celular (paleta/painel) */}
				{(paletteOpen || configOpen) && (
					<button
						type="button"
						aria-label="Fechar paleta e painel"
						className="absolute inset-0 z-20 bg-black/40 md:hidden"
						onClick={() => {
							setPaletteOpen(false);
							setConfigOpen(false);
						}}
					/>
				)}

				{paletteOpen && (
					<Card className="absolute inset-y-0 left-0 z-30 flex w-[min(88vw,320px)] shrink-0 flex-col overflow-hidden rounded-none border-0 border-r bg-card shadow-2xl md:static md:z-auto md:w-72 md:shadow-none">
						<CardContent className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5">
							<div className="flex items-start justify-between gap-2">
								<div>
									<p className="font-semibold text-base">Adicionar blocos</p>
									<p className="text-muted-foreground text-sm">
										Toque ou clique para adicionar, ou arraste para o canvas.
									</p>
								</div>
								<Button
									type="button"
									variant="ghost"
									size="icon"
									className="size-9 shrink-0 md:hidden"
									onClick={() => setPaletteOpen(false)}
									aria-label="Fechar paleta de blocos"
								>
									<X className="size-5" />
								</Button>
							</div>

							<div className="relative">
								<Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
								<Input
									value={paletteSearch}
									onChange={(event) => setPaletteSearch(event.target.value)}
									placeholder="Buscar bloco… (ex.: pix, dm, tag)"
									aria-label="Buscar bloco"
									className="h-10 pr-9 pl-9 text-sm"
								/>
								{paletteSearch && (
									<Button
										type="button"
										variant="ghost"
										size="icon"
										className="absolute top-1/2 right-1 size-8 -translate-y-1/2"
										onClick={() => setPaletteSearch("")}
										aria-label="Limpar busca"
									>
										<X className="size-4" />
									</Button>
								)}
							</div>

							<div
								className="flex flex-wrap gap-1.5"
								role="tablist"
								aria-label="Filtrar blocos por canal"
							>
								{PALETTE_TABS.map((tab) => {
									const active = paletteTab === tab.id;
									const style =
										tab.id === "todos" ? null : channelStyles[tab.id];
									return (
										<Button
											key={tab.id}
											type="button"
											role="tab"
											aria-selected={active}
											variant="outline"
											size="sm"
											className={cn(
												"h-8 gap-1.5 rounded-full px-2.5 text-[13px]",
												active &&
													(style
														? cn(style.badge, "font-semibold")
														: "border-foreground bg-foreground font-semibold text-background hover:bg-foreground/90 hover:text-background"),
											)}
											onClick={() => setPaletteTab(tab.id)}
										>
											{style && (
												<span
													className={cn("size-2 rounded-full", style.dot)}
												/>
											)}
											{tab.label}
											<span className="text-[11px] opacity-70">
												{paletteCounts[tab.id]}
											</span>
										</Button>
									);
								})}
							</div>

							{filteredPaletteCount === 0 ? (
								<div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center">
									<p className="text-sm">
										Nenhum bloco encontrado
										{paletteSearch ? (
											<>
												{" "}
												para “<strong>{paletteSearch}</strong>”
											</>
										) : null}
										.
									</p>
									<Button
										type="button"
										variant="outline"
										size="sm"
										className="h-9 text-sm"
										onClick={() => {
											setPaletteSearch("");
											setPaletteTab("todos");
										}}
									>
										Limpar busca e filtro
									</Button>
								</div>
							) : (
								filteredPalette.map((cat) => (
									<div key={cat.label} className="flex flex-col gap-1.5">
										<p className="px-1 font-semibold text-muted-foreground text-xs uppercase tracking-wide">
											{cat.label}
										</p>
										{cat.items.map((item) => {
											const channel = getChannelForNodeType(item.type);
											const style = channelStyles[channel];
											return (
												<Button
													key={item.type}
													type="button"
													variant="ghost"
													className="group/palette h-auto min-h-14 justify-start gap-2.5 whitespace-normal rounded-xl border border-border bg-background px-2.5 py-2 text-left shadow-xs hover:bg-muted"
													draggable={canEdit}
													disabled={!canEdit}
													onDragStart={(e) =>
														handlePaletteDragStart(e, item.type)
													}
													onClick={() => handleAddNode(item.type)}
													title={`Adicionar: ${item.label} (${flowChannelLabels[channel]})`}
												>
													<GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground/40 group-hover/palette:text-muted-foreground/70" />
													<span
														className={cn(
															"flex size-9 shrink-0 items-center justify-center rounded-lg border",
															style.chip,
														)}
													>
														<item.icon
															className={cn("size-[18px]", style.icon)}
														/>
													</span>
													<span className="min-w-0 flex-1">
														<span className="block font-medium text-sm leading-tight">
															{item.label}
														</span>
														<span className="mt-0.5 line-clamp-2 block font-normal text-muted-foreground text-xs leading-snug">
															{paletteDescriptions[item.type]}
														</span>
													</span>
													<span
														className={cn(
															"size-2 shrink-0 rounded-full",
															style.dot,
														)}
														title={flowChannelLabels[channel]}
													/>
												</Button>
											);
										})}
									</div>
								))
							)}
						</CardContent>
					</Card>
				)}

				<Card className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-none border-0 bg-muted/20">
					<CardContent className="h-full min-h-0 flex-1 p-0">
						<ReactFlow
							className="size-full"
							nodes={displayNodes}
							nodesDraggable={canEdit}
							nodesConnectable={canEdit}
							edges={displayEdges}
							onNodesChange={onNodesChange}
							onEdgesChange={onEdgesChange}
							onConnect={onConnect}
							onNodeClick={onNodeClick}
							onPaneClick={onPaneClick}
							onInit={(instance) => {
								setReactFlowInstance(instance);
								// Enquadra o fluxo inteiro ao abrir (sem zoom exagerado).
								requestAnimationFrame(() => {
									void instance.fitView({
										padding: 0.25,
										maxZoom: 1,
										duration: 0,
									});
								});
							}}
							onDrop={handleCanvasDrop}
							onDragOver={handleCanvasDragOver}
							nodeTypes={nodeTypes}
							fitView
							fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
							minZoom={0.1}
							maxZoom={2}
							defaultEdgeOptions={{
								type: "smoothstep",
								interactionWidth: 24,
								style: { strokeWidth: 2.5 },
							}}
							connectionLineStyle={{ strokeWidth: 2.5 }}
							panOnDrag
							zoomOnPinch
							deleteKeyCode={null}
							proOptions={{ hideAttribution: true }}
						>
							<Background
								variant={BackgroundVariant.Dots}
								gap={24}
								size={1.5}
							/>
							<Controls
								position="bottom-left"
								showInteractive={false}
								className="flow-controls !m-3 [&_.react-flow__controls-button]:!size-10 [&_.react-flow__controls-button_svg]:!size-5"
							/>
							{showMinimap && (
								<MiniMap
									position="bottom-right"
									pannable
									zoomable
									style={{ width: 148, height: 96 }}
									maskColor="rgb(0 0 0 / 0.08)"
									nodeColor={(node) =>
										channelStyles[
											getChannelForNodeType(
												node.type,
												(node.data as { triggerKind?: string })?.triggerKind,
											)
										].minimapColor
									}
									nodeStrokeColor={() => "var(--background)"}
									nodeStrokeWidth={2}
									className="flow-minimap !m-3 max-w-[40vw]"
								/>
							)}
						</ReactFlow>
					</CardContent>

					{/* Ferramentas do canvas: enquadrar, minimapa e configuração */}
					<div className="absolute top-3 right-3 z-10 flex flex-wrap justify-end gap-1.5">
						{!configOpen && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="h-9 gap-1.5 bg-background/95 px-3 text-sm shadow-md backdrop-blur"
								onClick={() => setConfigOpen(true)}
							>
								<SlidersHorizontal className="size-4" />
								{selectedNode ? "Configurar bloco" : "Configuração"}
								{graphDiagnostics.length > 0 && (
									<span className="flex size-5 items-center justify-center rounded-full bg-destructive font-bold text-[11px] text-white">
										{graphDiagnostics.length}
									</span>
								)}
							</Button>
						)}
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="h-9 gap-1.5 bg-background/95 px-3 text-sm shadow-md backdrop-blur"
							onClick={() =>
								void reactFlowInstance?.fitView({
									padding: 0.25,
									maxZoom: 1,
									duration: 300,
								})
							}
							title="Enquadrar o fluxo inteiro na tela"
						>
							<Maximize className="size-4" />
							<span className="hidden sm:inline">Enquadrar</span>
						</Button>
						<Button
							type="button"
							variant={showMinimap ? "secondary" : "outline"}
							size="sm"
							className="h-9 gap-1.5 bg-background/95 px-3 text-sm shadow-md backdrop-blur"
							onClick={() => setShowMinimap((show) => !show)}
							aria-pressed={showMinimap}
							title={showMinimap ? "Ocultar minimapa" : "Mostrar minimapa"}
						>
							<MapIcon className="size-4" />
							<span className="hidden sm:inline">Minimapa</span>
						</Button>
					</div>
				</Card>

				{configOpen && (
					<Card className="absolute inset-y-0 right-0 z-30 flex w-[min(92vw,360px)] shrink-0 flex-col overflow-hidden rounded-none border-0 border-l bg-card shadow-2xl md:static md:z-auto md:w-[340px] md:shadow-none">
						<div className="flex shrink-0 items-center justify-between border-b px-3.5 py-2 md:hidden">
							<p className="font-semibold text-sm">Configuração do bloco</p>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								className="size-9"
								onClick={() => setConfigOpen(false)}
								aria-label="Fechar configuração do bloco"
							>
								<X className="size-5" />
							</Button>
						</div>
						<CardContent className="min-h-0 flex-1 overflow-y-auto p-0">
							{graphDiagnostics.length > 0 && (
								<div className="flex flex-col gap-2 border-b p-3.5">
									<div className="flex items-center gap-2 font-semibold text-destructive text-sm">
										<AlertTriangle className="size-4" />
										Problemas no fluxo ({graphDiagnostics.length})
									</div>
									{graphDiagnostics.map((diagnostic, index) => (
										<div
											key={`${diagnostic.issueCode}-${diagnostic.edgeId ?? diagnostic.nodeId}-${index}`}
											className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5"
										>
											<p className="text-[13px] leading-relaxed">
												{diagnostic.message}
											</p>
											{diagnostic.missingHandles?.length ? (
												<p className="text-muted-foreground text-xs">
													Faltando: {diagnostic.missingHandles.join(", ")}
												</p>
											) : null}
											<div className="flex gap-1.5">
												<Button
													type="button"
													variant="outline"
													size="sm"
													className="h-8 text-[13px]"
													onClick={() => focusDiagnostic(diagnostic)}
												>
													Focar
												</Button>
												{diagnostic.edgeId && (
													<Button
														type="button"
														variant="outline"
														size="sm"
														className="h-8 text-[13px] text-destructive"
														onClick={() => {
															if (diagnostic.edgeId) {
																removeDiagnosticEdge(diagnostic.edgeId);
															}
														}}
													>
														Excluir ligação
													</Button>
												)}
											</div>
										</div>
									))}
									<p className="text-muted-foreground text-xs">
										Reconecte as saídas faltantes manualmente a partir da saída
										da opção destacada.
									</p>
								</div>
							)}
							<NodeConfigPanel
								node={selectedNode}
								flowId={flowId}
								deviceId={flow.deviceId}
								canRotateWebhookToken={flow.accessCapability === "owner"}
								allNodes={nodes}
								edges={edges}
								onUpdate={updateNodeData}
								onDelete={deleteNode}
							/>
						</CardContent>
					</Card>
				)}
			</div>
		</div>
	);
}

const DEVICE_PROVIDER_LABELS: Record<string, string> = {
	baileys: "WhatsApp (Baileys)",
	meta_cloud: "WhatsApp (Meta Cloud)",
	instagram: "Instagram",
};
const DEVICE_STATUS_LABELS: Record<string, string> = {
	connected: "conectado",
	connecting: "conectando",
	disconnected: "desconectado",
	banned: "banido",
};

function DeployDialog({
	flowId,
	flowName,
	disabled,
}: {
	flowId: string;
	flowName: string;
	disabled: boolean;
}) {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const [open, setOpen] = useState(false);
	const [deviceId, setDeviceId] = useState("");

	const { data: devices } = useSuspenseQuery(
		trpc.device.listForDeploy.queryOptions({
			flowId,
			tenantId: organization.id,
		}),
	);

	const deployMut = useMutation(
		trpc.flow.deploy.mutationOptions({
			onSuccess: () => {
				setOpen(false);
				toast.success(`"${flowName}" publicado`);
			},
			onError: (err) => toast.error(err.message ?? "Falha ao publicar"),
		}),
	);

	useEffect(() => {
		if (open && devices && devices.length > 0 && !deviceId) {
			setDeviceId(devices[0].id);
		}
	}, [open, devices, deviceId]);

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger
				disabled={disabled}
				className={cn(buttonVariants({ size: "sm" }), "h-9 px-3.5 text-sm")}
			>
				<Play className="size-4" />
				Publicar
			</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Publicar fluxo</DialogTitle>
					<DialogDescription>
						Selecione o dispositivo (WhatsApp) ou a conta do Instagram onde este
						fluxo vai rodar.
					</DialogDescription>
				</DialogHeader>
				{devices && devices.length > 0 ? (
					<div className="flex flex-col gap-1">
						{devices.map((d) => {
							return (
								<Button
									key={d.id}
									type="button"
									variant="ghost"
									className={cn(
										"h-auto justify-start rounded-lg border px-3 py-2 text-left text-xs",
										deviceId === d.id
											? "border-primary bg-primary/10"
											: "border-border hover:bg-muted",
									)}
									onClick={() => setDeviceId(d.id)}
								>
									<span className="flex flex-col items-start gap-0.5">
										<span className="font-medium">{d.name}</span>
										<span className="text-[10px] text-muted-foreground">
											{DEVICE_PROVIDER_LABELS[d.provider] ?? d.provider} ·{" "}
											{DEVICE_STATUS_LABELS[d.status] ?? d.status}
										</span>
									</span>
								</Button>
							);
						})}
					</div>
				) : (
					<p className="text-muted-foreground text-xs">
						Nenhum dispositivo ou conta do Instagram disponível. Adicione um
						dispositivo ou conecte o Instagram antes.
					</p>
				)}
				<DialogFooter>
					<Button variant="outline" size="sm" onClick={() => setOpen(false)}>
						Cancelar
					</Button>
					<Button
						size="sm"
						disabled={!deviceId || deployMut.isPending}
						onClick={() =>
							deployMut.mutate({
								id: flowId,
								deviceId,
								tenantId: organization.id,
							})
						}
					>
						{deployMut.isPending ? "Publicando..." : "Publicar"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
