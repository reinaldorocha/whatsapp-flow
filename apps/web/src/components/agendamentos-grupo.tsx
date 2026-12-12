import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import {
	CalendarClock,
	History,
	Pause,
	Pencil,
	Play,
	Plus,
	ShieldAlert,
	XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
	CaixaSelecao,
	Campo,
	CampoDataHoraBr,
	interpretarDataHoraBr,
	Selecao,
} from "@/components/controles-formulario";
import { useTRPC } from "@/utils/trpc";

/**
 * Agendamentos de mensagem para grupos (frente C): avulso ou recorrente
 * (diário/semanal/mensal), para grupos e/ou tags de grupo, só via
 * Baileys/QR, com fuso explícito (padrão America/Fortaleza), prévia das
 * próximas execuções, pausar/retomar/cancelar/editar e histórico por
 * grupo. Fica na tela de Grupos.
 */

const STATUS_LABELS: Record<string, string> = {
	ativa: "Ativo",
	pausada: "Pausado",
	cancelada: "Cancelado",
	concluida: "Concluído",
};
const RUN_STATUS_LABELS: Record<string, string> = {
	executando: "Executando",
	concluida: "Concluída",
	parcial: "Parcial",
	erro: "Erro",
};
const TARGET_STATUS_LABELS: Record<string, string> = {
	enviado: "Enviado",
	erro: "Erro",
	ignorado: "Ignorado",
};
const DIAS_SEMANA = [
	{ value: 0, label: "Dom" },
	{ value: 1, label: "Seg" },
	{ value: 2, label: "Ter" },
	{ value: 3, label: "Qua" },
	{ value: 4, label: "Qui" },
	{ value: 5, label: "Sex" },
	{ value: 6, label: "Sáb" },
];
const FUSOS = [
	"America/Fortaleza",
	"America/Sao_Paulo",
	"America/Recife",
	"America/Bahia",
	"America/Belem",
	"America/Manaus",
	"America/Cuiaba",
	"America/Porto_Velho",
	"America/Rio_Branco",
	"America/Noronha",
	"UTC",
];

/** "dd/mm/aaaa hh:mm" interpretado no fuso escolhido -> instante. */
function interpretarNoFuso(texto: string, timezone: string): Date | null {
	const local = interpretarDataHoraBr(texto);
	if (!local) return null;
	const alvoComoUtc = Date.UTC(
		local.getFullYear(),
		local.getMonth(),
		local.getDate(),
		local.getHours(),
		local.getMinutes(),
	);
	let candidato = alvoComoUtc;
	for (let tentativa = 0; tentativa < 3; tentativa += 1) {
		const partes = new Intl.DateTimeFormat("en-US", {
			timeZone: timezone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
			hourCycle: "h23",
		}).formatToParts(new Date(candidato));
		const valor = (tipo: string) =>
			Number(partes.find((parte) => parte.type === tipo)?.value ?? "0");
		const locaisComoUtc = Date.UTC(
			valor("year"),
			valor("month") - 1,
			valor("day"),
			valor("hour") % 24,
			valor("minute"),
			valor("second"),
		);
		const diferenca = alvoComoUtc - locaisComoUtc;
		if (diferenca === 0) break;
		candidato += diferenca;
	}
	return new Date(candidato);
}

function formatarNoFuso(data: Date, timezone: string): string {
	const partes = new Intl.DateTimeFormat("pt-BR", {
		timeZone: timezone,
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).formatToParts(data);
	const valor = (tipo: string) =>
		partes.find((parte) => parte.type === tipo)?.value ?? "";
	return `${valor("day")}/${valor("month")}/${valor("year")} ${valor("hour")}:${valor("minute")}`;
}

type Frequencia = "avulso" | "diario" | "semanal" | "mensal";
type TipoMensagem =
	| "texto"
	| "imagem"
	| "link"
	| "video"
	| "audio"
	| "documento"
	| "figurinha";

export function AgendamentosGrupo({ tenantId }: { tenantId: string }) {
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const { data: options } = useQuery(
		trpc.groupSchedule.options.queryOptions({ tenantId }),
	);
	const { data: schedules = [], refetch } = useQuery({
		...trpc.groupSchedule.list.queryOptions({ tenantId }),
		refetchInterval: 10000,
	});

	const [mostrarForm, setMostrarForm] = useState(false);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [historyId, setHistoryId] = useState<string | null>(null);
	const [name, setName] = useState("");
	const [deviceId, setDeviceId] = useState("");
	const [messageType, setMessageType] = useState<TipoMensagem>("texto");
	const [body, setBody] = useState("");
	const [mediaUrl, setMediaUrl] = useState("");
	const [todosGrupos, setTodosGrupos] = useState(false);
	const [groupIds, setGroupIds] = useState<string[]>([]);
	const [tagIds, setTagIds] = useState<string[]>([]);
	const [frequency, setFrequency] = useState<Frequencia>("semanal");
	const [timeOfDay, setTimeOfDay] = useState("09:30");
	const [weekDays, setWeekDays] = useState<number[]>([1]);
	const [monthDay, setMonthDay] = useState(1);
	const [timezone, setTimezone] = useState("America/Fortaleza");
	const [scheduledAtTexto, setScheduledAtTexto] = useState("");
	const [endsAtTexto, setEndsAtTexto] = useState("");
	const [intervalMin, setIntervalMin] = useState(10);
	const [intervalMax, setIntervalMax] = useState(30);

	const scheduledAt = scheduledAtTexto
		? interpretarNoFuso(scheduledAtTexto, timezone)
		: null;
	const endsAt = endsAtTexto ? interpretarNoFuso(endsAtTexto, timezone) : null;

	const { data: preview } = useQuery({
		...trpc.groupSchedule.previewNext.queryOptions({
			tenantId,
			frequency,
			timeOfDay: frequency === "avulso" ? null : timeOfDay,
			weekDays: frequency === "semanal" ? weekDays : null,
			monthDay: frequency === "mensal" ? monthDay : null,
			timezone,
			scheduledAt: frequency === "avulso" ? scheduledAt : null,
			endsAt: frequency === "avulso" ? null : endsAt,
		}),
		enabled: mostrarForm,
	});

	const { data: runs = [] } = useQuery({
		...trpc.groupSchedule.runs.queryOptions({
			tenantId,
			scheduleId: historyId ?? "",
			limit: 20,
		}),
		enabled: Boolean(historyId),
		refetchInterval: historyId ? 10000 : false,
	});

	const invalidate = () => {
		void queryClient.invalidateQueries();
		void refetch();
	};
	const onError = (error: { message: string }) => toast.error(error.message);
	const createMut = useMutation(
		trpc.groupSchedule.create.mutationOptions({
			onSuccess: (data) => {
				toast.success(
					`Agendamento criado. Próxima execução: ${new Date(data.nextRunAt).toLocaleString("pt-BR", { timeZone: timezone })} (${timezone})`,
				);
				setMostrarForm(false);
				setEditingId(null);
				invalidate();
			},
			onError,
		}),
	);
	const updateMut = useMutation(
		trpc.groupSchedule.update.mutationOptions({
			onSuccess: (data) => {
				toast.success(
					`Agendamento atualizado. Próxima execução: ${new Date(data.nextRunAt).toLocaleString("pt-BR", { timeZone: timezone })} (${timezone})`,
				);
				setMostrarForm(false);
				setEditingId(null);
				invalidate();
			},
			onError,
		}),
	);
	const pauseMut = useMutation(
		trpc.groupSchedule.pause.mutationOptions({
			onSuccess: () => {
				toast.success("Agendamento pausado");
				invalidate();
			},
			onError,
		}),
	);
	const resumeMut = useMutation(
		trpc.groupSchedule.resume.mutationOptions({
			onSuccess: () => {
				toast.success("Agendamento retomado");
				invalidate();
			},
			onError,
		}),
	);
	const cancelMut = useMutation(
		trpc.groupSchedule.cancel.mutationOptions({
			onSuccess: () => {
				toast.success("Agendamento cancelado");
				invalidate();
			},
			onError,
		}),
	);

	const deviceSelecionado = (options?.devices ?? []).find(
		(row) => row.id === deviceId,
	);
	const gruposDoDevice = useMemo(
		() => (options?.groups ?? []).filter((row) => row.deviceId === deviceId),
		[options?.groups, deviceId],
	);
	const tagsDoDevice = useMemo(() => {
		const map = new Map<string, string>();
		for (const grupo of gruposDoDevice) {
			for (const tagRow of grupo.tags) map.set(tagRow.id, tagRow.name);
		}
		return [...map.entries()]
			.map(([id, nome]) => ({ id, name: nome }))
			.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
	}, [gruposDoDevice]);

	const toggle = <T,>(list: T[], setList: (value: T[]) => void, value: T) =>
		setList(
			list.includes(value)
				? list.filter((item) => item !== value)
				: [...list, value],
		);

	const abrirNovo = () => {
		setEditingId(null);
		setName("");
		setBody("");
		setMediaUrl("");
		setMessageType("texto");
		setTodosGrupos(false);
		setGroupIds([]);
		setTagIds([]);
		setFrequency("semanal");
		setWeekDays([1]);
		setScheduledAtTexto("");
		setEndsAtTexto("");
		const baileys = (options?.devices ?? []).find(
			(row) => row.provider === "baileys",
		);
		setDeviceId(baileys?.id ?? "");
		setMostrarForm(true);
	};

	const abrirEdicao = (schedule: (typeof schedules)[number]) => {
		setEditingId(schedule.id);
		setName(schedule.name);
		setDeviceId(schedule.deviceId);
		setMessageType(schedule.messageType);
		setBody(schedule.body);
		setMediaUrl(schedule.mediaUrl ?? "");
		setTodosGrupos(schedule.audience.tipo === "todos");
		setGroupIds(schedule.audience.groupIds ?? []);
		setTagIds(schedule.audience.tagIds ?? []);
		setFrequency(schedule.frequency);
		setTimeOfDay(schedule.timeOfDay ?? "09:30");
		setWeekDays(schedule.weekDays ?? [1]);
		setMonthDay(schedule.monthDay ?? 1);
		setTimezone(schedule.timezone);
		setScheduledAtTexto(
			schedule.scheduledAt
				? formatarNoFuso(new Date(schedule.scheduledAt), schedule.timezone)
				: "",
		);
		setEndsAtTexto(
			schedule.endsAt
				? formatarNoFuso(new Date(schedule.endsAt), schedule.timezone)
				: "",
		);
		setIntervalMin(schedule.intervalMinSeconds);
		setIntervalMax(schedule.intervalMaxSeconds);
		setMostrarForm(true);
	};

	const salvar = () => {
		const input = {
			tenantId,
			deviceId,
			name,
			messageType,
			body,
			mediaUrl: messageType === "texto" ? null : mediaUrl,
			audience: {
				tipo: todosGrupos
					? ("todos" as const)
					: groupIds.length > 0 && tagIds.length > 0
						? ("misto" as const)
						: tagIds.length > 0
							? ("tags" as const)
							: ("grupos" as const),
				groupIds: todosGrupos ? [] : groupIds,
				tagIds: todosGrupos ? [] : tagIds,
			},
			frequency,
			timeOfDay: frequency === "avulso" ? null : timeOfDay,
			weekDays: frequency === "semanal" ? weekDays : null,
			monthDay: frequency === "mensal" ? monthDay : null,
			timezone,
			scheduledAt: frequency === "avulso" ? scheduledAt : null,
			endsAt: frequency === "avulso" ? null : endsAt,
			intervalMinSeconds: intervalMin,
			intervalMaxSeconds: intervalMax,
		};
		if (editingId) {
			updateMut.mutate({ ...input, scheduleId: editingId });
		} else {
			createMut.mutate(input);
		}
	};

	return (
		<section className="flex min-w-0 flex-col gap-4 rounded-lg border p-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h2 className="flex items-center gap-2 font-semibold text-sm">
						<CalendarClock className="size-4" /> Mensagens programadas para
						grupos
					</h2>
					<p className="text-muted-foreground text-xs">
						Avulso ou recorrente (diário, semanal ou mensal), para grupos e/ou
						tags de grupo, só pela conexão por QR (Baileys). Horários no fuso
						escolhido (padrão America/Fortaleza).
					</p>
				</div>
				<Button size="sm" onClick={abrirNovo}>
					<Plus className="size-3.5" /> Novo agendamento
				</Button>
			</div>

			<div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
				<ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
				<div className="flex min-w-0 flex-col gap-1">
					<strong>Risco de banimento — leia antes de programar</strong>
					{(options?.avisos ?? []).map((aviso) => (
						<span key={aviso}>{aviso}</span>
					))}
				</div>
			</div>

			{mostrarForm ? (
				<div className="flex min-w-0 flex-col gap-4 rounded-md border p-3">
					<h3 className="font-semibold text-xs">
						{editingId ? "Editar agendamento" : "Novo agendamento"}
					</h3>
					<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
						<Campo label="Nome" htmlFor="ag-grupo-nome">
							<Input
								id="ag-grupo-nome"
								value={name}
								maxLength={120}
								placeholder="Ex.: Aviso de segunda"
								onChange={(e) => setName(e.target.value)}
							/>
						</Campo>
						<Campo
							label="Dispositivo que envia"
							htmlFor="ag-grupo-device"
							hint="Grupos só funcionam por QR (Baileys)."
						>
							<Selecao
								id="ag-grupo-device"
								value={deviceId}
								onChange={(value) => {
									setDeviceId(value);
									setGroupIds([]);
									setTagIds([]);
								}}
								placeholder="Selecione o dispositivo…"
								options={(options?.devices ?? []).map((row) => ({
									value: row.id,
									label: `${row.name} (${row.provider === "meta_cloud" ? "API oficial Meta — sem grupos" : "QR/não oficial"}${row.status === "connected" ? ", conectado" : ", desconectado"})`,
								}))}
							/>
						</Campo>
						<Campo label="Tipo de mensagem" htmlFor="ag-grupo-tipo">
							<Selecao
								id="ag-grupo-tipo"
								value={messageType}
								onChange={(value) => setMessageType(value as TipoMensagem)}
								options={[
									{ value: "texto", label: "Texto" },
									{ value: "imagem", label: "Imagem (URL) + legenda" },
									{ value: "link", label: "Texto com link (prévia)" },
								]}
							/>
						</Campo>
					</div>
					{deviceSelecionado && deviceSelecionado.provider !== "baileys" ? (
						<p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs">
							{options?.avisoMeta}
						</p>
					) : null}

					<div className="grid items-start gap-4 lg:grid-cols-2">
						<div className="flex min-w-0 flex-col gap-3">
							<Campo
								label={
									messageType === "imagem" ? "Legenda da imagem" : "Mensagem"
								}
								htmlFor="ag-grupo-mensagem"
								hint="Use {{grupo}} para o nome do grupo. A mensagem vai igual para todos os grupos do alvo."
							>
								<Textarea
									id="ag-grupo-mensagem"
									value={body}
									maxLength={4000}
									rows={5}
									placeholder="Olá, {{grupo}}! …"
									onChange={(e) => setBody(e.target.value)}
								/>
							</Campo>
							{messageType !== "texto" ? (
								<Campo
									label={
										messageType === "imagem"
											? "URL pública (https) da imagem"
											: "URL pública (https) do link"
									}
									htmlFor="ag-grupo-media"
								>
									<Input
										id="ag-grupo-media"
										value={mediaUrl}
										placeholder="https://…"
										onChange={(e) => setMediaUrl(e.target.value)}
									/>
								</Campo>
							) : null}
							<div className="rounded-md border bg-muted/40 p-3 text-xs">
								<strong>Prévia:</strong>
								<p className="mt-1 whitespace-pre-wrap break-words">
									{(body.trim() || "Sua mensagem aparece aqui…").replaceAll(
										"{{grupo}}",
										gruposDoDevice[0]?.subject ?? "Nome do grupo",
									)}
								</p>
								{messageType !== "texto" && mediaUrl ? (
									<p className="mt-1 break-all text-muted-foreground">
										{messageType === "imagem" ? "Imagem: " : "Link: "}
										{mediaUrl}
									</p>
								) : null}
							</div>
						</div>

						<div className="flex min-w-0 flex-col gap-3 text-xs">
							<span className="font-medium">Grupos que recebem</span>
							<CaixaSelecao checked={todosGrupos} onChange={setTodosGrupos}>
								<strong>Todos os grupos deste dispositivo</strong> (
								{gruposDoDevice.length} sincronizados)
							</CaixaSelecao>
							{!todosGrupos ? (
								<>
									{tagsDoDevice.length > 0 ? (
										<div className="flex flex-col gap-1.5">
											<span className="font-medium">Por tag de grupo</span>
											<div className="flex flex-wrap gap-2">
												{tagsDoDevice.map((tagRow) => (
													<CaixaSelecao
														key={tagRow.id}
														className="items-center rounded-md border px-2 py-1.5"
														checked={tagIds.includes(tagRow.id)}
														onChange={() =>
															toggle(tagIds, setTagIds, tagRow.id)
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
													Nenhum grupo sincronizado neste dispositivo.
												</span>
											) : (
												gruposDoDevice.map((grupo) => (
													<CaixaSelecao
														key={grupo.id}
														className="items-center rounded px-1 py-0.5 hover:bg-muted"
														checked={groupIds.includes(grupo.id)}
														onChange={() =>
															toggle(groupIds, setGroupIds, grupo.id)
														}
													>
														{grupo.subject} — {grupo.participantCount} membros
														{grupo.isMember ? "" : " (número saiu do grupo)"}
														{grupo.tags.length > 0
															? ` · ${grupo.tags.map((t) => t.name).join(", ")}`
															: ""}
													</CaixaSelecao>
												))
											)}
										</div>
									</div>
								</>
							) : null}
						</div>
					</div>

					<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
						<Campo label="Frequência" htmlFor="ag-grupo-frequencia">
							<Selecao
								id="ag-grupo-frequencia"
								value={frequency}
								onChange={(value) => setFrequency(value as Frequencia)}
								options={[
									{ value: "avulso", label: "Uma vez (data e hora)" },
									{ value: "diario", label: "Todos os dias" },
									{ value: "semanal", label: "Toda semana" },
									{ value: "mensal", label: "Todo mês" },
								]}
							/>
						</Campo>
						<Campo label="Fuso horário" htmlFor="ag-grupo-fuso">
							<Selecao
								id="ag-grupo-fuso"
								value={timezone}
								onChange={setTimezone}
								options={FUSOS.map((fuso) => ({ value: fuso, label: fuso }))}
							/>
						</Campo>
						{frequency === "avulso" ? (
							<Campo
								label={`Data e hora (${timezone})`}
								htmlFor="ag-grupo-quando"
							>
								<CampoDataHoraBr
									id="ag-grupo-quando"
									value={scheduledAtTexto}
									onChange={setScheduledAtTexto}
								/>
							</Campo>
						) : (
							<Campo label={`Horário (${timezone})`} htmlFor="ag-grupo-horario">
								<Input
									id="ag-grupo-horario"
									type="time"
									value={timeOfDay}
									onChange={(e) => setTimeOfDay(e.target.value)}
								/>
							</Campo>
						)}
						{frequency === "mensal" ? (
							<Campo
								label="Dia do mês"
								htmlFor="ag-grupo-dia-mes"
								hint="Meses curtos usam o último dia."
							>
								<Input
									id="ag-grupo-dia-mes"
									type="number"
									min={1}
									max={31}
									value={monthDay}
									onChange={(e) => setMonthDay(Number(e.target.value))}
								/>
							</Campo>
						) : null}
						{frequency !== "avulso" ? (
							<Campo
								label={`Termina em (opcional, ${timezone})`}
								htmlFor="ag-grupo-fim"
							>
								<CampoDataHoraBr
									id="ag-grupo-fim"
									value={endsAtTexto}
									onChange={setEndsAtTexto}
								/>
							</Campo>
						) : null}
						<Campo
							label="Intervalo mín. entre grupos (s)"
							htmlFor="ag-grupo-imin"
						>
							<Input
								id="ag-grupo-imin"
								type="number"
								min={5}
								max={3600}
								value={intervalMin}
								onChange={(e) => setIntervalMin(Number(e.target.value))}
							/>
						</Campo>
						<Campo
							label="Intervalo máx. entre grupos (s)"
							htmlFor="ag-grupo-imax"
						>
							<Input
								id="ag-grupo-imax"
								type="number"
								min={5}
								max={3600}
								value={intervalMax}
								onChange={(e) => setIntervalMax(Number(e.target.value))}
							/>
						</Campo>
					</div>
					{frequency === "semanal" ? (
						<div className="flex flex-col gap-1.5 text-xs">
							<span className="font-medium">Dias da semana</span>
							<div className="flex flex-wrap gap-2">
								{DIAS_SEMANA.map((dia) => (
									<CaixaSelecao
										key={dia.value}
										className="items-center rounded-md border px-2 py-1.5"
										checked={weekDays.includes(dia.value)}
										onChange={() => toggle(weekDays, setWeekDays, dia.value)}
									>
										{dia.label}
									</CaixaSelecao>
								))}
							</div>
						</div>
					) : null}

					<div className="rounded-md border p-3 text-xs">
						<strong>Próximas execuções</strong>
						{preview?.erro ? (
							<p className="mt-1 text-destructive">{preview.erro}</p>
						) : (
							<>
								<p className="mt-1 text-muted-foreground">
									{preview?.descricao}
								</p>
								<ul className="mt-1 list-disc pl-4">
									{(preview?.proximas ?? []).map((data) => (
										<li key={String(data)}>
											{new Date(data).toLocaleString("pt-BR", {
												timeZone: timezone,
												dateStyle: "full",
												timeStyle: "short",
											})}{" "}
											({timezone})
										</li>
									))}
								</ul>
							</>
						)}
					</div>

					<div className="flex flex-wrap gap-2">
						<Button
							size="sm"
							disabled={createMut.isPending || updateMut.isPending}
							onClick={salvar}
						>
							{editingId ? "Salvar alterações" : "Criar agendamento"}
						</Button>
						<Button
							size="sm"
							variant="outline"
							onClick={() => {
								setMostrarForm(false);
								setEditingId(null);
							}}
						>
							Cancelar
						</Button>
					</div>
				</div>
			) : null}

			{schedules.length === 0 ? (
				<p className="py-6 text-center text-muted-foreground text-xs">
					Nenhum agendamento ainda — crie um para programar mensagens aos
					grupos.
				</p>
			) : (
				<div className="flex flex-col gap-2">
					{schedules.map((schedule) => (
						<div
							key={schedule.id}
							className="flex min-w-0 flex-col gap-2 rounded-md border p-3 text-xs"
						>
							<div className="flex flex-wrap items-center gap-2">
								<strong className="text-sm">{schedule.name}</strong>
								<Badge variant="outline">
									{STATUS_LABELS[schedule.status] ?? schedule.status}
								</Badge>
								<Badge variant="secondary">
									{schedule.messageType === "texto"
										? "Texto"
										: schedule.messageType === "imagem"
											? "Imagem"
											: "Link"}
								</Badge>
								<span className="text-muted-foreground">
									{schedule.deviceName ?? "Dispositivo"} ·{" "}
									{schedule.totalGruposAlvo} grupo(s) no alvo
								</span>
							</div>
							<p className="break-words text-muted-foreground">
								{schedule.descricao}
								{schedule.nextRunAt && schedule.status === "ativa" ? (
									<>
										{" · próxima: "}
										<strong className="text-foreground">
											{new Date(schedule.nextRunAt).toLocaleString("pt-BR", {
												timeZone: schedule.timezone,
											})}{" "}
											({schedule.timezone})
										</strong>
									</>
								) : null}
							</p>
							<p className="line-clamp-2 break-words">{schedule.body}</p>
							{schedule.ultimaExecucao ? (
								<p className="text-muted-foreground">
									Última execução:{" "}
									{RUN_STATUS_LABELS[schedule.ultimaExecucao.status] ??
										schedule.ultimaExecucao.status}{" "}
									· {schedule.ultimaExecucao.sentCount} enviado(s),{" "}
									{schedule.ultimaExecucao.errorCount} erro(s),{" "}
									{schedule.ultimaExecucao.skippedCount} ignorado(s) em{" "}
									{new Date(schedule.ultimaExecucao.createdAt).toLocaleString(
										"pt-BR",
									)}
								</p>
							) : null}
							<div className="flex flex-wrap gap-2">
								{schedule.status === "ativa" ||
								schedule.status === "pausada" ? (
									<Button
										size="sm"
										variant="outline"
										onClick={() => abrirEdicao(schedule)}
									>
										<Pencil className="size-3.5" /> Editar
									</Button>
								) : null}
								{schedule.status === "ativa" ? (
									<Button
										size="sm"
										variant="outline"
										disabled={pauseMut.isPending}
										onClick={() =>
											pauseMut.mutate({ tenantId, scheduleId: schedule.id })
										}
									>
										<Pause className="size-3.5" /> Pausar
									</Button>
								) : null}
								{schedule.status === "pausada" ? (
									<Button
										size="sm"
										variant="outline"
										disabled={resumeMut.isPending}
										onClick={() =>
											resumeMut.mutate({ tenantId, scheduleId: schedule.id })
										}
									>
										<Play className="size-3.5" /> Retomar
									</Button>
								) : null}
								{schedule.status === "ativa" ||
								schedule.status === "pausada" ? (
									<Button
										size="sm"
										variant="outline"
										disabled={cancelMut.isPending}
										onClick={() =>
											cancelMut.mutate({ tenantId, scheduleId: schedule.id })
										}
									>
										<XCircle className="size-3.5" /> Cancelar
									</Button>
								) : null}
								<Button
									size="sm"
									variant="outline"
									onClick={() =>
										setHistoryId(historyId === schedule.id ? null : schedule.id)
									}
								>
									<History className="size-3.5" />{" "}
									{historyId === schedule.id ? "Fechar histórico" : "Histórico"}
								</Button>
							</div>
							{historyId === schedule.id ? (
								<div className="flex flex-col gap-2 border-t pt-2">
									{runs.length === 0 ? (
										<p className="text-muted-foreground">
											Nenhuma execução ainda.
										</p>
									) : (
										runs.map((run) => (
											<div key={run.id} className="rounded-md bg-muted/40 p-2">
												<p>
													<strong>
														{RUN_STATUS_LABELS[run.status] ?? run.status}
													</strong>{" "}
													· marcada para{" "}
													{new Date(run.scheduledFor).toLocaleString("pt-BR", {
														timeZone: schedule.timezone,
													})}{" "}
													· {run.sentCount} enviado(s), {run.errorCount}{" "}
													erro(s), {run.skippedCount} ignorado(s)
													{run.error ? ` · ${run.error}` : ""}
												</p>
												<ul className="mt-1 list-disc pl-4">
													{run.grupos.map((grupo) => (
														<li key={grupo.id}>
															{grupo.groupName ?? grupo.jid}:{" "}
															{TARGET_STATUS_LABELS[grupo.status] ??
																grupo.status}
															{grupo.error ? ` — ${grupo.error}` : ""}
														</li>
													))}
												</ul>
											</div>
										))
									)}
								</div>
							) : null}
						</div>
					))}
				</div>
			)}
		</section>
	);
}
