import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import {
	AlertTriangle,
	Mail,
	Megaphone,
	Pause,
	Play,
	Send,
	ShieldAlert,
	XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useActiveOrganization } from "@/components/active-organization";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute("/dashboard/$organizationSlug/campaigns")({
	component: CampaignsPage,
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

type Channel = "whatsapp" | "email";
type AudienceTipo = "lista" | "tag" | "segmento";

const selectClass =
	"h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
const labelClass = "flex flex-col gap-1 text-xs font-medium";

function CampaignsPage() {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const tenantId = organization.id;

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

	const [channel, setChannel] = useState<Channel>("whatsapp");
	const [name, setName] = useState("");
	const [deviceId, setDeviceId] = useState("");
	const [subject, setSubject] = useState("");
	const [body, setBody] = useState("");
	const [tipo, setTipo] = useState<AudienceTipo>("tag");
	const [tagIds, setTagIds] = useState<string[]>([]);
	const [contactIds, setContactIds] = useState<string[]>([]);
	const [origens, setOrigens] = useState<string[]>([]);
	const [produto, setProduto] = useState("");
	const [onlyPrior, setOnlyPrior] = useState(true);
	const [confirmNoPrior, setConfirmNoPrior] = useState(false);
	const [intervalMin, setIntervalMin] = useState(30);
	const [intervalMax, setIntervalMax] = useState(90);
	const [dailyLimit, setDailyLimit] = useState(50);
	const [dailyGrowth, setDailyGrowth] = useState(10);
	const [allowTransactional, setAllowTransactional] = useState(false);
	const [confirmTransactional, setConfirmTransactional] = useState(false);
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
			tagIds: tipo === "lista" ? [] : tagIds,
			contactIds: tipo === "lista" ? contactIds : [],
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
		[tipo, tagIds, contactIds, origens, produto],
	);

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
					onlyPriorRelationship: onlyPrior,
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
		createMut.mutate({
			tenantId,
			channel,
			name,
			deviceId: channel === "whatsapp" ? deviceId || null : null,
			subject: channel === "email" ? subject : null,
			body,
			audience,
			onlyPriorRelationship: onlyPrior,
			confirmNoPriorRelationship: confirmNoPrior,
			intervalMinSeconds: intervalMin,
			intervalMaxSeconds: intervalMax,
			dailyLimit,
			dailyLimitGrowth: dailyGrowth,
			allowTransactionalSmtp: channel === "email" ? allowTransactional : false,
			confirmTransactionalSmtp: confirmTransactional,
			scheduledAt:
				acao === "agendar" && scheduledAt ? new Date(scheduledAt) : null,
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

	return (
		<div className="flex flex-col gap-4 p-4">
			<div>
				<h1 className="flex items-center gap-2 font-semibold text-lg">
					<Megaphone className="size-5" /> Campanhas
				</h1>
				<p className="text-muted-foreground text-sm">
					Disparo para lista, tag ou segmento no WhatsApp e no e-mail, com
					intervalo aleatório, teto diário crescente e opt-out respeitado nos
					dois canais.
				</p>
			</div>

			<div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
				<ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
				<div className="flex flex-col gap-1">
					<strong>Risco de banimento e de spam — leia antes de enviar</strong>
					{(channel === "whatsapp"
						? (defaults?.avisosWhatsapp ?? [])
						: (defaults?.avisosEmail ?? [])
					).map((aviso) => (
						<span key={aviso}>{aviso}</span>
					))}
				</div>
			</div>

			<section className="flex flex-col gap-3 rounded-lg border p-4">
				<h2 className="font-semibold text-sm">Nova campanha</h2>
				<div className="grid gap-3 md:grid-cols-3">
					<label className={labelClass} htmlFor="campanha-campo-1">
						Canal
						<select
							id="campanha-campo-1"
							className={selectClass}
							value={channel}
							onChange={(event) => switchChannel(event.target.value as Channel)}
						>
							<option value="whatsapp">WhatsApp</option>
							<option value="email">E-mail</option>
						</select>
					</label>
					<label className={labelClass} htmlFor="campanha-campo-2">
						Nome da campanha
						<Input
							id="campanha-campo-2"
							value={name}
							onChange={(e) => setName(e.target.value)}
						/>
					</label>
					{channel === "whatsapp" ? (
						<label className={labelClass} htmlFor="campanha-campo-3">
							Dispositivo que envia
							<select
								id="campanha-campo-3"
								className={selectClass}
								value={deviceId}
								onChange={(e) => setDeviceId(e.target.value)}
							>
								<option value="">Selecione…</option>
								{(options?.devices ?? []).map((deviceRow) => (
									<option key={deviceRow.id} value={deviceRow.id}>
										{deviceRow.name} (
										{deviceRow.provider === "meta_cloud"
											? "API oficial Meta"
											: "QR/não oficial"}
										{deviceRow.status === "connected"
											? ", conectado"
											: ", desconectado"}
										)
									</option>
								))}
							</select>
						</label>
					) : (
						<label className={labelClass} htmlFor="campanha-campo-4">
							Assunto do e-mail
							<Input
								id="campanha-campo-4"
								value={subject}
								onChange={(e) => setSubject(e.target.value)}
							/>
						</label>
					)}
				</div>

				<label className={labelClass} htmlFor="campanha-campo-5">
					Mensagem (use {"{{primeiro_nome}}"}, {"{{nome}}"}, {"{{telefone}}"},{" "}
					{"{{email}}"})
					<Textarea
						id="campanha-campo-5"
						value={body}
						onChange={(e) => setBody(e.target.value)}
						rows={4}
						placeholder={
							channel === "whatsapp"
								? "Olá {{primeiro_nome}}! … (a instrução “Responda PARAR” é acrescentada automaticamente)"
								: "Olá {{primeiro_nome}}! … (o link de descadastro é acrescentado automaticamente)"
						}
					/>
				</label>

				<div className="grid gap-3 md:grid-cols-2">
					<div className="flex flex-col gap-2">
						<label className={labelClass} htmlFor="campanha-campo-6">
							Público
							<select
								id="campanha-campo-6"
								className={selectClass}
								value={tipo}
								onChange={(e) => setTipo(e.target.value as AudienceTipo)}
							>
								<option value="tag">Por tag</option>
								<option value="lista">Lista (contatos escolhidos)</option>
								<option value="segmento">
									Segmento (tags + origem + produto comprado)
								</option>
							</select>
						</label>
						{tipo !== "lista" ? (
							<div className="flex flex-col gap-1 text-xs">
								<span className="font-medium">Tags</span>
								{(options?.tags ?? []).length === 0 ? (
									<span className="text-muted-foreground">
										Nenhuma tag ainda — crie em Contatos ou nos fluxos.
									</span>
								) : (
									<div className="flex flex-wrap gap-2">
										{(options?.tags ?? []).map((tagRow) => (
											<label
												key={tagRow.id}
												className="flex items-center gap-1"
											>
												<input
													type="checkbox"
													checked={tagIds.includes(tagRow.id)}
													onChange={() =>
														toggleInList(tagIds, setTagIds, tagRow.id)
													}
												/>
												{tagRow.name}
											</label>
										))}
									</div>
								)}
							</div>
						) : (
							<div className="flex max-h-40 flex-col gap-1 overflow-auto text-xs">
								<span className="font-medium">
									Contatos ({contactIds.length} selecionados)
								</span>
								{(options?.contacts ?? []).map((contactRow) => (
									<label
										key={contactRow.id}
										className="flex items-center gap-1"
									>
										<input
											type="checkbox"
											checked={contactIds.includes(contactRow.id)}
											onChange={() =>
												toggleInList(contactIds, setContactIds, contactRow.id)
											}
										/>
										{contactRow.name ?? contactRow.pushName ?? "Sem nome"} —{" "}
										{channel === "whatsapp"
											? (contactRow.phoneNumber ?? "sem telefone")
											: (contactRow.email ?? "sem e-mail")}
									</label>
								))}
							</div>
						)}
						{tipo === "segmento" ? (
							<>
								<div className="flex flex-col gap-1 text-xs">
									<span className="font-medium">Origem do contato</span>
									<div className="flex flex-wrap gap-2">
										{ORIGENS.map((origem) => (
											<label
												key={origem.value}
												className="flex items-center gap-1"
											>
												<input
													type="checkbox"
													checked={origens.includes(origem.value)}
													onChange={() =>
														toggleInList(origens, setOrigens, origem.value)
													}
												/>
												{origem.label}
											</label>
										))}
									</div>
								</div>
								<label className={labelClass} htmlFor="campanha-campo-7">
									Produto comprado (via getfy, pedido pago)
									<Input
										id="campanha-campo-7"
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
								</label>
							</>
						) : null}
					</div>

					<div className="flex flex-col gap-2">
						<label className="flex items-start gap-2 text-xs">
							<input
								type="checkbox"
								checked={onlyPrior}
								onChange={(e) => setOnlyPrior(e.target.checked)}
							/>
							<span>
								<strong>Só contatos com relação prévia (recomendado)</strong> —
								já conversaram ou compraram/checkout. Importados e sincronizados
								da agenda ficam de fora.
							</span>
						</label>
						{!onlyPrior ? (
							<label className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs">
								<input
									type="checkbox"
									checked={confirmNoPrior}
									onChange={(e) => setConfirmNoPrior(e.target.checked)}
								/>
								<span>
									<AlertTriangle className="mr-1 inline size-3.5" />
									Entendo que enviar para quem nunca teve relação comigo aumenta
									muito denúncias, bloqueios e risco de banimento/spam.
								</span>
							</label>
						) : null}
						<div className="grid grid-cols-2 gap-2">
							<label className={labelClass} htmlFor="campanha-campo-8">
								Intervalo mínimo (s)
								<Input
									id="campanha-campo-8"
									type="number"
									value={intervalMin}
									onChange={(e) => setIntervalMin(Number(e.target.value))}
								/>
							</label>
							<label className={labelClass} htmlFor="campanha-campo-9">
								Intervalo máximo (s)
								<Input
									id="campanha-campo-9"
									type="number"
									value={intervalMax}
									onChange={(e) => setIntervalMax(Number(e.target.value))}
								/>
							</label>
							<label className={labelClass} htmlFor="campanha-campo-10">
								Teto no 1º dia
								<Input
									id="campanha-campo-10"
									type="number"
									value={dailyLimit}
									onChange={(e) => setDailyLimit(Number(e.target.value))}
								/>
							</label>
							<label className={labelClass} htmlFor="campanha-campo-11">
								Crescimento do teto/dia
								<Input
									id="campanha-campo-11"
									type="number"
									value={dailyGrowth}
									onChange={(e) => setDailyGrowth(Number(e.target.value))}
								/>
							</label>
						</div>
						<p className="text-[11px] text-muted-foreground">
							O intervalo entre mensagens é sorteado entre o mínimo e o máximo;
							o teto soma todas as campanhas do canal no dia e cresce{" "}
							{dailyGrowth} por dia.
						</p>
						{channel === "email" ? (
							<>
								<p className="text-xs">
									{defaults?.hasCampaignEmailProvider
										? "Provedor de campanhas configurado (subdomínio separado)."
										: "Nenhum provedor de campanhas configurado — configure abaixo antes de enviar."}
								</p>
								<label className="flex items-start gap-2 text-xs">
									<input
										type="checkbox"
										checked={allowTransactional}
										onChange={(e) => setAllowTransactional(e.target.checked)}
									/>
									<span>
										Usar o SMTP transacional (recuperação de Pix) se não houver
										provedor de campanhas
									</span>
								</label>
								{allowTransactional ? (
									<label className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs">
										<input
											type="checkbox"
											checked={confirmTransactional}
											onChange={(e) =>
												setConfirmTransactional(e.target.checked)
											}
										/>
										<span>
											Entendo que misturar campanha com o e-mail transacional
											pode queimar a reputação do domínio e bloquear também os
											e-mails de recuperação.
										</span>
									</label>
								) : null}
							</>
						) : null}
						<label className={labelClass} htmlFor="campanha-campo-12">
							Agendar para (opcional)
							<Input
								id="campanha-campo-12"
								type="datetime-local"
								value={scheduledAt}
								onChange={(e) => setScheduledAt(e.target.value)}
							/>
						</label>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Button size="sm" variant="outline" onClick={() => void runPreview()}>
						Ver prévia do público
					</Button>
					<Button
						size="sm"
						variant="outline"
						disabled={createMut.isPending}
						onClick={() => submit("rascunho")}
					>
						Salvar rascunho
					</Button>
					<Button
						size="sm"
						variant="outline"
						disabled={createMut.isPending || !scheduledAt}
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
				</div>
				{preview ? (
					<div className="rounded-md border p-3 text-xs">
						<strong>Prévia:</strong> {preview.enviaveis} enviáveis de{" "}
						{preview.total} no público ({preview.optOut} em opt-out,{" "}
						{preview.semDestino} sem{" "}
						{channel === "whatsapp" ? "telefone" : "e-mail"} válido).
						{preview.avisos.map((aviso) => (
							<p key={aviso} className="mt-1 text-muted-foreground">
								{aviso}
							</p>
						))}
					</div>
				) : null}
			</section>

			<section className="flex flex-col gap-3 rounded-lg border p-4">
				<h2 className="font-semibold text-sm">Campanhas</h2>
				{campaigns.length === 0 ? (
					<p className="text-muted-foreground text-xs">
						Nenhuma campanha ainda.
					</p>
				) : (
					campaigns.map((campaignRow) => (
						<div
							key={campaignRow.id}
							className="flex flex-col gap-2 rounded-md border p-3"
						>
							<div className="flex flex-wrap items-center gap-2 text-sm">
								<strong>{campaignRow.name}</strong>
								<Badge variant="outline">
									{campaignRow.channel === "whatsapp" ? "WhatsApp" : "E-mail"}
								</Badge>
								<Badge>
									{STATUS_LABELS[campaignRow.status] ?? campaignRow.status}
								</Badge>
								<span className="text-muted-foreground text-xs">
									{campaignRow.totalDestinatarios} destinatário(s) ·{" "}
									{campaignRow.progresso}% processado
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
										: "Relatório por destinatário"}
								</Button>
							</div>
							{reportCampaignId === campaignRow.id ? (
								<div className="flex flex-col gap-2">
									<select
										className={selectClass}
										value={reportStatus}
										onChange={(e) => setReportStatus(e.target.value)}
									>
										<option value="">Todos os status</option>
										{Object.entries(RECIPIENT_STATUS_LABELS).map(
											([value, label]) => (
												<option key={value} value={value}>
													{label}
												</option>
											),
										)}
									</select>
									<div className="max-h-80 overflow-auto">
										<table className="w-full text-left text-xs">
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

			<section className="flex flex-col gap-3 rounded-lg border p-4">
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
				<div className="grid gap-3 md:grid-cols-3">
					<label className={labelClass} htmlFor="campanha-campo-13">
						Provedor (nome)
						<Input
							id="campanha-campo-13"
							value={providerForm.providerName}
							onChange={(e) =>
								setProviderForm({
									...providerForm,
									providerName: e.target.value,
								})
							}
							placeholder="Amazon SES"
						/>
					</label>
					<label className={labelClass} htmlFor="campanha-campo-14">
						Host SMTP
						<Input
							id="campanha-campo-14"
							value={providerForm.host}
							onChange={(e) =>
								setProviderForm({ ...providerForm, host: e.target.value })
							}
						/>
					</label>
					<label className={labelClass} htmlFor="campanha-campo-15">
						Porta
						<Input
							id="campanha-campo-15"
							type="number"
							value={providerForm.port}
							onChange={(e) =>
								setProviderForm({
									...providerForm,
									port: Number(e.target.value),
								})
							}
						/>
					</label>
					<label className={labelClass} htmlFor="campanha-campo-16">
						Usuário SMTP
						<Input
							id="campanha-campo-16"
							value={providerForm.user}
							onChange={(e) =>
								setProviderForm({ ...providerForm, user: e.target.value })
							}
						/>
					</label>
					<label className={labelClass} htmlFor="campanha-campo-17">
						Senha SMTP{" "}
						{emailProvider?.configured ? "(vazia mantém a atual)" : ""}
						<Input
							id="campanha-campo-17"
							type="password"
							value={providerForm.password}
							onChange={(e) =>
								setProviderForm({ ...providerForm, password: e.target.value })
							}
						/>
					</label>
					<label className="flex items-center gap-2 text-xs">
						<input
							type="checkbox"
							checked={providerForm.secure}
							onChange={(e) =>
								setProviderForm({ ...providerForm, secure: e.target.checked })
							}
						/>
						Conexão segura (SSL/TLS direto, porta 465)
					</label>
					<label className={labelClass} htmlFor="campanha-campo-18">
						E-mail remetente (subdomínio de campanhas)
						<Input
							id="campanha-campo-18"
							value={providerForm.fromAddress}
							onChange={(e) =>
								setProviderForm({
									...providerForm,
									fromAddress: e.target.value,
								})
							}
							placeholder="noticias@envios.seudominio.com"
						/>
					</label>
					<label className={labelClass} htmlFor="campanha-campo-19">
						Nome do remetente
						<Input
							id="campanha-campo-19"
							value={providerForm.fromName}
							onChange={(e) =>
								setProviderForm({ ...providerForm, fromName: e.target.value })
							}
						/>
					</label>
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

			<section className="flex flex-col gap-3 rounded-lg border p-4">
				<h2 className="font-semibold text-sm">
					Opt-outs (quem pediu para não receber)
				</h2>
				<p className="text-muted-foreground text-xs">
					Quem responde PARAR no WhatsApp ou clica no descadastro do e-mail
					entra aqui automaticamente e sai de todas as campanhas do canal.
				</p>
				<div className="flex flex-wrap items-end gap-2">
					<label className={labelClass} htmlFor="campanha-campo-20">
						Canal
						<select
							id="campanha-campo-20"
							className={selectClass}
							value={optOutForm.channel}
							onChange={(e) =>
								setOptOutForm({
									...optOutForm,
									channel: e.target.value as Channel,
								})
							}
						>
							<option value="whatsapp">WhatsApp</option>
							<option value="email">E-mail</option>
						</select>
					</label>
					<label className={labelClass} htmlFor="campanha-campo-21">
						{optOutForm.channel === "whatsapp" ? "Telefone" : "E-mail"}
						<Input
							id="campanha-campo-21"
							value={optOutForm.destination}
							onChange={(e) =>
								setOptOutForm({ ...optOutForm, destination: e.target.value })
							}
						/>
					</label>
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
								<span>{optOut.destination}</span>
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
