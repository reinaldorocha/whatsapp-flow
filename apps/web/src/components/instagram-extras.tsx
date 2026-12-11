import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Switch } from "@whatsapp-flow/ui/components/switch";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import {
	CheckCircle2,
	Copy,
	Download,
	Plus,
	Stethoscope,
	Trash2,
	Upload,
	XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTRPC } from "@/utils/trpc";

/**
 * Telas da frente Instagram: fluxo padrão + opt-in/opt-out configuráveis,
 * menu persistente + ice breakers, diagnóstico, modelos prontos,
 * publicação de conteúdo, exportar/importar fluxo e páginas públicas.
 * Tudo em pt-BR; alterações são do dono da organização (o servidor
 * também exige).
 */

const selectClass =
	"h-8 rounded-md border border-input bg-background px-2 text-xs";

function Field({
	label,
	children,
	hint,
}: {
	label: string;
	children: React.ReactNode;
	hint?: string;
}) {
	return (
		<div className="flex flex-col gap-1">
			<span className="font-medium text-[11px]">{label}</span>
			{children}
			{hint ? (
				<span className="text-[10px] text-muted-foreground">{hint}</span>
			) : null}
		</div>
	);
}

type MenuItem = {
	title: string;
	type: "postback" | "web_url";
	payload?: string;
	url?: string;
};
type IceBreaker = { question: string; payload: string };

export function InstagramAccountExtras({
	tenantId,
	accountId,
	organizationSlug,
}: {
	tenantId: string;
	accountId: string;
	organizationSlug: string;
}) {
	const trpc = useTRPC();
	const { data: settings, refetch: refetchSettings } = useQuery(
		trpc.instagramExtras.getSettings.queryOptions({ tenantId, accountId }),
	);
	const { data: automations = [] } = useQuery(
		trpc.instagram.listAutomations.queryOptions({ tenantId, accountId }),
	);
	const { data: templates = [] } = useQuery(
		trpc.instagramExtras.listTemplates.queryOptions({ tenantId }),
	);
	const { data: publications = [], refetch: refetchPublications } = useQuery(
		trpc.instagramExtras.listPublications.queryOptions({
			tenantId,
			accountId,
			limit: 20,
		}),
	);

	const [defaultFlowId, setDefaultFlowId] = useState<string>("");
	const [defaultEnabled, setDefaultEnabled] = useState(false);
	const [optInFlowId, setOptInFlowId] = useState<string>("");
	const [optOutFlowId, setOptOutFlowId] = useState<string>("");
	const [optOutWords, setOptOutWords] = useState("");
	const [optInWords, setOptInWords] = useState("");
	const [useDefaultWords, setUseDefaultWords] = useState(true);
	const [optOutReply, setOptOutReply] = useState("");
	const [optInReply, setOptInReply] = useState("");
	const [menu, setMenu] = useState<MenuItem[]>([]);
	const [iceBreakers, setIceBreakers] = useState<IceBreaker[]>([]);

	useEffect(() => {
		if (!settings) return;
		setDefaultFlowId(settings.defaultFlowId ?? "");
		setDefaultEnabled(settings.defaultFlowEnabled);
		setOptInFlowId(settings.optInFlowId ?? "");
		setOptOutFlowId(settings.optOutFlowId ?? "");
		setOptOutWords(settings.optOutWords.join(", "));
		setOptInWords(settings.optInWords.join(", "));
		setUseDefaultWords(settings.useDefaultOptWords);
		setOptOutReply(settings.optOutReply ?? "");
		setOptInReply(settings.optInReply ?? "");
		setMenu(settings.persistentMenu as MenuItem[]);
		setIceBreakers(settings.iceBreakers as IceBreaker[]);
	}, [settings]);

	const saveMut = useMutation(
		trpc.instagramExtras.updateSettings.mutationOptions({
			onSuccess: () => {
				toast.success("Configurações do Instagram salvas");
				void refetchSettings();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const publishMut = useMutation(
		trpc.instagramExtras.publishMenu.mutationOptions({
			onSuccess: (_data, variables) => {
				toast.success(
					variables.kind === "menu"
						? "Menu persistente publicado na Meta"
						: "Ice breakers publicados na Meta",
				);
				void refetchSettings();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const removeMut = useMutation(
		trpc.instagramExtras.removeMenu.mutationOptions({
			onSuccess: () => {
				toast.success("Removido da Meta");
				void refetchSettings();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const diagnosticsQuery = useQuery({
		...trpc.instagramExtras.diagnostics.queryOptions({ tenantId, accountId }),
		enabled: false,
	});
	const templateMut = useMutation(
		trpc.instagramExtras.createFromTemplate.mutationOptions({
			onSuccess: (created) => {
				toast.success(
					`Fluxo "${created?.name}" criado em rascunho nesta conta`,
				);
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const [pubKind, setPubKind] = useState<
		"feed" | "reel" | "story-imagem" | "story-video" | "carrossel"
	>("feed");
	const [pubUrls, setPubUrls] = useState("");
	const [pubCaption, setPubCaption] = useState("");
	const [pubWhen, setPubWhen] = useState("");
	const publicationMut = useMutation(
		trpc.instagramExtras.createPublication.mutationOptions({
			onSuccess: () => {
				toast.success(
					pubWhen
						? "Publicação agendada"
						: "Publicação enfileirada (publica já)",
				);
				setPubUrls("");
				setPubCaption("");
				setPubWhen("");
				void refetchPublications();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const cancelPubMut = useMutation(
		trpc.instagramExtras.cancelPublication.mutationOptions({
			onSuccess: () => {
				toast.success("Publicação cancelada");
				void refetchPublications();
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const publishNowMut = useMutation(
		trpc.instagramExtras.publishNow.mutationOptions({
			onSuccess: (row) => {
				if (row?.status === "publicada") {
					toast.success("Publicado no Instagram");
				} else {
					toast.error(row?.error ?? "Não foi possível publicar");
				}
				void refetchPublications();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const flowOptions = (
		<>
			<option value="">Nenhum</option>
			{automations.map((automation) => (
				<option key={automation.id} value={automation.id}>
					{automation.name}
					{automation.status === "active" ? " (ativo)" : " (rascunho)"}
				</option>
			))}
		</>
	);

	const saveAll = () =>
		saveMut.mutate({
			tenantId,
			accountId,
			defaultFlowId: defaultFlowId || null,
			defaultFlowEnabled: defaultEnabled,
			optInFlowId: optInFlowId || null,
			optOutFlowId: optOutFlowId || null,
			optOutWords: optOutWords
				.split(/[,\n]/)
				.map((word) => word.trim())
				.filter(Boolean),
			optInWords: optInWords
				.split(/[,\n]/)
				.map((word) => word.trim())
				.filter(Boolean),
			useDefaultOptWords: useDefaultWords,
			optOutReply: optOutReply.trim() || null,
			optInReply: optInReply.trim() || null,
			persistentMenu: menu,
			iceBreakers,
		});

	return (
		<div className="flex flex-col gap-4 border-t pt-3">
			{/* Fluxo padrão + opt-in/opt-out */}
			<div className="flex flex-col gap-3">
				<h3 className="font-medium text-xs">
					Fluxo padrão (boas-vindas) e opt-in/opt-out
				</h3>
				<div className="grid gap-3 md:grid-cols-2">
					<Field
						label="Fluxo padrão para DM sem palavra-chave"
						hint="Precisa estar ativo e publicado nesta conta. Use o modelo de boas-vindas abaixo."
					>
						<div className="flex items-center gap-2">
							<select
								className={`${selectClass} flex-1`}
								value={defaultFlowId}
								onChange={(event) => setDefaultFlowId(event.target.value)}
							>
								{flowOptions}
							</select>
							<Switch
								checked={defaultEnabled}
								onCheckedChange={setDefaultEnabled}
								aria-label="Ligar fluxo padrão"
							/>
							<span className="text-[11px]">
								{defaultEnabled ? "ligado" : "desligado"}
							</span>
						</div>
					</Field>
					<Field label="Usar palavras padrão (parar/sair/começar/voltar...)">
						<div className="flex items-center gap-2">
							<Switch
								checked={useDefaultWords}
								onCheckedChange={setUseDefaultWords}
								aria-label="Usar palavras padrão de opt-in/opt-out"
							/>
							<span className="text-[11px]">
								{useDefaultWords ? "sim, além das suas" : "só as minhas"}
							</span>
						</div>
					</Field>
					<Field label="Palavras extras para parar (opt-out), separadas por vírgula">
						<Input
							className="h-8 text-xs"
							placeholder="não quero mais, encerrar"
							value={optOutWords}
							onChange={(event) => setOptOutWords(event.target.value)}
						/>
					</Field>
					<Field label="Palavras extras para voltar (opt-in), separadas por vírgula">
						<Input
							className="h-8 text-xs"
							placeholder="pode mandar, quero receber"
							value={optInWords}
							onChange={(event) => setOptInWords(event.target.value)}
						/>
					</Field>
					<Field label="Confirmação ao parar (opcional)">
						<Input
							className="h-8 text-xs"
							placeholder="Tudo bem, não mando mais nada. Para voltar: começar"
							value={optOutReply}
							onChange={(event) => setOptOutReply(event.target.value)}
						/>
					</Field>
					<Field label="Confirmação ao voltar (opcional)">
						<Input
							className="h-8 text-xs"
							placeholder="Que bom! Você voltou a receber nossas mensagens 🎉"
							value={optInReply}
							onChange={(event) => setOptInReply(event.target.value)}
						/>
					</Field>
					<Field label="Fluxo ao parar (opcional, ex.: etiquetar)">
						<select
							className={selectClass}
							value={optOutFlowId}
							onChange={(event) => setOptOutFlowId(event.target.value)}
						>
							{flowOptions}
						</select>
					</Field>
					<Field label="Fluxo ao voltar (opcional)">
						<select
							className={selectClass}
							value={optInFlowId}
							onChange={(event) => setOptInFlowId(event.target.value)}
						>
							{flowOptions}
						</select>
					</Field>
				</div>
			</div>

			{/* Menu persistente + ice breakers */}
			<div className="flex flex-col gap-3">
				<h3 className="font-medium text-xs">
					Menu persistente e ice breakers do direct
				</h3>
				<p className="text-[11px] text-muted-foreground">
					O toque em item de payload/pergunta chega como DM e pode disparar um
					fluxo de DM com aquela palavra ou cair no fluxo padrão.
					{settings?.menuPublishedAt
						? ` Menu publicado em ${new Date(settings.menuPublishedAt).toLocaleString("pt-BR")}.`
						: " Menu ainda não publicado."}
					{settings?.iceBreakersPublishedAt
						? ` Ice breakers publicados em ${new Date(settings.iceBreakersPublishedAt).toLocaleString("pt-BR")}.`
						: " Ice breakers ainda não publicados."}
				</p>
				<div className="flex flex-col gap-2">
					{menu.map((item, index) => (
						<div key={index} className="flex flex-wrap items-center gap-1">
							<Input
								className="h-8 w-40 text-xs"
								placeholder="Título (máx. 30)"
								value={item.title}
								onChange={(event) =>
									setMenu(
										menu.map((entry, i) =>
											i === index
												? { ...entry, title: event.target.value }
												: entry,
										),
									)
								}
							/>
							<select
								className={selectClass}
								value={item.type}
								onChange={(event) =>
									setMenu(
										menu.map((entry, i) =>
											i === index
												? {
														...entry,
														type: event.target.value as MenuItem["type"],
													}
												: entry,
										),
									)
								}
							>
								<option value="postback">Payload (dispara fluxo)</option>
								<option value="web_url">Link</option>
							</select>
							<Input
								className="h-8 w-56 text-xs"
								placeholder={
									item.type === "web_url"
										? "https://..."
										: "payload, ex.: menu_catalogo"
								}
								value={
									item.type === "web_url"
										? (item.url ?? "")
										: (item.payload ?? "")
								}
								onChange={(event) =>
									setMenu(
										menu.map((entry, i) =>
											i === index
												? item.type === "web_url"
													? { ...entry, url: event.target.value }
													: { ...entry, payload: event.target.value }
												: entry,
										),
									)
								}
							/>
							<Button
								size="sm"
								variant="ghost"
								className="h-8 text-destructive"
								onClick={() => setMenu(menu.filter((_, i) => i !== index))}
							>
								<Trash2 className="size-3.5" />
							</Button>
						</div>
					))}
					<div className="flex flex-wrap gap-1">
						<Button
							size="sm"
							variant="outline"
							className="h-7 gap-1 text-xs"
							disabled={menu.length >= 5}
							onClick={() =>
								setMenu([...menu, { title: "", type: "postback", payload: "" }])
							}
						>
							<Plus className="size-3.5" /> Item do menu
						</Button>
						<Button
							size="sm"
							className="h-7 text-xs"
							disabled={publishMut.isPending}
							onClick={async () => {
								await saveMut.mutateAsync({
									tenantId,
									accountId,
									persistentMenu: menu,
								});
								publishMut.mutate({ tenantId, accountId, kind: "menu" });
							}}
						>
							Salvar e publicar menu
						</Button>
						<Button
							size="sm"
							variant="ghost"
							className="h-7 text-xs"
							disabled={removeMut.isPending}
							onClick={() =>
								removeMut.mutate({ tenantId, accountId, kind: "menu" })
							}
						>
							Remover menu da Meta
						</Button>
					</div>
				</div>
				<div className="flex flex-col gap-2">
					{iceBreakers.map((item, index) => (
						<div key={index} className="flex flex-wrap items-center gap-1">
							<Input
								className="h-8 w-64 text-xs"
								placeholder="Pergunta (máx. 80), ex.: Qual o preço?"
								value={item.question}
								onChange={(event) =>
									setIceBreakers(
										iceBreakers.map((entry, i) =>
											i === index
												? { ...entry, question: event.target.value }
												: entry,
										),
									)
								}
							/>
							<Input
								className="h-8 w-48 text-xs"
								placeholder="payload, ex.: ice_preco"
								value={item.payload}
								onChange={(event) =>
									setIceBreakers(
										iceBreakers.map((entry, i) =>
											i === index
												? { ...entry, payload: event.target.value }
												: entry,
										),
									)
								}
							/>
							<Button
								size="sm"
								variant="ghost"
								className="h-8 text-destructive"
								onClick={() =>
									setIceBreakers(iceBreakers.filter((_, i) => i !== index))
								}
							>
								<Trash2 className="size-3.5" />
							</Button>
						</div>
					))}
					<div className="flex flex-wrap gap-1">
						<Button
							size="sm"
							variant="outline"
							className="h-7 gap-1 text-xs"
							disabled={iceBreakers.length >= 4}
							onClick={() =>
								setIceBreakers([...iceBreakers, { question: "", payload: "" }])
							}
						>
							<Plus className="size-3.5" /> Pergunta inicial
						</Button>
						<Button
							size="sm"
							className="h-7 text-xs"
							disabled={publishMut.isPending}
							onClick={async () => {
								await saveMut.mutateAsync({
									tenantId,
									accountId,
									iceBreakers,
								});
								publishMut.mutate({
									tenantId,
									accountId,
									kind: "ice-breakers",
								});
							}}
						>
							Salvar e publicar ice breakers
						</Button>
						<Button
							size="sm"
							variant="ghost"
							className="h-7 text-xs"
							disabled={removeMut.isPending}
							onClick={() =>
								removeMut.mutate({
									tenantId,
									accountId,
									kind: "ice-breakers",
								})
							}
						>
							Remover ice breakers da Meta
						</Button>
					</div>
				</div>
				<div>
					<Button
						size="sm"
						className="h-8 text-xs"
						disabled={saveMut.isPending}
						onClick={saveAll}
					>
						Salvar configurações da conta
					</Button>
				</div>
			</div>

			{/* Diagnóstico */}
			<div className="flex flex-col gap-2">
				<div className="flex items-center gap-2">
					<h3 className="font-medium text-xs">Diagnóstico da conexão</h3>
					<Button
						size="sm"
						variant="outline"
						className="h-7 gap-1 text-xs"
						disabled={diagnosticsQuery.isFetching}
						onClick={() => void diagnosticsQuery.refetch()}
					>
						<Stethoscope className="size-3.5" />
						{diagnosticsQuery.isFetching
							? "Testando..."
							: "Testar conexão agora"}
					</Button>
					{diagnosticsQuery.data ? (
						<Badge
							variant={
								diagnosticsQuery.data.summary.status === "ok"
									? "secondary"
									: "outline"
							}
							className="h-5 px-1.5 text-[10px]"
						>
							{diagnosticsQuery.data.summary.label}
						</Badge>
					) : null}
				</div>
				{diagnosticsQuery.data?.checks.map((check) => (
					<div key={check.key} className="flex items-start gap-2 text-xs">
						{check.status === "ok" ? (
							<CheckCircle2 className="mt-0.5 size-3.5 text-green-600" />
						) : (
							<XCircle
								className={`mt-0.5 size-3.5 ${check.status === "erro" ? "text-destructive" : "text-amber-500"}`}
							/>
						)}
						<span>
							<strong>{check.label}:</strong> {check.detail}
						</span>
					</div>
				))}
			</div>

			{/* Modelos prontos */}
			<div className="flex flex-col gap-2">
				<h3 className="font-medium text-xs">Modelos prontos de automação</h3>
				<div className="grid gap-2 md:grid-cols-2">
					{templates.map((template) => (
						<div
							key={template.id}
							className="flex flex-col gap-1 rounded-md border p-2 text-xs"
						>
							<span className="flex items-center gap-2 font-medium">
								{template.nome}
								<Badge variant="outline" className="h-4 px-1 text-[9px]">
									{template.categoria}
								</Badge>
							</span>
							<span className="text-muted-foreground">
								{template.descricao}
							</span>
							<span className="text-[10px] text-muted-foreground">
								Gatilho: {template.gatilho}
							</span>
							<Button
								size="sm"
								variant="outline"
								className="mt-1 h-7 self-start text-xs"
								disabled={templateMut.isPending}
								onClick={() =>
									templateMut.mutate({
										tenantId,
										accountId,
										templateId: template.id,
									})
								}
							>
								Criar fluxo deste modelo
							</Button>
						</div>
					))}
				</div>
				<p className="text-[11px] text-muted-foreground">
					O fluxo nasce em rascunho nesta conta: ajuste textos/links no editor e
					ative quando estiver pronto.{" "}
					<Link
						to="/dashboard/$organizationSlug/flows"
						params={{ organizationSlug }}
						className="underline underline-offset-2"
					>
						Abrir fluxos
					</Link>
				</p>
			</div>

			{/* Publicação de conteúdo */}
			<div className="flex flex-col gap-3">
				<h3 className="font-medium text-xs">Publicar conteúdo</h3>
				<div className="grid gap-3 md:grid-cols-2">
					<Field label="Tipo">
						<select
							className={selectClass}
							value={pubKind}
							onChange={(event) =>
								setPubKind(event.target.value as typeof pubKind)
							}
						>
							<option value="feed">Feed (imagem)</option>
							<option value="reel">Reel (vídeo)</option>
							<option value="story-imagem">Story (imagem)</option>
							<option value="story-video">Story (vídeo)</option>
							<option value="carrossel">Carrossel (2 a 10 mídias)</option>
						</select>
					</Field>
					<Field
						label="Agendar para (opcional)"
						hint="Vazio publica já. A mídia precisa estar em URL pública https."
					>
						<Input
							type="datetime-local"
							className="h-8 text-xs"
							value={pubWhen}
							onChange={(event) => setPubWhen(event.target.value)}
						/>
					</Field>
					<Field
						label={
							pubKind === "carrossel"
								? "URLs das mídias (uma por linha; vídeo termina em .mp4)"
								: "URL pública da mídia"
						}
					>
						<Textarea
							className="min-h-16 text-xs"
							placeholder="https://exemplo.com/foto.jpg"
							value={pubUrls}
							onChange={(event) => setPubUrls(event.target.value)}
						/>
					</Field>
					<Field label="Legenda (opcional)">
						<Textarea
							className="min-h-16 text-xs"
							placeholder="Legenda da publicação"
							value={pubCaption}
							onChange={(event) => setPubCaption(event.target.value)}
						/>
					</Field>
				</div>
				<div>
					<Button
						size="sm"
						className="h-8 text-xs"
						disabled={!pubUrls.trim() || publicationMut.isPending}
						onClick={() => {
							const mediaItems = pubUrls
								.split(/\n/)
								.map((url) => url.trim())
								.filter(Boolean)
								.map((url) => ({
									type: /\.mp4($|\?)/i.test(url)
										? ("video" as const)
										: ("image" as const),
									url,
								}));
							publicationMut.mutate({
								tenantId,
								accountId,
								kind: pubKind,
								caption: pubCaption.trim() || undefined,
								mediaItems:
									pubKind === "reel" || pubKind === "story-video"
										? mediaItems.map((item) => ({
												...item,
												type: "video" as const,
											}))
										: pubKind === "feed" || pubKind === "story-imagem"
											? mediaItems.map((item) => ({
													...item,
													type: "image" as const,
												}))
											: mediaItems,
								scheduledAt: pubWhen
									? new Date(pubWhen).toISOString()
									: undefined,
							});
						}}
					>
						{pubWhen ? "Agendar publicação" : "Publicar agora"}
					</Button>
				</div>
				{publications.map((publication) => (
					<div
						key={publication.id}
						className="flex flex-wrap items-center gap-2 text-xs"
					>
						<Badge variant="outline" className="h-4 px-1 text-[9px]">
							{publication.kind}
						</Badge>
						<Badge variant="secondary" className="h-4 px-1 text-[9px]">
							{publication.status}
						</Badge>
						<span className="max-w-64 truncate text-muted-foreground">
							{publication.caption ?? ""}
						</span>
						<span className="text-muted-foreground">
							{publication.scheduledAt
								? new Date(publication.scheduledAt).toLocaleString("pt-BR")
								: ""}
						</span>
						{publication.permalink ? (
							<a
								href={publication.permalink}
								target="_blank"
								rel="noreferrer"
								className="underline underline-offset-2"
							>
								ver no Instagram
							</a>
						) : null}
						{publication.error ? (
							<span className="text-destructive">{publication.error}</span>
						) : null}
						{publication.status === "agendada" ? (
							<Button
								size="sm"
								variant="ghost"
								className="h-6 text-[11px]"
								disabled={cancelPubMut.isPending}
								onClick={() =>
									cancelPubMut.mutate({
										tenantId,
										publicationId: publication.id,
									})
								}
							>
								Cancelar
							</Button>
						) : null}
						{publication.status === "erro" ||
						publication.status === "cancelada" ? (
							<Button
								size="sm"
								variant="ghost"
								className="h-6 text-[11px]"
								disabled={publishNowMut.isPending}
								onClick={() =>
									publishNowMut.mutate({
										tenantId,
										publicationId: publication.id,
									})
								}
							>
								Tentar publicar agora
							</Button>
						) : null}
					</div>
				))}
			</div>
		</div>
	);
}

/** Exportar/importar fluxo + páginas públicas (nível organização). */
export function InstagramOrganizationExtras({
	tenantId,
}: {
	tenantId: string;
}) {
	const trpc = useTRPC();
	const { data: flows = [] } = useQuery(
		trpc.flow.list.queryOptions({ tenantId }),
	);
	const [exportFlowId, setExportFlowId] = useState("");
	const [importJson, setImportJson] = useState("");
	const exportQuery = useQuery({
		...trpc.instagramExtras.exportFlow.queryOptions({
			tenantId,
			flowId: exportFlowId,
		}),
		enabled: false,
	});
	const importMut = useMutation(
		trpc.instagramExtras.importFlow.mutationOptions({
			onSuccess: (created) => {
				toast.success(`Fluxo "${created?.name}" importado em rascunho`);
				for (const aviso of created?.avisos ?? []) toast.warning(aviso);
				setImportJson("");
			},
			onError: (error) => toast.error(error.message),
		}),
	);
	const { data: publicSettings, refetch: refetchPublic } = useQuery(
		trpc.instagramExtras.getPublicPageSettings.queryOptions({ tenantId }),
	);
	const [displayName, setDisplayName] = useState("");
	const [contactEmail, setContactEmail] = useState("");
	const [privacyExtra, setPrivacyExtra] = useState("");
	useEffect(() => {
		if (!publicSettings) return;
		setDisplayName(publicSettings.displayName ?? "");
		setContactEmail(publicSettings.contactEmail ?? "");
		setPrivacyExtra(publicSettings.privacyExtra ?? "");
	}, [publicSettings]);
	const publicMut = useMutation(
		trpc.instagramExtras.updatePublicPageSettings.mutationOptions({
			onSuccess: () => {
				toast.success("Páginas públicas atualizadas");
				void refetchPublic();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const downloadExport = async () => {
		const result = await exportQuery.refetch();
		if (!result.data) {
			toast.error("Não foi possível exportar o fluxo");
			return;
		}
		const blob = new Blob([result.data.json], { type: "application/json" });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = result.data.fileName;
		anchor.click();
		URL.revokeObjectURL(url);
		toast.success("Fluxo exportado em JSON (sem segredos)");
	};

	return (
		<>
			<section className="flex flex-col gap-3 rounded-lg border p-4">
				<h2 className="font-semibold text-sm">Exportar e importar fluxo</h2>
				<div className="flex flex-wrap items-center gap-2">
					<select
						className={`${selectClass} min-w-56`}
						value={exportFlowId}
						onChange={(event) => setExportFlowId(event.target.value)}
					>
						<option value="">Escolha o fluxo para exportar</option>
						{flows.map((flowItem) => (
							<option key={flowItem.id} value={flowItem.id}>
								{flowItem.name}
							</option>
						))}
					</select>
					<Button
						size="sm"
						variant="outline"
						className="h-8 gap-1.5 text-xs"
						disabled={!exportFlowId || exportQuery.isFetching}
						onClick={() => void downloadExport()}
					>
						<Download className="size-3.5" /> Exportar JSON
					</Button>
				</div>
				<Textarea
					className="min-h-24 text-xs"
					placeholder="Cole aqui o JSON exportado ou escolha o arquivo abaixo. O fluxo importado nasce em rascunho, sem dispositivo."
					value={importJson}
					onChange={(event) => setImportJson(event.target.value)}
				/>
				<div className="flex flex-wrap items-center gap-2">
					<Input
						type="file"
						accept="application/json,.json"
						className="h-8 w-64 text-xs"
						onChange={async (event) => {
							const file = event.target.files?.[0];
							if (file) setImportJson(await file.text());
						}}
					/>
					<Button
						size="sm"
						className="h-8 gap-1.5 text-xs"
						disabled={!importJson.trim() || importMut.isPending}
						onClick={() =>
							importMut.mutate({ tenantId, json: importJson.trim() })
						}
					>
						<Upload className="size-3.5" /> Importar fluxo
					</Button>
				</div>
			</section>

			<section className="flex flex-col gap-3 rounded-lg border p-4">
				<h2 className="font-semibold text-sm">
					Páginas públicas para o app da Meta
				</h2>
				<p className="text-muted-foreground text-xs">
					URLs de política de privacidade e exclusão de dados para cadastrar no
					app da Meta. Nome e contato aparecem nas páginas.
				</p>
				{publicSettings ? (
					<div className="flex flex-col gap-2">
						{[
							{
								label: "Política de privacidade",
								value: publicSettings.privacyUrl,
							},
							{
								label: "Exclusão de dados",
								value: publicSettings.dataDeletionUrl,
							},
						].map((item) => (
							<div key={item.label} className="flex items-center gap-2">
								<span className="w-44 text-[11px] text-muted-foreground">
									{item.label}
								</span>
								<Input readOnly value={item.value} className="h-8 text-xs" />
								<Button
									size="sm"
									variant="outline"
									className="h-8 gap-1.5 text-xs"
									onClick={() => {
										void navigator.clipboard?.writeText(item.value);
										toast.success("Copiado");
									}}
								>
									<Copy className="size-3.5" /> Copiar
								</Button>
							</div>
						))}
					</div>
				) : null}
				<div className="grid gap-3 md:grid-cols-2">
					<Field label="Nome exibido (vazio = nome da organização)">
						<Input
							className="h-8 text-xs"
							value={displayName}
							onChange={(event) => setDisplayName(event.target.value)}
						/>
					</Field>
					<Field label="E-mail de contato (privacidade/exclusão)">
						<Input
							className="h-8 text-xs"
							placeholder="privacidade@suaempresa.com.br"
							value={contactEmail}
							onChange={(event) => setContactEmail(event.target.value)}
						/>
					</Field>
				</div>
				<Field label="Texto extra da política de privacidade (opcional)">
					<Textarea
						className="min-h-16 text-xs"
						value={privacyExtra}
						onChange={(event) => setPrivacyExtra(event.target.value)}
					/>
				</Field>
				<div>
					<Button
						size="sm"
						className="h-8 text-xs"
						disabled={publicMut.isPending}
						onClick={() =>
							publicMut.mutate({
								tenantId,
								displayName: displayName.trim() || null,
								contactEmail: contactEmail.trim() || null,
								privacyExtra: privacyExtra.trim() || null,
							})
						}
					>
						Salvar páginas públicas
					</Button>
				</div>
			</section>
		</>
	);
}
