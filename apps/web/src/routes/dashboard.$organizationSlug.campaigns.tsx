import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import {
	AlertTriangle,
	ArrowLeft,
	ArrowRight,
	Check,
	Mail,
	Megaphone,
	Pause,
	Play,
	Send,
	ShieldAlert,
	XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { useActiveOrganization } from "@/components/active-organization";
import { PreviaMensagemCampanha } from "@/components/campanha-previa";
import {
	CaixaSelecao,
	Campo,
	CampoDataHoraBr,
	interpretarDataHoraBr,
	Selecao,
} from "@/components/controles-formulario";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute("/dashboard/$organizationSlug/campaigns")({
	component: CampaignsPage,
	validateSearch: z.object({ publico: z.string().optional() }),
});

const STATUS_LABELS: Record<string, string> = {
	rascunho: "Rascunho",
	agendada: "Agendada",
	enviando: "Enviando",
	pausada: "Pausada",
	cancelada: "Cancelada",
	concluida: "Concluída",
};
const RECIPIENT_STATUS_LABELS: Record<string, string> = {
	pendente: "Pendente",
	enviando: "Enviando",
	enviado: "Enviado",
	entregue: "Entregue",
	erro: "Erro",
	opt_out: "Opt-out",
	ignorado: "Ignorado",
	cancelado: "Cancelado",
};
const ORIGENS = [
	{ value: "message", label: "Já conversou" },
	{ value: "getfy", label: "Checkout/compra (getfy)" },
	{ value: "importacao", label: "Importado (CSV)" },
	{ value: "manual", label: "Manual" },
	{ value: "sync", label: "Sincronizado da agenda" },
] as const;
const PASSOS = [
	{ numero: 1, label: "Público" },
	{ numero: 2, label: "Mensagem" },
	{ numero: 3, label: "Ritmo e agendamento" },
	{ numero: 4, label: "Revisão" },
] as const;
const VARIAVEIS = [
	"{{primeiro_nome}}",
	"{{nome}}",
	"{{telefone}}",
	"{{email}}",
] as const;

type Channel = "whatsapp" | "email";
type AudienceTipo = "lista" | "tag" | "segmento" | "grupos";
type TipoMensagem =
	| "texto"
	| "imagem"
	| "link"
	| "video"
	| "audio"
	| "documento"
	| "figurinha";

function CampaignsPage() {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const tenantId = organization.id;
	const search = Route.useSearch();

	const { data: defaults } = useQuery(
		trpc.campaign.defaults.queryOptions({ tenantId }),
	);
	const { data: options } = useQuery(
		trpc.campaign.audienceOptions.queryOptions({ tenantId }),
	);
	const { data: campaigns = [], refetch: refetchCampaigns } = useQuery({
		...trpc.campaign.list.queryOptions({ tenantId }),
		refetchInterval: 5000,
	});
	const { data: emailProvider, refetch: refetchProvider } = useQuery(
		trpc.campaign.getEmailProvider.queryOptions({ tenantId }),
	);
	const { data: optOuts = [], refetch: refetchOptOuts } = useQuery(
		trpc.campaign.listOptOuts.queryOptions({ tenantId, limit: 100 }),
	);

	const [passo, setPasso] = useState(1);
	const [mostrarErros, setMostrarErros] = useState(false);
	const [channel, setChannel] = useState<Channel>("whatsapp");
	const [name, setName] = useState("");
	const [deviceId, setDeviceId] = useState("");
	const [subject, setSubject] = useState("");
	const [body, setBody] = useState("");
	const [tipo, setTipo] = useState<AudienceTipo>(
		search.publico === "grupos" ? "grupos" : "tag",
	);
	const [tagIds, setTagIds] = useState<string[]>([]);
	const [contactIds, setContactIds] = useState<string[]>([]);
	const [buscaContato, setBuscaContato] = useState("");
	const [origens, setOrigens] = useState<string[]>([]);
	const [groupIds, setGroupIds] = useState<string[]>([]);
	const [groupTagIds, setGroupTagIds] = useState<string[]>([]);
	const [todosGrupos, setTodosGrupos] = useState(false);
	const [messageType, setMessageType] = useState<TipoMensagem>("texto");
	const [mediaUrl, setMediaUrl] = useState("");
	const [produto, setProduto] = useState("");
	const [onlyPrior, setOnlyPrior] = useState(true);
	const [confirmNoPrior, setConfirmNoPrior] = useState(false);
	const [intervalMin, setIntervalMin] = useState(30);
	const [intervalMax, setIntervalMax] = useState(90);
	const [dailyLimit, setDailyLimit] = useState(50);
	const [dailyGrowth, setDailyGrowth] = useState(10);
	const [allowTransactional, setAllowTransactional] = useState(false);
	const [confirmTransactional, setConfirmTransactional] = useState(false);
	/** Data/hora mascarada dd/mm/aaaa hh:mm (vazio = sem agendamento). */
	const [scheduledAt, setScheduledAt] = useState("");
	const [preview, setPreview] = useState<{
		total: number;
		enviaveis: number;
		optOut: number;
		semDestino: number;
		avisos: string[];
	} | null>(null);
	const [reportCampaignId, setReportCampaignId] = useState<string | null>(null);
	const [reportStatus, setReportStatus] = useState("");
	const { data: recipients = [] } = useQuery({
		...trpc.campaign.recipients.queryOptions({
			tenantId,
			campaignId: reportCampaignId ?? "",
			status: reportStatus || undefined,
			limit: 200,
			offset: 0,
		}),
		enabled: Boolean(reportCampaignId),
		refetchInterval: reportCampaignId ? 5000 : false,
	});

	// Provedor de e-mail de campanhas
	const [providerForm, setProviderForm] = useState({
		providerName: "",
		host: "",
		port: 587,
		secure: false,
		user: "",
		password: "",
		fromAddress: "",
		fromName: "",
	});
	const [optOutForm, setOptOutForm] = useState({
		channel: "whatsapp" as Channel,
		destination: "",
	});

	const audience = useMemo(
		() => ({
			tipo,
			tagIds: tipo === "lista" || tipo === "grupos" ? [] : tagIds,
			contactIds: tipo === "lista" ? contactIds : [],
			groupIds: tipo === "grupos" && !todosGrupos ? groupIds : [],
			groupTagIds: tipo === "grupos" && !todosGrupos ? groupTagIds : [],
			todosGrupos: tipo === "grupos" ? todosGrupos : false,
			origens:
				tipo === "segmento"
					? (origens as (
							| "message"
							| "getfy"
							| "importacao"
							| "manual"
							| "sync"
						)[])
					: [],
			produtoComprado: tipo === "segmento" && produto ? produto : undefined,
		}),
		[
			tipo,
			tagIds,
			contactIds,
			origens,
			produto,
			groupIds,
			groupTagIds,
			todosGrupos,
		],
	);

	// Mudou o público/canal: a prévia anterior não vale mais.
	// biome-ignore lint/correctness/useExhaustiveDependencies: só limpa a prévia quando o público muda
	useEffect(() => {
		setPreview(null);
	}, [audience, channel, deviceId, onlyPrior, allowTransactional]);

	const scheduledDate = interpretarDataHoraBr(scheduledAt);
	const remetenteEmail = emailProvider?.configured ? emailProvider : null;
	const deviceSelecionado = (options?.devices ?? []).find(
		(deviceRow) => deviceRow.id === deviceId,
	);

	/** Validação por passo, espelhando os limites que a API impõe. */
	const errosPorPasso: string[][] = useMemo(() => {
		const passo1: string[] = [];
		if (!name.trim()) passo1.push("Dê um nome para a campanha.");
		if (name.trim().length > 120)
			passo1.push("O nome pode ter no máximo 120 caracteres.");
		if (channel === "whatsapp" && !deviceId)
			passo1.push("Selecione o dispositivo que envia no WhatsApp.");
		if (tipo === "tag" && tagIds.length === 0)
			passo1.push("Selecione pelo menos uma tag para o público.");
		if (tipo === "lista" && contactIds.length === 0)
			passo1.push("Selecione pelo menos um contato para a lista.");
		if (tipo === "grupos" && channel !== "whatsapp")
			passo1.push("Campanha para grupos é só no WhatsApp (por QR/Baileys).");
		if (
			tipo === "grupos" &&
			!todosGrupos &&
			groupIds.length === 0 &&
			groupTagIds.length === 0
		)
			passo1.push(
				"Selecione todos os grupos, grupos específicos ou tags de grupo.",
			);
		if (tipo !== "grupos" && !onlyPrior && !confirmNoPrior)
			passo1.push(
				"Confirme que entende o risco de enviar para quem não tem relação prévia.",
			);

		const passo2: string[] = [];
		if (channel === "email" && !subject.trim())
			passo2.push("Campanha de e-mail precisa de assunto.");
		if (subject.trim().length > 200)
			passo2.push("O assunto pode ter no máximo 200 caracteres.");
		if (!body.trim()) passo2.push("Escreva a mensagem da campanha.");
		if (body.trim().length > 4000)
			passo2.push("A mensagem pode ter no máximo 4000 caracteres.");
		if (
			channel === "whatsapp" &&
			messageType !== "texto" &&
			!/^https:\/\//i.test(mediaUrl.trim())
		)
			passo2.push(
				messageType === "imagem"
					? "Informe a URL pública (https) da imagem."
					: "Informe a URL pública (https) do link.",
			);

		const passo3: string[] = [];
		const intervaloMinimo = channel === "whatsapp" ? 10 : 1;
		const tetoMaximo = channel === "whatsapp" ? 1000 : 10000;
		if (!Number.isInteger(intervalMin) || intervalMin < intervaloMinimo)
			passo3.push(
				`Intervalo mínimo deve ser de pelo menos ${intervaloMinimo} segundos neste canal (proteção contra banimento/bloqueio).`,
			);
		if (
			!Number.isInteger(intervalMax) ||
			intervalMax < intervalMin ||
			intervalMax > 3600
		)
			passo3.push(
				"Intervalo máximo deve ser maior ou igual ao mínimo (até 3600 segundos).",
			);
		if (
			!Number.isInteger(dailyLimit) ||
			dailyLimit < 1 ||
			dailyLimit > tetoMaximo
		)
			passo3.push(
				`Teto diário deve ficar entre 1 e ${tetoMaximo} neste canal.`,
			);
		if (!Number.isInteger(dailyGrowth) || dailyGrowth < 0 || dailyGrowth > 1000)
			passo3.push("Crescimento diário do teto deve ficar entre 0 e 1000.");
		if (channel === "email" && allowTransactional && !confirmTransactional)
			passo3.push(
				"Confirme que entende o risco de usar o SMTP transacional em campanha.",
			);
		if (scheduledAt.trim() && !scheduledDate)
			passo3.push("Data/hora de agendamento inválida — use dd/mm/aaaa hh:mm.");
		if (scheduledDate && scheduledDate.getTime() <= Date.now())
			passo3.push("O agendamento precisa ser uma data/hora futura.");

		return [passo1, passo2, passo3, []];
	}, [
		name,
		channel,
		deviceId,
		tipo,
		tagIds,
		contactIds,
		groupIds,
		groupTagIds,
		todosGrupos,
		messageType,
		mediaUrl,
		onlyPrior,
		confirmNoPrior,
		subject,
		body,
		intervalMin,
		intervalMax,
		dailyLimit,
		dailyGrowth,
		allowTransactional,
		confirmTransactional,
		scheduledAt,
		scheduledDate,
	]);

	const irParaPasso = (destino: number) => {
		if (destino < passo) {
			setPasso(destino);
			setMostrarErros(false);
			return;
		}
		// Avançando (inclusive pelo indicador): valida os passos anteriores.
		for (let atual = passo; atual < destino; atual++) {
			if ((errosPorPasso[atual - 1] ?? []).length > 0) {
				setPasso(atual);
				setMostrarErros(true);
				toast.error(`Confira o passo ${atual} antes de continuar`);
				return;
			}
		}
		setPasso(destino);
		setMostrarErros(false);
	};

	const invalidate = () => {
		void queryClient.invalidateQueries();
		void refetchCampaigns();
	};
	const runPreview = async () => {
		try {
			const data = await queryClient.fetchQuery(
				trpc.campaign.previewAudience.queryOptions({
					tenantId,
					channel,
					deviceId: channel === "whatsapp" ? deviceId || null : null,
					audience,
					onlyPriorRelationship: tipo === "grupos" ? false : onlyPrior,
					allowTransactionalSmtp: allowTransactional,
				}),
			);
			setPreview(data);
		} catch (error) {
			toast.error(error instanceof Error ? error.message : "Erro na prévia");
		}
	};

	const createMut = useMutation(
		trpc.campaign.create.mutationOptions({
			onSuccess: (data) => {
				toast.success(
					data.status === "rascunho"
						? "Rascunho salvo"
						: `Campanha ${STATUS_LABELS[data.status] ?? data.status}: ${data.enviaveis} destinatário(s) enviáveis, ${data.optOut} em opt-out`,
				);
				invalidate();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const pauseMut = useMutation(
		trpc.campaign.pause.mutationOptions({
			onSuccess: () => {
				toast.success("Campanha pausada");
				invalidate();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const resumeMut = useMutation(
		trpc.campaign.resume.mutationOptions({
			onSuccess: () => {
				toast.success("Campanha retomada");
				invalidate();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const cancelMut = useMutation(
		trpc.campaign.cancel.mutationOptions({
			onSuccess: () => {
				toast.success("Campanha cancelada");
				invalidate();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const providerMut = useMutation(
		trpc.campaign.setEmailProvider.mutationOptions({
			onSuccess: () => {
				toast.success("Provedor de e-mail de campanhas salvo");
				void refetchProvider();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const addOptOutMut = useMutation(
		trpc.campaign.addOptOut.mutationOptions({
			onSuccess: () => {
				toast.success("Opt-out registrado");
				setOptOutForm({ ...optOutForm, destination: "" });
				void refetchOptOuts();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const removeOptOutMut = useMutation(
		trpc.campaign.removeOptOut.mutationOptions({
			onSuccess: () => {
				toast.success("Opt-out removido");
				void refetchOptOuts();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const switchChannel = (next: Channel) => {
		setChannel(next);
		if (next === "email" && tipo === "grupos") setTipo("tag");
		const pacing = defaults?.defaults[next];
		if (pacing) {
			setIntervalMin(pacing.intervalMinSeconds);
			setIntervalMax(pacing.intervalMaxSeconds);
			setDailyLimit(pacing.dailyLimit);
			setDailyGrowth(pacing.dailyLimitGrowth);
		}
		setPreview(null);
	};

	const submit = (acao: "rascunho" | "agendar" | "iniciar") => {
		if (acao !== "rascunho") {
			const passoInvalido = errosPorPasso.findIndex(
				(erros) => erros.length > 0,
			);
			if (passoInvalido >= 0) {
				setPasso(passoInvalido + 1);
				setMostrarErros(true);
				toast.error(`Confira o passo ${passoInvalido + 1} antes de continuar`);
				return;
			}
			if (acao === "agendar" && !scheduledDate) {
				setPasso(3);
				setMostrarErros(true);
				toast.error("Informe a data/hora do agendamento no passo 3");
				return;
			}
		}
		createMut.mutate({
			tenantId,
			channel,
			name,
			deviceId: channel === "whatsapp" ? deviceId || null : null,
			subject: channel === "email" ? subject : null,
			body,
			messageType: channel === "whatsapp" ? messageType : "texto",
			mediaUrl:
				channel === "whatsapp" && messageType !== "texto" ? mediaUrl : null,
			audience,
			onlyPriorRelationship: tipo === "grupos" ? false : onlyPrior,
			confirmNoPriorRelationship: confirmNoPrior,
			intervalMinSeconds: intervalMin,
			intervalMaxSeconds: intervalMax,
			dailyLimit,
			dailyLimitGrowth: dailyGrowth,
			allowTransactionalSmtp: channel === "email" ? allowTransactional : false,
			confirmTransactionalSmtp: confirmTransactional,
			scheduledAt: acao === "agendar" ? scheduledDate : null,
			acao,
		});
	};

	const toggleInList = (
		list: string[],
		setList: (value: string[]) => void,
		value: string,
	) => {
		setList(
			list.includes(value)
				? list.filter((item) => item !== value)
				: [...list, value],
		);
	};

	const contatosFiltrados = (options?.contacts ?? []).filter((contactRow) => {
		const termo = buscaContato.trim().toLowerCase();
		if (!termo) return true;
		return [
			contactRow.name,
			contactRow.pushName,
			contactRow.phoneNumber,
			contactRow.email,
		]
			.filter(Boolean)
			.some((valor) => valor?.toLowerCase().includes(termo));
	});
	const tagsSelecionadas = (options?.tags ?? [])
		.filter((tagRow) => tagIds.includes(tagRow.id))
		.map((tagRow) => tagRow.name);
	const gruposDoDevice = (options?.groups ?? []).filter(
		(grupo) => grupo.deviceId === deviceId,
	);
	const groupTagsDoDevice = (options?.groupTags ?? []).filter((tagRow) =>
		gruposDoDevice.some((grupo) =>
			grupo.tags.some((grupoTag) => grupoTag.id === tagRow.id),
		),
	);
	const resumoPublico =
		tipo === "grupos"
			? todosGrupos
				? `Todos os grupos do dispositivo (${gruposDoDevice.length} sincronizados)`
				: `Grupos: ${groupIds.length} selecionado(s) · tags de grupo: ${
						groupTagsDoDevice
							.filter((tagRow) => groupTagIds.includes(tagRow.id))
							.map((tagRow) => tagRow.name)
							.join(", ") || "nenhuma"
					}`
			: tipo === "lista"
				? `Lista com ${contactIds.length} contato(s) escolhido(s)`
				: tipo === "tag"
					? `Tag(s): ${tagsSelecionadas.join(", ") || "nenhuma selecionada"}`
					: `Segmento — tags: ${tagsSelecionadas.join(", ") || "todas"} · origem: ${
							ORIGENS.filter((origem) => origens.includes(origem.value))
								.map((origem) => origem.label)
								.join(", ") || "todas"
						}${produto ? ` · comprou: ${produto}` : ""}`;
	const errosDoPasso = errosPorPasso[passo - 1] ?? [];
	const semProvedorEmail =
		channel === "email" &&
		defaults !== undefined &&
		!defaults.hasCampaignEmailProvider &&
		!allowTransactional;

	const previaPublico = preview ? (
		<div className="rounded-md border p-3 text-xs">
			<strong>Prévia do público:</strong> {preview.enviaveis} enviáveis de{" "}
			{preview.total} no público (
			{tipo === "grupos"
				? `${preview.semDestino} grupo(s) em que o número não é mais membro`
				: `${preview.optOut} em opt-out, ${preview.semDestino} sem ${channel === "whatsapp" ? "telefone" : "e-mail"} válido`}
			).
			{preview.avisos.map((aviso) => (
				<p key={aviso} className="mt-1 text-muted-foreground">
					{aviso}
				</p>
			))}
		</div>
	) : null;

	return (
		<div className="flex min-w-0 flex-col gap-4 p-4">
			<div>
				<h1 className="flex items-center gap-2 font-semibold text-lg">
					<Megaphone className="size-5" /> Campanhas
				</h1>
				<p className="text-muted-foreground text-sm">
					Disparo para lista, tag, segmento ou grupos no WhatsApp e no e-mail,
					com intervalo aleatório, teto diário e opt-out respeitado nos
					contatos.
				</p>
			</div>

			<div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
				<ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
				<div className="flex min-w-0 flex-col gap-1">
					<strong>Risco de banimento e de spam — leia antes de enviar</strong>
					{(tipo === "grupos"
						? (defaults?.avisosGrupos ?? [])
						: channel === "whatsapp"
							? (defaults?.avisosWhatsapp ?? [])
							: (defaults?.avisosEmail ?? [])
					).map((aviso) => (
						<span key={aviso}>{aviso}</span>
					))}
				</div>
			</div>

			<section className="flex min-w-0 flex-col gap-4 rounded-lg border p-4">
				<h2 className="font-semibold text-sm">Nova campanha</h2>

				<ol
					className="flex gap-1 overflow-x-auto pb-1"
					aria-label="Passos da campanha"
				>
					{PASSOS.map((item) => {
						const atual = item.numero === passo;
						const concluido =
							item.numero < passo &&
							(errosPorPasso[item.numero - 1] ?? []).length === 0;
						return (
							<li key={item.numero} className="shrink-0">
								<button
									type="button"
									aria-current={atual ? "step" : undefined}
									onClick={() => irParaPasso(item.numero)}
									className={`flex items-center gap-2 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs transition-colors ${
										atual
											? "border-primary bg-primary text-primary-foreground"
											: "border-input bg-background hover:bg-muted"
									}`}
								>
									<span
										className={`flex size-5 items-center justify-center rounded-full font-semibold text-[11px] ${
											atual
												? "bg-primary-foreground text-primary"
												: "bg-muted text-muted-foreground"
										}`}
									>
										{concluido ? <Check className="size-3" /> : item.numero}
									</span>
									{item.label}
								</button>
							</li>
						);
					})}
				</ol>

				{mostrarErros && errosDoPasso.length > 0 ? (
					<div
						role="alert"
						className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs"
					>
						<strong>Confira antes de continuar:</strong>
						<ul className="mt-1 list-disc pl-4">
							{errosDoPasso.map((erro) => (
								<li key={erro}>{erro}</li>
							))}
						</ul>
					</div>
				) : null}

				{passo === 1 ? (
					<div className="flex flex-col gap-4">
						<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
							<Campo label="Canal" htmlFor="campanha-canal">
								<Selecao
									id="campanha-canal"
									value={channel}
									onChange={(value) => switchChannel(value as Channel)}
									options={[
										{ value: "whatsapp", label: "WhatsApp" },
										{ value: "email", label: "E-mail" },
									]}
								/>
							</Campo>
							<Campo label="Nome da campanha" htmlFor="campanha-nome">
								<Input
									id="campanha-nome"
									value={name}
									maxLength={120}
									placeholder="Ex.: Promoção de dezembro"
									onChange={(e) => setName(e.target.value)}
								/>
							</Campo>
							{channel === "whatsapp" ? (
								<Campo
									label="Dispositivo que envia"
									htmlFor="campanha-dispositivo"
									hint={
										tipo === "grupos"
											? "Grupos só por QR (Baileys); a API oficial da Meta não envia para grupos."
											: "O público é dos contatos deste dispositivo."
									}
								>
									<Selecao
										id="campanha-dispositivo"
										value={deviceId}
										onChange={setDeviceId}
										placeholder="Selecione o dispositivo…"
										options={(options?.devices ?? []).map((deviceRow) => ({
											value: deviceRow.id,
											label: `${deviceRow.name} (${
												deviceRow.provider === "meta_cloud"
													? "API oficial Meta"
													: "QR/não oficial"
											}${deviceRow.status === "connected" ? ", conectado" : ", desconectado"})`,
										}))}
									/>
								</Campo>
							) : null}
						</div>

						<div className="grid gap-4 lg:grid-cols-2">
							<div className="flex min-w-0 flex-col gap-3">
								<Campo label="Público" htmlFor="campanha-publico">
									<Selecao
										id="campanha-publico"
										value={tipo}
										onChange={(value) => setTipo(value as AudienceTipo)}
										options={[
											{ value: "tag", label: "Por tag" },
											{ value: "lista", label: "Lista (contatos escolhidos)" },
											{
												value: "segmento",
												label: "Segmento (tags + origem + produto comprado)",
											},
										]}
									/>
								</Campo>
								{tipo !== "grupos" ? (
									<div className="flex flex-wrap gap-2 text-xs">
										<button
											type="button"
											className="rounded-md border px-2 py-1"
											onClick={() => {
												setTipo("segmento");
												setOrigens(["getfy"]);
											}}
										>
											Preset: compradores (Getfy)
										</button>
										<button
											type="button"
											className="rounded-md border px-2 py-1"
											onClick={() => {
												setTipo("segmento");
												setOrigens(["importacao"]);
											}}
										>
											Preset: importados (CSV)
										</button>
									</div>
								) : null}
								{tipo === "grupos" ? (
									<div className="flex min-w-0 flex-col gap-3 text-xs">
										<CaixaSelecao
											checked={todosGrupos}
											onChange={setTodosGrupos}
										>
											<strong>Todos os grupos deste dispositivo</strong> (
											{gruposDoDevice.length} sincronizados)
										</CaixaSelecao>
										{!todosGrupos ? (
											<>
												{groupTagsDoDevice.length > 0 ? (
													<div className="flex flex-col gap-1.5">
														<span className="font-medium">
															Por tag de grupo
														</span>
														<div className="flex flex-wrap gap-2">
															{groupTagsDoDevice.map((tagRow) => (
																<CaixaSelecao
																	key={tagRow.id}
																	className="items-center rounded-md border px-2 py-1.5"
																	checked={groupTagIds.includes(tagRow.id)}
																	onChange={() =>
																		toggleInList(
																			groupTagIds,
																			setGroupTagIds,
																			tagRow.id,
																		)
																	}
																>
																	{tagRow.name}
																</CaixaSelecao>
															))}
														</div>
													</div>
												) : null}
												<div className="flex flex-col gap-1.5">
													<span className="font-medium">
														Grupos específicos ({groupIds.length} selecionados)
													</span>
													<div className="flex max-h-52 flex-col gap-1 overflow-y-auto rounded-md border p-2">
														{gruposDoDevice.length === 0 ? (
															<span className="text-muted-foreground">
																Nenhum grupo sincronizado neste dispositivo —
																sincronize em Grupos.
															</span>
														) : (
															gruposDoDevice.map((grupo) => (
																<CaixaSelecao
																	key={grupo.id}
																	className="items-center rounded px-1 py-0.5 hover:bg-muted"
																	checked={groupIds.includes(grupo.id)}
																	onChange={() =>
																		toggleInList(
																			groupIds,
																			setGroupIds,
																			grupo.id,
																		)
																	}
																>
																	{grupo.subject} — {grupo.participantCount}{" "}
																	membros
																	{grupo.isMember
																		? ""
																		: " (número saiu do grupo)"}
																	{grupo.tags.length > 0
																		? ` · ${grupo.tags.map((gt) => gt.name).join(", ")}`
																		: ""}
																</CaixaSelecao>
															))
														)}
													</div>
												</div>
											</>
										) : null}
									</div>
								) : tipo !== "lista" ? (
									<div className="flex flex-col gap-1.5 text-xs">
										<span className="font-medium">
											Tags{tipo === "segmento" ? " (opcional)" : ""}
										</span>
										{(options?.tags ?? []).length === 0 ? (
											<span className="text-muted-foreground">
												Nenhuma tag ainda — crie em Contatos ou nos fluxos.
											</span>
										) : (
											<div className="flex flex-wrap gap-2">
												{(options?.tags ?? []).map((tagRow) => (
													<CaixaSelecao
														key={tagRow.id}
														className="items-center rounded-md border px-2 py-1.5"
														checked={tagIds.includes(tagRow.id)}
														onChange={() =>
															toggleInList(tagIds, setTagIds, tagRow.id)
														}
													>
														{tagRow.name}
													</CaixaSelecao>
												))}
											</div>
										)}
									</div>
								) : (
									<div className="flex min-w-0 flex-col gap-2 text-xs">
										<span className="font-medium">
											Contatos ({contactIds.length} selecionados)
										</span>
										<Input
											value={buscaContato}
											onChange={(e) => setBuscaContato(e.target.value)}
											placeholder="Buscar por nome, telefone ou e-mail"
											aria-label="Buscar contato"
										/>
										<div className="flex max-h-52 flex-col gap-1 overflow-y-auto rounded-md border p-2">
											{contatosFiltrados.length === 0 ? (
												<span className="text-muted-foreground">
													Nenhum contato encontrado.
												</span>
											) : (
												contatosFiltrados.map((contactRow) => (
													<CaixaSelecao
														key={contactRow.id}
														className="items-center rounded px-1 py-0.5 hover:bg-muted"
														checked={contactIds.includes(contactRow.id)}
														onChange={() =>
															toggleInList(
																contactIds,
																setContactIds,
																contactRow.id,
															)
														}
													>
														{contactRow.name ??
															contactRow.pushName ??
															"Sem nome"}{" "}
														—{" "}
														{channel === "whatsapp"
															? (contactRow.phoneNumber ?? "sem telefone")
															: (contactRow.email ?? "sem e-mail")}
													</CaixaSelecao>
												))
											)}
										</div>
									</div>
								)}
								{tipo === "segmento" ? (
									<>
										<div className="flex flex-col gap-1.5 text-xs">
											<span className="font-medium">
												Origem do contato (opcional)
											</span>
											<div className="flex flex-wrap gap-2">
												{ORIGENS.map((origem) => (
													<CaixaSelecao
														key={origem.value}
														className="items-center rounded-md border px-2 py-1.5"
														checked={origens.includes(origem.value)}
														onChange={() =>
															toggleInList(origens, setOrigens, origem.value)
														}
													>
														{origem.label}
													</CaixaSelecao>
												))}
											</div>
										</div>
										<Campo
											label="Produto comprado (via getfy, pedido pago)"
											htmlFor="campanha-produto"
											hint="Segmento sem nenhum filtro alcança todos os contatos (respeitando a relação prévia e o opt-out)."
										>
											<Input
												id="campanha-produto"
												value={produto}
												onChange={(e) => setProduto(e.target.value)}
												placeholder="Trecho do nome do produto"
												list="produtos-comprados"
											/>
											<datalist id="produtos-comprados">
												{(options?.produtos ?? []).map((produtoNome) => (
													<option key={produtoNome} value={produtoNome} />
												))}
											</datalist>
										</Campo>
									</>
								) : null}
							</div>

							<div className="flex min-w-0 flex-col gap-3">
								{tipo === "grupos" ? (
									<div className="flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
										<strong>Campanha em grupos — risco de banimento</strong>
										{(defaults?.avisosGrupos ?? []).map((aviso) => (
											<span key={aviso}>{aviso}</span>
										))}
										{deviceSelecionado &&
										deviceSelecionado.provider !== "baileys" ? (
											<span className="font-medium text-destructive">
												Este dispositivo usa a API oficial da Meta, que não
												envia para grupos. Selecione um dispositivo por QR
												(Baileys).
											</span>
										) : null}
									</div>
								) : (
									<>
										<CaixaSelecao
											checked={onlyPrior}
											onChange={(checked) => {
												setOnlyPrior(checked);
												if (checked) setConfirmNoPrior(false);
											}}
										>
											<strong>
												Só contatos com relação prévia (recomendado)
											</strong>{" "}
											— já conversaram ou compraram/checkout. Importados e
											sincronizados da agenda ficam de fora.
										</CaixaSelecao>
										{!onlyPrior ? (
											<CaixaSelecao
												className="rounded-md border border-destructive/40 bg-destructive/10 p-2"
												checked={confirmNoPrior}
												onChange={setConfirmNoPrior}
											>
												<AlertTriangle className="mr-1 inline size-3.5" />
												Entendo que enviar para quem nunca teve relação comigo
												aumenta muito denúncias, bloqueios e risco de
												banimento/spam.
											</CaixaSelecao>
										) : null}
										<p className="text-muted-foreground text-xs">
											Quem pediu opt-out (respondeu PARAR no WhatsApp ou clicou
											no descadastro do e-mail) sai automaticamente do público,
											na montagem e de novo na hora do envio.
										</p>
									</>
								)}
								<div>
									<Button
										size="sm"
										variant="outline"
										onClick={() => void runPreview()}
									>
										Ver prévia do público
									</Button>
								</div>
								{previaPublico}
							</div>
						</div>
					</div>
				) : null}

				{passo === 2 ? (
					<div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
						<div className="flex min-w-0 flex-col gap-3">
							{channel === "email" ? (
								<Campo label="Assunto do e-mail" htmlFor="campanha-assunto">
									<Input
										id="campanha-assunto"
										value={subject}
										maxLength={200}
										onChange={(e) => setSubject(e.target.value)}
										placeholder="Ex.: {{primeiro_nome}}, sua oferta chegou"
									/>
								</Campo>
							) : null}
							{channel === "whatsapp" ? (
								<Campo
									label="Tipo de mensagem"
									htmlFor="campanha-tipo-mensagem"
								>
									<Selecao
										id="campanha-tipo-mensagem"
										value={messageType}
										onChange={(value) => setMessageType(value as TipoMensagem)}
										options={[
											{ value: "texto", label: "Texto" },
											{ value: "imagem", label: "Imagem (URL) + legenda" },
											{ value: "link", label: "Texto com link (prévia)" },
											{ value: "video", label: "Vídeo (URL) + legenda" },
											{ value: "audio", label: "Áudio (URL)" },
											{
												value: "documento",
												label: "Documento (URL) + legenda",
											},
											{ value: "figurinha", label: "Figurinha (URL .webp)" },
										]}
									/>
								</Campo>
							) : null}
							{channel === "whatsapp" && messageType !== "texto" ? (
								<Campo
									label={
										messageType === "imagem"
											? "URL pública (https) da imagem"
											: "URL pública (https) do link"
									}
									htmlFor="campanha-media-url"
								>
									<Input
										id="campanha-media-url"
										value={mediaUrl}
										placeholder="https://…"
										onChange={(e) => setMediaUrl(e.target.value)}
									/>
								</Campo>
							) : null}
							<Campo
								label={
									messageType === "imagem" && channel === "whatsapp"
										? "Legenda da imagem"
										: "Mensagem"
								}
								htmlFor="campanha-mensagem"
								hint={`${body.trim().length}/4000 caracteres. ${tipo === "grupos" ? "Use {{grupo}} para o nome do grupo." : "As variáveis são trocadas pelos dados de cada contato."}`}
							>
								<Textarea
									id="campanha-mensagem"
									value={body}
									maxLength={4000}
									onChange={(e) => setBody(e.target.value)}
									rows={8}
									placeholder={
										channel === "whatsapp"
											? "Olá {{primeiro_nome}}! … (a instrução “Responda PARAR” é acrescentada automaticamente)"
											: "Olá {{primeiro_nome}}! … (o link de descadastro é acrescentado automaticamente)"
									}
								/>
							</Campo>
							<div className="flex flex-wrap items-center gap-1.5 text-xs">
								<span className="text-muted-foreground">Inserir variável:</span>
								{(tipo === "grupos" ? ["{{grupo}}"] : VARIAVEIS).map(
									(variavel) => (
										<Button
											key={variavel}
											size="sm"
											variant="outline"
											className="h-7 px-2 font-mono text-[11px]"
											onClick={() =>
												setBody((atual) =>
													atual ? `${atual} ${variavel}` : variavel,
												)
											}
										>
											{variavel}
										</Button>
									),
								)}
							</div>
						</div>
						<PreviaMensagemCampanha
							channel={channel}
							body={body}
							subject={subject}
							senderName={
								channel === "whatsapp"
									? deviceSelecionado?.name
									: (remetenteEmail?.fromName ?? undefined)
							}
							fromAddress={remetenteEmail?.fromAddress}
							paraGrupos={tipo === "grupos"}
							messageType={messageType}
							mediaUrl={mediaUrl}
						/>
					</div>
				) : null}

				{passo === 3 ? (
					<div className="grid items-start gap-4 lg:grid-cols-2">
						<div className="flex min-w-0 flex-col gap-3">
							<div className="grid grid-cols-2 gap-3">
								<Campo
									label="Intervalo mínimo (s)"
									htmlFor="campanha-intervalo-min"
								>
									<Input
										id="campanha-intervalo-min"
										type="number"
										min={channel === "whatsapp" ? 10 : 1}
										value={intervalMin}
										onChange={(e) => setIntervalMin(Number(e.target.value))}
									/>
								</Campo>
								<Campo
									label="Intervalo máximo (s)"
									htmlFor="campanha-intervalo-max"
								>
									<Input
										id="campanha-intervalo-max"
										type="number"
										max={3600}
										value={intervalMax}
										onChange={(e) => setIntervalMax(Number(e.target.value))}
									/>
								</Campo>
								<Campo
									label={
										tipo === "grupos"
											? "Teto de grupos no 1º dia"
											: "Teto no 1º dia"
									}
									htmlFor="campanha-teto"
								>
									<Input
										id="campanha-teto"
										type="number"
										min={1}
										value={dailyLimit}
										onChange={(e) => setDailyLimit(Number(e.target.value))}
									/>
								</Campo>
								<Campo
									label="Crescimento do teto/dia"
									htmlFor="campanha-crescimento"
								>
									<Input
										id="campanha-crescimento"
										type="number"
										min={0}
										value={dailyGrowth}
										onChange={(e) => setDailyGrowth(Number(e.target.value))}
									/>
								</Campo>
							</div>
							<p className="text-muted-foreground text-xs">
								O intervalo entre mensagens é sorteado entre {intervalMin}s e{" "}
								{intervalMax}s (aleatório, para não parecer robô). O teto soma
								todas as campanhas do canal no dia e cresce {dailyGrowth} por
								dia: {dailyLimit} no 1º dia, {dailyLimit + dailyGrowth} no 2º,{" "}
								{dailyLimit + dailyGrowth * 6} no 7º. Ao bater o teto, a
								campanha continua no dia seguinte.
							</p>
							{channel === "email" ? (
								<div className="flex flex-col gap-2 rounded-md border p-3">
									<p className="text-xs">
										{defaults?.hasCampaignEmailProvider
											? "Provedor de campanhas configurado (subdomínio separado)."
											: "Nenhum provedor de campanhas configurado — configure na seção “Provedor de e-mail de campanhas” abaixo antes de enviar."}
									</p>
									<CaixaSelecao
										checked={allowTransactional}
										onChange={(checked) => {
											setAllowTransactional(checked);
											if (!checked) setConfirmTransactional(false);
										}}
									>
										Usar o SMTP transacional (recuperação de Pix) se não houver
										provedor de campanhas
									</CaixaSelecao>
									{allowTransactional ? (
										<CaixaSelecao
											className="rounded-md border border-destructive/40 bg-destructive/10 p-2"
											checked={confirmTransactional}
											onChange={setConfirmTransactional}
										>
											Entendo que misturar campanha com o e-mail transacional
											pode queimar a reputação do domínio e bloquear também os
											e-mails de recuperação.
										</CaixaSelecao>
									) : null}
								</div>
							) : null}
						</div>
						<div className="flex min-w-0 flex-col gap-3">
							<Campo
								label="Agendar para (opcional)"
								htmlFor="campanha-agendamento"
								hint="Deixe vazio para iniciar agora na revisão. Com data preenchida, use “Agendar” na revisão."
							>
								<CampoDataHoraBr
									id="campanha-agendamento"
									value={scheduledAt}
									onChange={setScheduledAt}
								/>
							</Campo>
							{scheduledDate ? (
								<p className="text-muted-foreground text-xs">
									A campanha será disparada em{" "}
									<strong className="text-foreground">
										{scheduledDate.toLocaleString("pt-BR", {
											dateStyle: "full",
											timeStyle: "short",
										})}
									</strong>
									, respeitando o ritmo e o teto acima.
								</p>
							) : null}
							<div className="rounded-md border p-3 text-xs">
								<strong>Proteções que valem sempre</strong>
								<ul className="mt-1 list-disc pl-4 text-muted-foreground">
									<li>
										Intervalo aleatório entre{" "}
										{tipo === "grupos" ? "grupos" : "mensagens"}.
									</li>
									<li>
										{tipo === "grupos"
											? "Teto de grupos por dia (separado do teto de contatos)."
											: "Teto diário crescente por canal."}
									</li>
									<li>
										Opt-out respeitado (
										{channel === "whatsapp"
											? "quem responde PARAR sai das próximas"
											: "link de descadastro em todo e-mail"}
										).
									</li>
									<li>
										{onlyPrior
											? "Só contatos com relação prévia."
											: "Relação prévia desligada por você, com confirmação de risco."}
									</li>
								</ul>
							</div>
						</div>
					</div>
				) : null}

				{passo === 4 ? (
					<div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
						<div className="flex min-w-0 flex-col gap-3">
							<dl className="grid gap-x-4 gap-y-2 text-xs sm:grid-cols-[10rem_minmax(0,1fr)]">
								<dt className="font-medium">Nome</dt>
								<dd className="break-words">{name.trim() || "—"}</dd>
								<dt className="font-medium">Canal</dt>
								<dd>
									{channel === "whatsapp"
										? `WhatsApp${deviceSelecionado ? ` · ${deviceSelecionado.name} (${deviceSelecionado.provider === "meta_cloud" ? "API oficial Meta" : "QR/não oficial"})` : ""}`
										: `E-mail${remetenteEmail?.fromAddress ? ` · ${remetenteEmail.fromAddress}` : ""}`}
								</dd>
								<dt className="font-medium">Público</dt>
								<dd className="break-words">{resumoPublico}</dd>
								<dt className="font-medium">
									{tipo === "grupos" ? "Grupos" : "Relação prévia"}
								</dt>
								<dd>
									{tipo === "grupos"
										? "Só grupos em que você é administrador ou membro legítimo (risco de banimento assumido)"
										: onlyPrior
											? "Só quem já conversou ou comprou/checkout"
											: "Desligada (risco confirmado por você)"}
								</dd>
								{channel === "email" ? (
									<>
										<dt className="font-medium">Assunto</dt>
										<dd className="break-words">{subject.trim() || "—"}</dd>
										<dt className="font-medium">Provedor</dt>
										<dd>
											{defaults?.hasCampaignEmailProvider
												? "Provedor de campanhas (subdomínio separado)"
												: allowTransactional
													? "SMTP transacional autorizado por você (risco confirmado)"
													: "Nenhum configurado — configure antes de enviar"}
										</dd>
									</>
								) : null}
								<dt className="font-medium">Ritmo</dt>
								<dd>
									Intervalo aleatório de {intervalMin}s a {intervalMax}s · teto
									de {dailyLimit} no 1º dia, +{dailyGrowth}/dia
								</dd>
								<dt className="font-medium">Quando</dt>
								<dd>
									{scheduledDate
										? `Agendada para ${scheduledDate.toLocaleString("pt-BR")}`
										: "Iniciar agora (ou salvar rascunho)"}
								</dd>
							</dl>

							{errosPorPasso.some((erros) => erros.length > 0) ? (
								<div
									role="alert"
									className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs"
								>
									<strong>Ainda falta conferir:</strong>
									<ul className="mt-1 list-disc pl-4">
										{errosPorPasso.flatMap((erros, indice) =>
											erros.map((erro) => (
												<li key={`${indice}-${erro}`}>
													Passo {indice + 1}: {erro}
												</li>
											)),
										)}
									</ul>
								</div>
							) : null}
							{semProvedorEmail ? (
								<p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
									Sem provedor de campanhas e sem autorizar o SMTP transacional,
									o envio de e-mail não sai. Você pode salvar o rascunho e
									configurar o provedor na seção abaixo.
								</p>
							) : null}

							<div className="flex flex-wrap items-center gap-2">
								<Button
									size="sm"
									variant="outline"
									onClick={() => void runPreview()}
								>
									Ver prévia do público
								</Button>
							</div>
							{previaPublico}
						</div>
						<PreviaMensagemCampanha
							channel={channel}
							body={body}
							subject={subject}
							senderName={
								channel === "whatsapp"
									? deviceSelecionado?.name
									: (remetenteEmail?.fromName ?? undefined)
							}
							fromAddress={remetenteEmail?.fromAddress}
							paraGrupos={tipo === "grupos"}
							messageType={messageType}
							mediaUrl={mediaUrl}
						/>
					</div>
				) : null}

				<div className="flex flex-wrap items-center gap-2 border-t pt-3">
					<Button
						size="sm"
						variant="outline"
						disabled={passo === 1}
						onClick={() => irParaPasso(passo - 1)}
					>
						<ArrowLeft className="size-3.5" /> Voltar
					</Button>
					<Button
						size="sm"
						variant="outline"
						disabled={createMut.isPending}
						onClick={() => submit("rascunho")}
					>
						Salvar rascunho
					</Button>
					<span className="ml-auto flex flex-wrap gap-2">
						{passo < 4 ? (
							<Button size="sm" onClick={() => irParaPasso(passo + 1)}>
								Avançar <ArrowRight className="size-3.5" />
							</Button>
						) : (
							<>
								<Button
									size="sm"
									variant="outline"
									disabled={createMut.isPending || !scheduledDate}
									onClick={() => submit("agendar")}
								>
									Agendar
								</Button>
								<Button
									size="sm"
									disabled={createMut.isPending}
									onClick={() => submit("iniciar")}
								>
									<Send className="size-3.5" /> Iniciar agora
								</Button>
							</>
						)}
					</span>
				</div>
				{passo === 4 && scheduledDate ? (
					<p className="text-[11px] text-muted-foreground">
						“Iniciar agora” dispara já e ignora a data agendada; para respeitar
						a data, use “Agendar”.
					</p>
				) : null}
				{passo === 4 && !scheduledDate ? (
					<p className="text-[11px] text-muted-foreground">
						“Agendar” fica disponível quando você informa a data/hora no passo 3
						(Ritmo e agendamento).
					</p>
				) : null}
			</section>

			<section className="flex min-w-0 flex-col gap-3 rounded-lg border p-4">
				<h2 className="font-semibold text-sm">Campanhas</h2>
				{campaigns.length === 0 ? (
					<p className="text-muted-foreground text-xs">
						Nenhuma campanha ainda.
					</p>
				) : (
					campaigns.map((campaignRow) => (
						<div
							key={campaignRow.id}
							className="flex min-w-0 flex-col gap-2 rounded-md border p-3"
						>
							<div className="flex flex-wrap items-center gap-2 text-sm">
								<strong className="break-words">{campaignRow.name}</strong>
								<Badge variant="outline">
									{campaignRow.channel === "whatsapp" ? "WhatsApp" : "E-mail"}
								</Badge>
								{campaignRow.audience?.tipo === "grupos" ? (
									<Badge variant="secondary">Grupos</Badge>
								) : null}
								<Badge>
									{STATUS_LABELS[campaignRow.status] ?? campaignRow.status}
								</Badge>
								<span className="text-muted-foreground text-xs">
									{campaignRow.totalDestinatarios}{" "}
									{campaignRow.audience?.tipo === "grupos"
										? "grupo(s)"
										: "destinatário(s)"}{" "}
									· {campaignRow.progresso}% processado
								</span>
								{campaignRow.scheduledAt ? (
									<span className="text-muted-foreground text-xs">
										agendada para{" "}
										{new Date(campaignRow.scheduledAt).toLocaleString("pt-BR")}
									</span>
								) : null}
							</div>
							<div className="h-2 w-full overflow-hidden rounded bg-muted">
								<div
									className="h-full bg-primary transition-all"
									style={{ width: `${campaignRow.progresso}%` }}
								/>
							</div>
							<p className="text-muted-foreground text-xs">
								{Object.entries(campaignRow.porStatus)
									.map(
										([status, total]) =>
											`${RECIPIENT_STATUS_LABELS[status] ?? status}: ${total}`,
									)
									.join(" · ") || "Público ainda não materializado (rascunho)"}
								{campaignRow.statusDetail
									? ` — ${campaignRow.statusDetail}`
									: ""}
							</p>
							<div className="flex flex-wrap gap-2">
								{(campaignRow.status === "enviando" ||
									campaignRow.status === "agendada") && (
									<Button
										size="sm"
										variant="outline"
										onClick={() =>
											pauseMut.mutate({ tenantId, campaignId: campaignRow.id })
										}
									>
										<Pause className="size-3.5" /> Pausar
									</Button>
								)}
								{campaignRow.status === "pausada" && (
									<Button
										size="sm"
										variant="outline"
										onClick={() =>
											resumeMut.mutate({ tenantId, campaignId: campaignRow.id })
										}
									>
										<Play className="size-3.5" /> Retomar
									</Button>
								)}
								{campaignRow.status !== "concluida" &&
									campaignRow.status !== "cancelada" && (
										<Button
											size="sm"
											variant="outline"
											onClick={() => {
												if (
													window.confirm(
														"Cancelar a campanha? Quem ainda não recebeu não receberá.",
													)
												) {
													cancelMut.mutate({
														tenantId,
														campaignId: campaignRow.id,
													});
												}
											}}
										>
											<XCircle className="size-3.5" /> Cancelar
										</Button>
									)}
								<Button
									size="sm"
									variant="ghost"
									onClick={() =>
										setReportCampaignId(
											reportCampaignId === campaignRow.id
												? null
												: campaignRow.id,
										)
									}
								>
									{reportCampaignId === campaignRow.id
										? "Fechar relatório"
										: campaignRow.audience?.tipo === "grupos"
											? "Relatório por grupo"
											: "Relatório por destinatário"}
								</Button>
							</div>
							{reportCampaignId === campaignRow.id ? (
								<div className="flex min-w-0 flex-col gap-2">
									<div className="max-w-64">
										<Selecao
											ariaLabel="Filtrar relatório por status"
											value={reportStatus || "todos"}
											onChange={(value) =>
												setReportStatus(value === "todos" ? "" : value)
											}
											placeholder="Todos os status"
											options={[
												{ value: "todos", label: "Todos os status" },
												...Object.entries(RECIPIENT_STATUS_LABELS).map(
													([value, label]) => ({ value, label }),
												),
											]}
										/>
									</div>
									<div className="max-h-80 overflow-auto">
										<table className="w-full min-w-[36rem] text-left text-xs">
											<thead>
												<tr className="border-b">
													<th className="py-1 pr-2">Destinatário</th>
													<th className="py-1 pr-2">Destino</th>
													<th className="py-1 pr-2">Status</th>
													<th className="py-1 pr-2">Enviado em</th>
													<th className="py-1">Detalhe</th>
												</tr>
											</thead>
											<tbody>
												{recipients.map((recipient) => (
													<tr
														key={recipient.id}
														className="border-b last:border-0"
													>
														<td className="py-1 pr-2">
															{recipient.name ?? "—"}
														</td>
														<td className="py-1 pr-2">
															{recipient.destination}
														</td>
														<td className="py-1 pr-2">
															{RECIPIENT_STATUS_LABELS[recipient.status] ??
																recipient.status}
														</td>
														<td className="py-1 pr-2">
															{recipient.sentAt
																? new Date(recipient.sentAt).toLocaleString(
																		"pt-BR",
																	)
																: "—"}
														</td>
														<td className="py-1">{recipient.error ?? "—"}</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
									<p className="text-[11px] text-muted-foreground">
										“Entregue” só aparece quando o provedor confirma a entrega;
										no WhatsApp por QR o retorno é “enviado”.
									</p>
								</div>
							) : null}
						</div>
					))
				)}
			</section>

			<section className="flex min-w-0 flex-col gap-3 rounded-lg border p-4">
				<h2 className="flex items-center gap-2 font-semibold text-sm">
					<Mail className="size-4" /> Provedor de e-mail de campanhas
					(subdomínio separado)
				</h2>
				<p className="text-muted-foreground text-xs">
					Use um subdomínio só para campanhas (ex.: envios.seudominio.com) com
					SPF/DKIM/DMARC no provedor transacional (SES, Resend, Mailgun…), para
					não misturar com o SMTP de recuperação de Pix.
					{emailProvider?.configured
						? ` Configurado: ${emailProvider.fromAddress ?? ""} via ${emailProvider.host ?? ""}.`
						: " Ainda não configurado."}
				</p>
				<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
					<Campo label="Provedor (nome)" htmlFor="provedor-nome">
						<Input
							id="provedor-nome"
							value={providerForm.providerName}
							onChange={(e) =>
								setProviderForm({
									...providerForm,
									providerName: e.target.value,
								})
							}
							placeholder="Amazon SES"
						/>
					</Campo>
					<Campo label="Host SMTP" htmlFor="provedor-host">
						<Input
							id="provedor-host"
							value={providerForm.host}
							onChange={(e) =>
								setProviderForm({ ...providerForm, host: e.target.value })
							}
						/>
					</Campo>
					<Campo label="Porta" htmlFor="provedor-porta">
						<Input
							id="provedor-porta"
							type="number"
							value={providerForm.port}
							onChange={(e) =>
								setProviderForm({
									...providerForm,
									port: Number(e.target.value),
								})
							}
						/>
					</Campo>
					<Campo label="Usuário SMTP" htmlFor="provedor-usuario">
						<Input
							id="provedor-usuario"
							value={providerForm.user}
							onChange={(e) =>
								setProviderForm({ ...providerForm, user: e.target.value })
							}
						/>
					</Campo>
					<Campo
						label={`Senha SMTP${emailProvider?.configured ? " (vazia mantém a atual)" : ""}`}
						htmlFor="provedor-senha"
					>
						<Input
							id="provedor-senha"
							type="password"
							value={providerForm.password}
							onChange={(e) =>
								setProviderForm({ ...providerForm, password: e.target.value })
							}
						/>
					</Campo>
					<div className="flex items-end pb-2">
						<CaixaSelecao
							className="items-center"
							checked={providerForm.secure}
							onChange={(checked) =>
								setProviderForm({ ...providerForm, secure: checked })
							}
						>
							Conexão segura (SSL/TLS direto, porta 465)
						</CaixaSelecao>
					</div>
					<Campo
						label="E-mail remetente (subdomínio de campanhas)"
						htmlFor="provedor-remetente"
					>
						<Input
							id="provedor-remetente"
							value={providerForm.fromAddress}
							onChange={(e) =>
								setProviderForm({
									...providerForm,
									fromAddress: e.target.value,
								})
							}
							placeholder="noticias@envios.seudominio.com"
						/>
					</Campo>
					<Campo label="Nome do remetente" htmlFor="provedor-nome-remetente">
						<Input
							id="provedor-nome-remetente"
							value={providerForm.fromName}
							onChange={(e) =>
								setProviderForm({ ...providerForm, fromName: e.target.value })
							}
						/>
					</Campo>
				</div>
				<div>
					<Button
						size="sm"
						disabled={providerMut.isPending}
						onClick={() =>
							providerMut.mutate({
								tenantId,
								providerName: providerForm.providerName || null,
								host: providerForm.host,
								port: providerForm.port,
								secure: providerForm.secure,
								user: providerForm.user || null,
								password: providerForm.password || undefined,
								fromAddress: providerForm.fromAddress,
								fromName: providerForm.fromName || null,
							})
						}
					>
						Salvar provedor de campanhas
					</Button>
				</div>
			</section>

			<section className="flex min-w-0 flex-col gap-3 rounded-lg border p-4">
				<h2 className="font-semibold text-sm">
					Opt-outs (quem pediu para não receber)
				</h2>
				<p className="text-muted-foreground text-xs">
					Quem responde PARAR no WhatsApp ou clica no descadastro do e-mail
					entra aqui automaticamente e sai de todas as campanhas do canal.
				</p>
				<div className="flex flex-wrap items-end gap-2">
					<Campo label="Canal" htmlFor="optout-canal" className="w-40">
						<Selecao
							id="optout-canal"
							value={optOutForm.channel}
							onChange={(value) =>
								setOptOutForm({
									...optOutForm,
									channel: value as Channel,
								})
							}
							options={[
								{ value: "whatsapp", label: "WhatsApp" },
								{ value: "email", label: "E-mail" },
							]}
						/>
					</Campo>
					<Campo
						label={optOutForm.channel === "whatsapp" ? "Telefone" : "E-mail"}
						htmlFor="optout-destino"
						className="min-w-52 flex-1 sm:max-w-72"
					>
						<Input
							id="optout-destino"
							value={optOutForm.destination}
							onChange={(e) =>
								setOptOutForm({ ...optOutForm, destination: e.target.value })
							}
						/>
					</Campo>
					<Button
						size="sm"
						variant="outline"
						onClick={() => addOptOutMut.mutate({ tenantId, ...optOutForm })}
					>
						Registrar opt-out manual
					</Button>
				</div>
				{optOuts.length === 0 ? (
					<p className="text-muted-foreground text-xs">
						Nenhum opt-out registrado.
					</p>
				) : (
					<div className="flex flex-col gap-1 text-xs">
						{optOuts.map((optOut) => (
							<div
								key={optOut.id}
								className="flex flex-wrap items-center gap-2 rounded-md border p-2"
							>
								<Badge variant="outline">
									{optOut.channel === "whatsapp" ? "WhatsApp" : "E-mail"}
								</Badge>
								<span className="break-all">{optOut.destination}</span>
								<span className="text-muted-foreground">
									{optOut.source === "palavra_chave"
										? "respondeu PARAR"
										: optOut.source === "link_descadastro"
											? "descadastro pelo link"
											: "manual"}{" "}
									· {new Date(optOut.createdAt).toLocaleString("pt-BR")}
								</span>
								<Button
									size="sm"
									variant="ghost"
									onClick={() =>
										removeOptOutMut.mutate({
											tenantId,
											channel: optOut.channel,
											destination: optOut.destination,
										})
									}
								>
									Remover (só dono)
								</Button>
							</div>
						))}
					</div>
				)}
			</section>
		</div>
	);
}
