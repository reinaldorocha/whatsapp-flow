import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Checkbox } from "@whatsapp-flow/ui/components/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@whatsapp-flow/ui/components/dialog";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Label } from "@whatsapp-flow/ui/components/label";
import {
	NativeSelect,
	NativeSelectOption,
} from "@whatsapp-flow/ui/components/native-select";
import { Switch } from "@whatsapp-flow/ui/components/switch";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import {
	Copy,
	Link2,
	LogOut,
	Megaphone,
	Plus,
	RefreshCw,
	Shield,
	ShieldOff,
	Trash2,
	UserPlus,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTRPC } from "@/utils/trpc";

/**
 * Frente A — gestão de grupos, participantes e comunidades (só Baileys/QR).
 * Componentes funcionais em pt-BR para a tela de Grupos; a reorganização
 * final em abas será feita na integração.
 */

export type DispositivoGrupo = {
	id: string;
	name: string;
	provider?: string;
	status: string;
};

export const AVISO_META_GRUPOS =
	"Grupos e comunidades só funcionam em dispositivo WhatsApp por QR Code (Baileys). A API oficial da Meta não suporta grupos nem comunidades — neste dispositivo a gestão fica indisponível.";

export function dispositivosBaileysConectados(devices: DispositivoGrupo[]) {
	return devices.filter(
		(device) => device.provider === "baileys" && device.status === "connected",
	);
}

function erroToast(error: { message: string }) {
	toast.error(error.message);
}

function resultadosToast(
	resultados: { jid?: string; status: string; ok: boolean }[],
	acaoLabel: string,
) {
	const ok = resultados.filter((r) => r.ok).length;
	const falhas = resultados.filter((r) => !r.ok);
	if (ok > 0)
		toast.success(`${acaoLabel}: ${ok} participante(s) atualizado(s).`);
	for (const falha of falhas) {
		toast.error(
			`Não foi possível atualizar ${falha.jid ?? "participante"} (código ${falha.status} do WhatsApp — pode ser privacidade do contato ou falta de permissão de admin).`,
		);
	}
}

export function papelLabel(papel: string) {
	switch (papel) {
		case "dono":
			return "Dono";
		case "superadmin":
			return "Admin principal";
		case "admin":
			return "Admin";
		default:
			return "Membro";
	}
}

function SeletorDispositivo({
	devices,
	value,
	onChange,
	label,
}: {
	devices: DispositivoGrupo[];
	value: string;
	onChange: (value: string) => void;
	label: string;
}) {
	const elegiveis = dispositivosBaileysConectados(devices);
	return (
		<div className="flex flex-col gap-1">
			<Label className="text-xs">{label}</Label>
			<NativeSelect
				aria-label={label}
				className="h-8 text-xs"
				value={value}
				onChange={(event) => onChange(event.target.value)}
				disabled={elegiveis.length === 0}
			>
				<NativeSelectOption value="">
					{elegiveis.length === 0
						? "Nenhum dispositivo QR conectado"
						: "Selecione o dispositivo"}
				</NativeSelectOption>
				{elegiveis.map((device) => (
					<NativeSelectOption key={device.id} value={device.id}>
						{device.name}
					</NativeSelectOption>
				))}
			</NativeSelect>
			{elegiveis.length === 0 && (
				<p className="text-[11px] text-muted-foreground">{AVISO_META_GRUPOS}</p>
			)}
		</div>
	);
}

/** Escolher participantes dos contatos do dispositivo ou por número. */
export function SeletorParticipantes({
	deviceId,
	selecionados,
	onChange,
}: {
	deviceId: string;
	selecionados: string[];
	onChange: (jids: string[]) => void;
}) {
	const trpc = useTRPC();
	const [busca, setBusca] = useState("");
	const [numeroManual, setNumeroManual] = useState("");
	const contatos = useQuery({
		...trpc.contact.list.queryOptions({
			deviceId: deviceId || undefined,
			search: busca || undefined,
			limit: 50,
		}),
		enabled: Boolean(deviceId),
	});
	const alternar = (jid: string, marcado: boolean) => {
		onChange(
			marcado
				? [...new Set([...selecionados, jid])]
				: selecionados.filter((item) => item !== jid),
		);
	};
	return (
		<div className="flex flex-col gap-2">
			<Label className="text-xs">
				Participantes ({selecionados.length} selecionado
				{selecionados.length === 1 ? "" : "s"})
			</Label>
			<Input
				className="h-8 text-xs"
				aria-label="Buscar contato do dispositivo"
				placeholder="Buscar contato do dispositivo..."
				value={busca}
				onChange={(event) => setBusca(event.target.value)}
				disabled={!deviceId}
			/>
			<div className="max-h-40 overflow-y-auto rounded-md border p-2">
				{!deviceId ? (
					<p className="text-[11px] text-muted-foreground">
						Selecione o dispositivo para ver os contatos.
					</p>
				) : contatos.isLoading ? (
					<p className="text-[11px] text-muted-foreground">
						Carregando contatos...
					</p>
				) : (contatos.data ?? []).length === 0 ? (
					<p className="text-[11px] text-muted-foreground">
						Nenhum contato encontrado neste dispositivo.
					</p>
				) : (
					(contatos.data ?? []).map((contato) => (
						// biome-ignore lint/a11y/noLabelWithoutControl: o Checkbox do Base UI é o controle associado
						<label
							key={contato.id}
							className="flex cursor-pointer items-center gap-2 py-1 text-xs"
						>
							<Checkbox
								checked={selecionados.includes(contato.jid)}
								onCheckedChange={(next) => alternar(contato.jid, next === true)}
							/>
							<span className="min-w-0 flex-1 truncate">
								{contato.name ?? contato.pushName ?? contato.jid}
							</span>
							<span className="text-[10px] text-muted-foreground">
								{contato.phoneNumber ?? ""}
							</span>
						</label>
					))
				)}
			</div>
			<div className="flex gap-2">
				<Input
					className="h-8 text-xs"
					aria-label="Número do participante com DDI e DDD"
					placeholder="Ou número com DDI e DDD (ex.: 5586999990000)"
					value={numeroManual}
					onChange={(event) => setNumeroManual(event.target.value)}
				/>
				<Button
					type="button"
					size="sm"
					variant="outline"
					className="h-8 shrink-0 text-xs"
					disabled={numeroManual.replace(/\D/g, "").length < 8}
					onClick={() => {
						alternar(numeroManual.replace(/\D/g, ""), true);
						setNumeroManual("");
					}}
				>
					Adicionar número
				</Button>
			</div>
			{selecionados.length > 0 && (
				<div className="flex flex-wrap gap-1">
					{selecionados.map((jid) => (
						<Badge key={jid} variant="secondary" className="gap-1 text-[10px]">
							{jid.split("@")[0]}
							<button
								type="button"
								aria-label={`Remover ${jid}`}
								onClick={() => alternar(jid, false)}
							>
								×
							</button>
						</Badge>
					))}
				</div>
			)}
		</div>
	);
}

type Configuracoes = {
	somenteAdminsEnviam: boolean;
	somenteAdminsEditam: boolean;
	membrosAdicionam: boolean;
	aprovacaoEntrada: boolean;
};

function SecaoConfiguracoes({
	inicial,
	pendente,
	onSalvar,
}: {
	inicial: Configuracoes;
	pendente: boolean;
	onSalvar: (config: Configuracoes) => void;
}) {
	const [config, setConfig] = useState(inicial);
	useEffect(() => setConfig(inicial), [inicial]);
	const linhas: {
		chave: keyof Configuracoes;
		titulo: string;
		descricao: string;
	}[] = [
		{
			chave: "somenteAdminsEnviam",
			titulo: "Somente administradores enviam mensagens",
			descricao: "Desligado: todos os participantes podem enviar.",
		},
		{
			chave: "somenteAdminsEditam",
			titulo: "Somente administradores editam nome, foto e descrição",
			descricao: "Desligado: todos podem editar os dados.",
		},
		{
			chave: "membrosAdicionam",
			titulo: "Membros podem adicionar participantes",
			descricao: "Desligado: só administradores adicionam.",
		},
		{
			chave: "aprovacaoEntrada",
			titulo: "Aprovar quem entra pelo link de convite",
			descricao: "Pedidos de entrada precisam de aprovação de um admin.",
		},
	];
	return (
		<div className="flex flex-col gap-2">
			<h3 className="font-medium text-xs">Configurações</h3>
			{linhas.map((linha) => (
				<div
					key={linha.chave}
					className="flex items-center justify-between gap-3"
				>
					<div className="min-w-0">
						<p className="text-xs">{linha.titulo}</p>
						<p className="text-[11px] text-muted-foreground">
							{linha.descricao}
						</p>
					</div>
					<Switch
						checked={config[linha.chave]}
						aria-label={linha.titulo}
						onCheckedChange={(next) =>
							setConfig((atual) => ({ ...atual, [linha.chave]: next }))
						}
					/>
				</div>
			))}
			<Button
				size="sm"
				className="h-8 self-start text-xs"
				disabled={pendente}
				onClick={() => onSalvar(config)}
			>
				Salvar configurações
			</Button>
		</div>
	);
}

function SecaoConvite({
	linkAtual,
	pendente,
	onVer,
	onRedefinir,
}: {
	linkAtual: string | null;
	pendente: boolean;
	onVer: () => Promise<string>;
	onRedefinir: () => Promise<string>;
}) {
	const [link, setLink] = useState<string | null>(linkAtual);
	useEffect(() => setLink(linkAtual), [linkAtual]);
	return (
		<div className="flex flex-col gap-2">
			<h3 className="font-medium text-xs">Link de convite</h3>
			{link ? (
				<div className="flex gap-2">
					<Input
						aria-label="Link de convite"
						className="h-8 text-xs"
						readOnly
						value={link}
					/>
					<Button
						size="sm"
						variant="outline"
						className="h-8 shrink-0 text-xs"
						onClick={() => {
							void navigator.clipboard?.writeText(link);
							toast.success("Link de convite copiado.");
						}}
					>
						<Copy className="size-3.5" /> Copiar
					</Button>
				</div>
			) : (
				<p className="text-[11px] text-muted-foreground">
					Link ainda não consultado. Normalmente só administradores conseguem
					ver o link.
				</p>
			)}
			<div className="flex flex-wrap gap-2">
				<Button
					size="sm"
					variant="outline"
					className="h-8 text-xs"
					disabled={pendente}
					onClick={() =>
						void onVer()
							.then(setLink)
							.catch(() => undefined)
					}
				>
					<Link2 className="size-3.5" /> Ver link atual
				</Button>
				<Button
					size="sm"
					variant="outline"
					className="h-8 text-xs"
					disabled={pendente}
					onClick={() => {
						if (
							window.confirm(
								"Redefinir o link? O link antigo para de funcionar na hora.",
							)
						) {
							void onRedefinir()
								.then(setLink)
								.catch(() => undefined);
						}
					}}
				>
					<RefreshCw className="size-3.5" /> Redefinir link
				</Button>
			</div>
		</div>
	);
}

function SecaoFoto({
	pendente,
	onEnviar,
	onRemover,
}: {
	pendente: boolean;
	onEnviar: (foto: { fotoUrl?: string; fotoBase64?: string }) => void;
	onRemover: () => void;
}) {
	const [url, setUrl] = useState("");
	return (
		<div className="flex flex-col gap-2">
			<h3 className="font-medium text-xs">Foto</h3>
			<div className="flex flex-wrap gap-2">
				<Input
					className="h-8 min-w-48 flex-1 text-xs"
					aria-label="Endereço https da imagem"
					placeholder="Endereço https:// da imagem"
					value={url}
					onChange={(event) => setUrl(event.target.value)}
				/>
				<Button
					size="sm"
					variant="outline"
					className="h-8 text-xs"
					disabled={pendente || !url.startsWith("https://")}
					onClick={() => onEnviar({ fotoUrl: url })}
				>
					Usar endereço
				</Button>
				<label className="inline-flex h-8 cursor-pointer items-center rounded-md border px-3 text-xs hover:bg-accent">
					Enviar arquivo
					<input
						type="file"
						accept="image/*"
						className="hidden"
						onChange={(event) => {
							const arquivo = event.target.files?.[0];
							if (!arquivo) return;
							if (arquivo.size > 5 * 1024 * 1024) {
								toast.error("A imagem precisa ter no máximo 5 MB.");
								return;
							}
							const leitor = new FileReader();
							leitor.onload = () => {
								const resultado = String(leitor.result ?? "");
								onEnviar({ fotoBase64: resultado.split(",")[1] ?? "" });
							};
							leitor.readAsDataURL(arquivo);
						}}
					/>
				</label>
				<Button
					size="sm"
					variant="ghost"
					className="h-8 text-xs"
					disabled={pendente}
					onClick={() => {
						if (window.confirm("Remover a foto?")) onRemover();
					}}
				>
					<Trash2 className="size-3.5" /> Remover foto
				</Button>
			</div>
		</div>
	);
}

export function CriarGrupoDialog({
	organizationId,
	devices,
	aberto,
	onFechar,
	onCriado,
}: {
	organizationId: string;
	devices: DispositivoGrupo[];
	aberto: boolean;
	onFechar: () => void;
	onCriado: () => void;
}) {
	const trpc = useTRPC();
	const [deviceId, setDeviceId] = useState("");
	const [nome, setNome] = useState("");
	const [descricao, setDescricao] = useState("");
	const [participantes, setParticipantes] = useState<string[]>([]);
	const criar = useMutation(
		trpc.group.criar.mutationOptions({
			onSuccess: (grupo) => {
				toast.success(`Grupo "${grupo.nome}" criado no WhatsApp.`);
				onCriado();
				onFechar();
			},
			onError: erroToast,
		}),
	);
	return (
		<Dialog open={aberto} onOpenChange={(open) => !open && onFechar()}>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Criar grupo no WhatsApp</DialogTitle>
					<DialogDescription>
						O grupo é criado no número conectado por QR Code, com os
						participantes escolhidos.
					</DialogDescription>
				</DialogHeader>
				<div className="flex flex-col gap-3">
					<SeletorDispositivo
						devices={devices}
						value={deviceId}
						onChange={setDeviceId}
						label="Dispositivo (QR Code conectado)"
					/>
					<div className="flex flex-col gap-1">
						<Label htmlFor="novo-grupo-nome" className="text-xs">
							Nome do grupo
						</Label>
						<Input
							id="novo-grupo-nome"
							className="h-8 text-xs"
							value={nome}
							maxLength={100}
							onChange={(event) => setNome(event.target.value)}
						/>
					</div>
					<div className="flex flex-col gap-1">
						<Label className="text-xs">Descrição (opcional)</Label>
						<Textarea
							className="text-xs"
							value={descricao}
							maxLength={512}
							onChange={(event) => setDescricao(event.target.value)}
						/>
					</div>
					<SeletorParticipantes
						deviceId={deviceId}
						selecionados={participantes}
						onChange={setParticipantes}
					/>
				</div>
				<DialogFooter>
					<Button variant="ghost" size="sm" onClick={onFechar}>
						Cancelar
					</Button>
					<Button
						size="sm"
						disabled={
							criar.isPending ||
							!deviceId ||
							!nome.trim() ||
							participantes.length === 0
						}
						onClick={() =>
							criar.mutate({
								deviceId,
								tenantId: organizationId,
								nome: nome.trim(),
								descricao: descricao.trim() || undefined,
								participantes,
							})
						}
					>
						<Plus className="size-3.5" /> Criar grupo
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

export function CriarComunidadeDialog({
	organizationId,
	devices,
	aberto,
	onFechar,
	onCriada,
}: {
	organizationId: string;
	devices: DispositivoGrupo[];
	aberto: boolean;
	onFechar: () => void;
	onCriada: () => void;
}) {
	const trpc = useTRPC();
	const [deviceId, setDeviceId] = useState("");
	const [nome, setNome] = useState("");
	const [descricao, setDescricao] = useState("");
	const criar = useMutation(
		trpc.community.criar.mutationOptions({
			onSuccess: (comunidade) => {
				toast.success(`Comunidade "${comunidade.nome}" criada no WhatsApp.`);
				onCriada();
				onFechar();
			},
			onError: erroToast,
		}),
	);
	return (
		<Dialog open={aberto} onOpenChange={(open) => !open && onFechar()}>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Criar comunidade no WhatsApp</DialogTitle>
					<DialogDescription>
						A comunidade é criada no número conectado por QR Code, já com o
						grupo de avisos. Depois você adiciona subgrupos e participantes.
					</DialogDescription>
				</DialogHeader>
				<div className="flex flex-col gap-3">
					<SeletorDispositivo
						devices={devices}
						value={deviceId}
						onChange={setDeviceId}
						label="Dispositivo (QR Code conectado)"
					/>
					<div className="flex flex-col gap-1">
						<Label htmlFor="nova-comunidade-nome" className="text-xs">
							Nome da comunidade
						</Label>
						<Input
							id="nova-comunidade-nome"
							className="h-8 text-xs"
							value={nome}
							maxLength={100}
							onChange={(event) => setNome(event.target.value)}
						/>
					</div>
					<div className="flex flex-col gap-1">
						<Label className="text-xs">Descrição (opcional)</Label>
						<Textarea
							className="text-xs"
							value={descricao}
							maxLength={512}
							onChange={(event) => setDescricao(event.target.value)}
						/>
					</div>
				</div>
				<DialogFooter>
					<Button variant="ghost" size="sm" onClick={onFechar}>
						Cancelar
					</Button>
					<Button
						size="sm"
						disabled={criar.isPending || !deviceId || !nome.trim()}
						onClick={() =>
							criar.mutate({
								deviceId,
								tenantId: organizationId,
								nome: nome.trim(),
								descricao: descricao.trim() || undefined,
							})
						}
					>
						<Plus className="size-3.5" /> Criar comunidade
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

type ParticipanteLinha = {
	jid: string;
	nome?: string | null;
	telefone?: string | null;
	papel: string;
};

function ListaParticipantes({
	participantes,
	pendente,
	onAcao,
}: {
	participantes: ParticipanteLinha[];
	pendente: boolean;
	onAcao: (jid: string, acao: "promover" | "rebaixar" | "remover") => void;
}) {
	if (participantes.length === 0) {
		return (
			<p className="text-[11px] text-muted-foreground">
				Nenhum participante na cópia local. Use "Sincronizar agora" para buscar
				a lista real do WhatsApp.
			</p>
		);
	}
	return (
		<div className="flex max-h-64 flex-col overflow-y-auto rounded-md border">
			{participantes.map((participante) => (
				<div
					key={participante.jid}
					className="flex flex-wrap items-center gap-2 border-b px-2 py-1.5 last:border-b-0"
				>
					<div className="min-w-0 flex-1">
						<p className="truncate text-xs">
							{participante.nome ?? participante.telefone ?? participante.jid}
						</p>
						<p className="truncate text-[10px] text-muted-foreground">
							{participante.telefone ?? participante.jid}
						</p>
					</div>
					<Badge variant="outline" className="text-[10px]">
						{papelLabel(participante.papel)}
					</Badge>
					{participante.papel === "membro" && (
						<Button
							size="sm"
							variant="ghost"
							className="h-7 text-[11px]"
							disabled={pendente}
							onClick={() => onAcao(participante.jid, "promover")}
						>
							<Shield className="size-3.5" /> Tornar admin
						</Button>
					)}
					{participante.papel === "admin" && (
						<Button
							size="sm"
							variant="ghost"
							className="h-7 text-[11px]"
							disabled={pendente}
							onClick={() => onAcao(participante.jid, "rebaixar")}
						>
							<ShieldOff className="size-3.5" /> Remover admin
						</Button>
					)}
					{participante.papel !== "dono" && (
						<Button
							size="sm"
							variant="ghost"
							className="h-7 text-[11px] text-destructive"
							disabled={pendente}
							onClick={() => {
								if (
									window.confirm(
										`Remover ${participante.nome ?? participante.jid} do grupo/comunidade?`,
									)
								) {
									onAcao(participante.jid, "remover");
								}
							}}
						>
							<Trash2 className="size-3.5" /> Remover
						</Button>
					)}
				</div>
			))}
		</div>
	);
}

export function GrupoDetalheDialog({
	organizationId,
	groupId,
	deviceId,
	onFechar,
	onAlterado,
}: {
	organizationId: string;
	groupId: string | null;
	deviceId: string;
	onFechar: () => void;
	onAlterado: () => void;
}) {
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const detalhe = useQuery({
		...trpc.group.detalhe.queryOptions({
			groupId: groupId ?? "",
			tenantId: organizationId,
		}),
		enabled: Boolean(groupId),
	});
	const participantes = useQuery({
		...trpc.group.participants.queryOptions({
			groupId: groupId ?? "",
			tenantId: organizationId,
		}),
		enabled: Boolean(groupId),
	});
	const [nome, setNome] = useState("");
	const [descricao, setDescricao] = useState("");
	const [novos, setNovos] = useState<string[]>([]);
	const [mensagem, setMensagem] = useState("");
	useEffect(() => {
		if (detalhe.data) {
			setNome(detalhe.data.subject);
			setDescricao(detalhe.data.description ?? "");
		}
	}, [detalhe.data]);

	const recarregar = () => {
		void queryClient.invalidateQueries();
		onAlterado();
	};
	const atualizar = useMutation(
		trpc.group.atualizar.mutationOptions({
			onSuccess: () => {
				toast.success("Grupo atualizado no WhatsApp.");
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const configurar = useMutation(
		trpc.group.configurar.mutationOptions({
			onSuccess: () => {
				toast.success("Configurações do grupo salvas.");
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const convite = useMutation(
		trpc.group.convite.mutationOptions({ onError: erroToast }),
	);
	const redefinirConvite = useMutation(
		trpc.group.redefinirConvite.mutationOptions({
			onSuccess: () => toast.success("Link de convite redefinido."),
			onError: erroToast,
		}),
	);
	const foto = useMutation(
		trpc.group.atualizarFoto.mutationOptions({
			onSuccess: () => toast.success("Foto do grupo atualizada."),
			onError: erroToast,
		}),
	);
	const removerFoto = useMutation(
		trpc.group.removerFoto.mutationOptions({
			onSuccess: () => toast.success("Foto do grupo removida."),
			onError: erroToast,
		}),
	);
	const participantesMut = useMutation(
		trpc.group.participantesAtualizar.mutationOptions({
			onSuccess: (resultado, variaveis) => {
				resultadosToast(resultado.resultados, "Participantes");
				if (variaveis.acao === "adicionar") setNovos([]);
				if (!resultado.sincronizado) {
					toast.warning(
						"A ação foi feita, mas a lista local não sincronizou. Use Sincronizar agora.",
					);
				}
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const sair = useMutation(
		trpc.group.sair.mutationOptions({
			onSuccess: () => {
				toast.success("Você saiu do grupo.");
				recarregar();
				onFechar();
			},
			onError: erroToast,
		}),
	);
	const sincronizar = useMutation(
		trpc.group.sincronizarAgora.mutationOptions({
			onSuccess: () => {
				toast.success("Grupo sincronizado com o WhatsApp.");
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const enviar = useMutation(
		trpc.group.enviarMensagem.mutationOptions({
			onSuccess: () => {
				toast.success("Mensagem enviada ao grupo.");
				setMensagem("");
			},
			onError: erroToast,
		}),
	);
	const pedidos = useQuery({
		...trpc.group.pedidosEntrada.queryOptions({
			groupId: groupId ?? "",
			tenantId: organizationId,
		}),
		enabled: false,
	});
	const responderPedido = useMutation(
		trpc.group.responderPedidosEntrada.mutationOptions({
			onSuccess: (resultado) => {
				resultadosToast(resultado.resultados, "Pedidos de entrada");
				void pedidos.refetch();
				recarregar();
			},
			onError: erroToast,
		}),
	);

	if (!groupId) return null;
	const grupo = detalhe.data;
	const meta = grupo?.meta;
	const pendente =
		atualizar.isPending ||
		configurar.isPending ||
		participantesMut.isPending ||
		sair.isPending ||
		sincronizar.isPending;

	return (
		<Dialog open onOpenChange={(open) => !open && onFechar()}>
			<DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>{grupo?.subject ?? "Grupo"}</DialogTitle>
					<DialogDescription>
						{grupo
							? `${grupo.participantCount} participante(s) · ${grupo.jid}${meta?.ehGrupoAvisos ? " · grupo de avisos da comunidade" : ""}${meta?.comunidadePaiJid ? " · subgrupo de comunidade" : ""}`
							: "Carregando..."}
					</DialogDescription>
				</DialogHeader>
				{detalhe.isLoading ? (
					<p className="text-muted-foreground text-xs">Carregando grupo...</p>
				) : detalhe.isError ? (
					<p className="text-destructive text-xs">{detalhe.error.message}</p>
				) : grupo && !grupo.suportaGestao ? (
					<p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 text-xs dark:bg-amber-950 dark:text-amber-100">
						{grupo.avisoProvedor}
					</p>
				) : grupo ? (
					<div className="flex flex-col gap-5">
						<div className="flex flex-wrap gap-2">
							<Button
								size="sm"
								variant="outline"
								className="h-8 text-xs"
								disabled={pendente}
								onClick={() =>
									sincronizar.mutate({
										groupId,
										tenantId: organizationId,
									})
								}
							>
								<RefreshCw className="size-3.5" /> Sincronizar agora
							</Button>
							<Button
								size="sm"
								variant="outline"
								className="h-8 text-destructive text-xs"
								disabled={pendente}
								onClick={() => {
									if (
										window.confirm(
											"Sair deste grupo no WhatsApp? Para voltar, só com convite ou sendo adicionado de novo.",
										)
									) {
										sair.mutate({ groupId, tenantId: organizationId });
									}
								}}
							>
								<LogOut className="size-3.5" /> Sair do grupo
							</Button>
						</div>

						<div className="flex flex-col gap-2">
							<h3 className="font-medium text-xs">Nome e descrição</h3>
							<Input
								className="h-8 text-xs"
								value={nome}
								maxLength={100}
								onChange={(event) => setNome(event.target.value)}
								aria-label="Nome do grupo"
							/>
							<Textarea
								className="text-xs"
								value={descricao}
								maxLength={512}
								onChange={(event) => setDescricao(event.target.value)}
								aria-label="Descrição do grupo"
								placeholder="Descrição do grupo"
							/>
							<Button
								size="sm"
								className="h-8 self-start text-xs"
								disabled={pendente || !nome.trim()}
								onClick={() =>
									atualizar.mutate({
										groupId,
										tenantId: organizationId,
										nome: nome.trim(),
										descricao: descricao.trim(),
									})
								}
							>
								Salvar nome e descrição
							</Button>
						</div>

						<SecaoFoto
							pendente={foto.isPending || removerFoto.isPending}
							onEnviar={(fotoInput) =>
								foto.mutate({
									groupId,
									tenantId: organizationId,
									...fotoInput,
								})
							}
							onRemover={() =>
								removerFoto.mutate({ groupId, tenantId: organizationId })
							}
						/>

						<SecaoConfiguracoes
							inicial={{
								somenteAdminsEnviam: meta?.somenteAdminsEnviam ?? false,
								somenteAdminsEditam: meta?.somenteAdminsEditam ?? false,
								membrosAdicionam: meta?.membrosAdicionam ?? false,
								aprovacaoEntrada: meta?.aprovacaoEntrada ?? false,
							}}
							pendente={configurar.isPending}
							onSalvar={(configuracoes) =>
								configurar.mutate({
									groupId,
									tenantId: organizationId,
									configuracoes,
								})
							}
						/>

						<SecaoConvite
							linkAtual={grupo.linkConvite}
							pendente={convite.isPending || redefinirConvite.isPending}
							onVer={async () =>
								(
									await convite.mutateAsync({
										groupId,
										tenantId: organizationId,
									})
								).link
							}
							onRedefinir={async () =>
								(
									await redefinirConvite.mutateAsync({
										groupId,
										tenantId: organizationId,
									})
								).link
							}
						/>

						<div className="flex flex-col gap-2">
							<h3 className="font-medium text-xs">
								Participantes ({participantes.data?.length ?? 0})
							</h3>
							<ListaParticipantes
								participantes={(participantes.data ?? []).map((p) => ({
									jid: p.jid,
									nome: p.nome,
									telefone: p.telefone,
									papel: p.papel,
								}))}
								pendente={participantesMut.isPending}
								onAcao={(jid, acao) =>
									participantesMut.mutate({
										groupId,
										tenantId: organizationId,
										participantes: [jid],
										acao,
									})
								}
							/>
							<SeletorParticipantes
								deviceId={deviceId}
								selecionados={novos}
								onChange={setNovos}
							/>
							<Button
								size="sm"
								className="h-8 self-start text-xs"
								disabled={participantesMut.isPending || novos.length === 0}
								onClick={() =>
									participantesMut.mutate({
										groupId,
										tenantId: organizationId,
										participantes: novos,
										acao: "adicionar",
									})
								}
							>
								<UserPlus className="size-3.5" /> Adicionar ao grupo
							</Button>
							<p className="text-[11px] text-muted-foreground">
								Quem tem a privacidade fechada pode não ser adicionado direto;
								nesse caso o WhatsApp recusa e a pessoa precisa entrar pelo link
								de convite.
							</p>
						</div>

						<div className="flex flex-col gap-2">
							<h3 className="font-medium text-xs">Pedidos de entrada</h3>
							<Button
								size="sm"
								variant="outline"
								className="h-8 self-start text-xs"
								disabled={pedidos.isFetching}
								onClick={() => void pedidos.refetch()}
							>
								Ver pedidos pendentes
							</Button>
							{pedidos.isError && (
								<p className="text-[11px] text-destructive">
									{pedidos.error.message}
								</p>
							)}
							{pedidos.data &&
								(pedidos.data.length === 0 ? (
									<p className="text-[11px] text-muted-foreground">
										Nenhum pedido pendente.
									</p>
								) : (
									pedidos.data.map((pedido) => (
										<div
											key={pedido.jid}
											className="flex flex-wrap items-center gap-2 text-xs"
										>
											<span className="flex-1">{pedido.jid}</span>
											<Button
												size="sm"
												className="h-7 text-[11px]"
												disabled={responderPedido.isPending}
												onClick={() =>
													responderPedido.mutate({
														groupId,
														tenantId: organizationId,
														participantes: [pedido.jid],
														acao: "aprovar",
													})
												}
											>
												Aprovar
											</Button>
											<Button
												size="sm"
												variant="outline"
												className="h-7 text-[11px]"
												disabled={responderPedido.isPending}
												onClick={() =>
													responderPedido.mutate({
														groupId,
														tenantId: organizationId,
														participantes: [pedido.jid],
														acao: "rejeitar",
													})
												}
											>
												Rejeitar
											</Button>
										</div>
									))
								))}
						</div>

						<div className="flex flex-col gap-2">
							<h3 className="font-medium text-xs">Enviar mensagem ao grupo</h3>
							<Textarea
								className="text-xs"
								value={mensagem}
								maxLength={4096}
								onChange={(event) => setMensagem(event.target.value)}
								placeholder="Escreva a mensagem..."
							/>
							<Button
								size="sm"
								className="h-8 self-start text-xs"
								disabled={enviar.isPending || !mensagem.trim()}
								onClick={() =>
									enviar.mutate({
										groupId,
										tenantId: organizationId,
										texto: mensagem.trim(),
									})
								}
							>
								Enviar mensagem
							</Button>
						</div>
					</div>
				) : null}
			</DialogContent>
		</Dialog>
	);
}

export function ComunidadeDetalheDialog({
	organizationId,
	communityId,
	deviceId,
	gruposDoDispositivo,
	onFechar,
	onAlterado,
}: {
	organizationId: string;
	communityId: string | null;
	deviceId: string;
	gruposDoDispositivo: { id: string; subject: string; jid: string }[];
	onFechar: () => void;
	onAlterado: () => void;
}) {
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const detalhe = useQuery({
		...trpc.community.detalhe.queryOptions({
			communityId: communityId ?? "",
			tenantId: organizationId,
		}),
		enabled: Boolean(communityId),
	});
	const [nome, setNome] = useState("");
	const [descricao, setDescricao] = useState("");
	const [novos, setNovos] = useState<string[]>([]);
	const [aviso, setAviso] = useState("");
	const [subNome, setSubNome] = useState("");
	const [subParticipantes, setSubParticipantes] = useState<string[]>([]);
	const [grupoVincular, setGrupoVincular] = useState("");
	useEffect(() => {
		if (detalhe.data) {
			setNome(detalhe.data.nome ?? "");
			setDescricao(detalhe.data.descricao ?? "");
		}
	}, [detalhe.data]);

	const recarregar = () => {
		void queryClient.invalidateQueries();
		onAlterado();
	};
	const atualizar = useMutation(
		trpc.community.atualizar.mutationOptions({
			onSuccess: () => {
				toast.success("Comunidade atualizada no WhatsApp.");
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const configurar = useMutation(
		trpc.community.configurar.mutationOptions({
			onSuccess: () => {
				toast.success("Configurações da comunidade salvas.");
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const convite = useMutation(
		trpc.community.convite.mutationOptions({ onError: erroToast }),
	);
	const redefinirConvite = useMutation(
		trpc.community.redefinirConvite.mutationOptions({
			onSuccess: () => toast.success("Link de convite redefinido."),
			onError: erroToast,
		}),
	);
	const foto = useMutation(
		trpc.community.atualizarFoto.mutationOptions({
			onSuccess: () => toast.success("Foto da comunidade atualizada."),
			onError: erroToast,
		}),
	);
	const removerFoto = useMutation(
		trpc.community.removerFoto.mutationOptions({
			onSuccess: () => toast.success("Foto da comunidade removida."),
			onError: erroToast,
		}),
	);
	const participantesMut = useMutation(
		trpc.community.participantesAtualizar.mutationOptions({
			onSuccess: (resultado, variaveis) => {
				resultadosToast(resultado.resultados, "Participantes");
				if (variaveis.acao === "adicionar") setNovos([]);
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const criarSubgrupo = useMutation(
		trpc.community.criarSubgrupo.mutationOptions({
			onSuccess: (sub) => {
				toast.success(`Subgrupo "${sub.nome}" criado na comunidade.`);
				setSubNome("");
				setSubParticipantes([]);
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const vincular = useMutation(
		trpc.community.vincularGrupo.mutationOptions({
			onSuccess: () => {
				toast.success("Grupo vinculado à comunidade.");
				setGrupoVincular("");
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const desvincular = useMutation(
		trpc.community.desvincularGrupo.mutationOptions({
			onSuccess: () => {
				toast.success("Grupo desvinculado da comunidade.");
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const enviarAvisos = useMutation(
		trpc.community.enviarAvisos.mutationOptions({
			onSuccess: () => {
				toast.success("Mensagem enviada ao grupo de avisos.");
				setAviso("");
				recarregar();
			},
			onError: erroToast,
		}),
	);
	const sair = useMutation(
		trpc.community.sair.mutationOptions({
			onSuccess: () => {
				toast.success("Você saiu da comunidade.");
				recarregar();
				onFechar();
			},
			onError: erroToast,
		}),
	);
	const sincronizar = useMutation(
		trpc.community.sincronizarAgora.mutationOptions({
			onSuccess: () => {
				toast.success("Comunidade sincronizada com o WhatsApp.");
				recarregar();
			},
			onError: erroToast,
		}),
	);

	if (!communityId) return null;
	const comunidade = detalhe.data;
	const subJids = new Set((comunidade?.subgrupos ?? []).map((s) => s.grupoJid));
	const gruposVinculaveis = gruposDoDispositivo.filter(
		(grupo) => !subJids.has(grupo.jid) && grupo.jid !== comunidade?.jid,
	);

	return (
		<Dialog open onOpenChange={(open) => !open && onFechar()}>
			<DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>{comunidade?.nome ?? "Comunidade"}</DialogTitle>
					<DialogDescription>
						{comunidade
							? `${comunidade.totalParticipantes} participante(s) · ${comunidade.subgrupos.length} subgrupo(s)${comunidade.grupoAvisosJid ? " · grupo de avisos identificado" : " · grupo de avisos ainda não identificado (sincronize)"}`
							: "Carregando..."}
					</DialogDescription>
				</DialogHeader>
				{detalhe.isLoading ? (
					<p className="text-muted-foreground text-xs">
						Carregando comunidade...
					</p>
				) : detalhe.isError ? (
					<p className="text-destructive text-xs">{detalhe.error.message}</p>
				) : comunidade && !comunidade.suportaGestao ? (
					<p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 text-xs dark:bg-amber-950 dark:text-amber-100">
						{comunidade.avisoProvedor}
					</p>
				) : comunidade ? (
					<div className="flex flex-col gap-5">
						<div className="flex flex-wrap gap-2">
							<Button
								size="sm"
								variant="outline"
								className="h-8 text-xs"
								disabled={sincronizar.isPending}
								onClick={() =>
									sincronizar.mutate({
										communityId,
										tenantId: organizationId,
									})
								}
							>
								<RefreshCw className="size-3.5" /> Sincronizar agora
							</Button>
							<Button
								size="sm"
								variant="outline"
								className="h-8 text-destructive text-xs"
								disabled={sair.isPending}
								onClick={() => {
									if (
										window.confirm(
											"Sair desta comunidade no WhatsApp? Você também sai dos subgrupos dela.",
										)
									) {
										sair.mutate({ communityId, tenantId: organizationId });
									}
								}}
							>
								<LogOut className="size-3.5" /> Sair da comunidade
							</Button>
						</div>

						<div className="flex flex-col gap-2">
							<h3 className="font-medium text-xs">Nome e descrição</h3>
							<Input
								className="h-8 text-xs"
								value={nome}
								maxLength={100}
								onChange={(event) => setNome(event.target.value)}
								aria-label="Nome da comunidade"
							/>
							<Textarea
								className="text-xs"
								value={descricao}
								maxLength={512}
								onChange={(event) => setDescricao(event.target.value)}
								aria-label="Descrição da comunidade"
								placeholder="Descrição da comunidade"
							/>
							<Button
								size="sm"
								className="h-8 self-start text-xs"
								disabled={atualizar.isPending || !nome.trim()}
								onClick={() =>
									atualizar.mutate({
										communityId,
										tenantId: organizationId,
										nome: nome.trim(),
										descricao: descricao.trim(),
									})
								}
							>
								Salvar nome e descrição
							</Button>
						</div>

						<SecaoFoto
							pendente={foto.isPending || removerFoto.isPending}
							onEnviar={(fotoInput) =>
								foto.mutate({
									communityId,
									tenantId: organizationId,
									...fotoInput,
								})
							}
							onRemover={() =>
								removerFoto.mutate({
									communityId,
									tenantId: organizationId,
								})
							}
						/>

						<SecaoConfiguracoes
							inicial={{
								somenteAdminsEnviam: comunidade.somenteAdminsEnviam ?? false,
								somenteAdminsEditam: comunidade.somenteAdminsEditam ?? false,
								membrosAdicionam: comunidade.membrosAdicionam ?? false,
								aprovacaoEntrada: comunidade.aprovacaoEntrada ?? false,
							}}
							pendente={configurar.isPending}
							onSalvar={(configuracoes) =>
								configurar.mutate({
									communityId,
									tenantId: organizationId,
									configuracoes,
								})
							}
						/>

						<SecaoConvite
							linkAtual={comunidade.linkConvite}
							pendente={convite.isPending || redefinirConvite.isPending}
							onVer={async () =>
								(
									await convite.mutateAsync({
										communityId,
										tenantId: organizationId,
									})
								).link
							}
							onRedefinir={async () =>
								(
									await redefinirConvite.mutateAsync({
										communityId,
										tenantId: organizationId,
									})
								).link
							}
						/>

						<div className="flex flex-col gap-2">
							<h3 className="font-medium text-xs">
								Mensagem no grupo de avisos
							</h3>
							{!comunidade.grupoAvisosJid && (
								<p className="text-[11px] text-muted-foreground">
									O grupo de avisos ainda não foi identificado na cópia local;
									ao enviar, o sistema tenta descobrir no WhatsApp e avisa se
									não conseguir (nunca envia para o lugar errado).
								</p>
							)}
							<Textarea
								className="text-xs"
								value={aviso}
								maxLength={4096}
								onChange={(event) => setAviso(event.target.value)}
								placeholder="Escreva o aviso para toda a comunidade..."
							/>
							<Button
								size="sm"
								className="h-8 self-start text-xs"
								disabled={enviarAvisos.isPending || !aviso.trim()}
								onClick={() =>
									enviarAvisos.mutate({
										communityId,
										tenantId: organizationId,
										texto: aviso.trim(),
									})
								}
							>
								<Megaphone className="size-3.5" /> Enviar aos avisos
							</Button>
						</div>

						<div className="flex flex-col gap-2">
							<h3 className="font-medium text-xs">
								Subgrupos ({comunidade.subgrupos.length})
							</h3>
							{comunidade.subgrupos.length === 0 ? (
								<p className="text-[11px] text-muted-foreground">
									Nenhum subgrupo na cópia local. Sincronize ou crie um abaixo.
								</p>
							) : (
								<div className="flex flex-col rounded-md border">
									{comunidade.subgrupos.map((sub) => (
										<div
											key={sub.id}
											className="flex flex-wrap items-center gap-2 border-b px-2 py-1.5 last:border-b-0"
										>
											<div className="min-w-0 flex-1">
												<p className="truncate text-xs">{sub.nome}</p>
												<p className="text-[10px] text-muted-foreground">
													{sub.totalParticipantes ?? "?"} participante(s)
												</p>
											</div>
											{sub.ehGrupoAvisos && (
												<Badge className="text-[10px]">Grupo de avisos</Badge>
											)}
											{!sub.ehGrupoAvisos && (
												<Button
													size="sm"
													variant="ghost"
													className="h-7 text-[11px]"
													disabled={desvincular.isPending}
													onClick={() => {
														if (
															window.confirm(
																`Desvincular "${sub.nome}" da comunidade? O grupo continua existindo fora dela.`,
															)
														) {
															desvincular.mutate({
																communityId,
																tenantId: organizationId,
																grupoJid: sub.grupoJid,
															});
														}
													}}
												>
													Desvincular
												</Button>
											)}
										</div>
									))}
								</div>
							)}
							<div className="flex flex-col gap-2 rounded-md border p-3">
								<h4 className="font-medium text-xs">Criar subgrupo novo</h4>
								<Input
									className="h-8 text-xs"
									placeholder="Nome do subgrupo"
									value={subNome}
									maxLength={100}
									onChange={(event) => setSubNome(event.target.value)}
								/>
								<SeletorParticipantes
									deviceId={deviceId}
									selecionados={subParticipantes}
									onChange={setSubParticipantes}
								/>
								<Button
									size="sm"
									className="h-8 self-start text-xs"
									disabled={criarSubgrupo.isPending || !subNome.trim()}
									onClick={() =>
										criarSubgrupo.mutate({
											communityId,
											tenantId: organizationId,
											nome: subNome.trim(),
											participantes: subParticipantes,
										})
									}
								>
									<Plus className="size-3.5" /> Criar subgrupo
								</Button>
							</div>
							<div className="flex flex-wrap gap-2">
								<NativeSelect
									aria-label="Grupo existente para vincular"
									className="h-8 min-w-52 flex-1 text-xs"
									value={grupoVincular}
									onChange={(event) => setGrupoVincular(event.target.value)}
								>
									<NativeSelectOption value="">
										Vincular grupo existente deste dispositivo...
									</NativeSelectOption>
									{gruposVinculaveis.map((grupo) => (
										<NativeSelectOption key={grupo.id} value={grupo.id}>
											{grupo.subject}
										</NativeSelectOption>
									))}
								</NativeSelect>
								<Button
									size="sm"
									variant="outline"
									className="h-8 text-xs"
									disabled={vincular.isPending || !grupoVincular}
									onClick={() =>
										vincular.mutate({
											communityId,
											tenantId: organizationId,
											groupId: grupoVincular,
										})
									}
								>
									Vincular grupo
								</Button>
							</div>
						</div>

						<div className="flex flex-col gap-2">
							<h3 className="font-medium text-xs">
								Participantes da comunidade ({comunidade.participantes.length})
							</h3>
							<ListaParticipantes
								participantes={comunidade.participantes.map((p) => ({
									jid: p.jid,
									nome: p.nome,
									telefone: p.jid.endsWith("@s.whatsapp.net")
										? p.jid.split("@")[0]
										: null,
									papel: p.papel,
								}))}
								pendente={participantesMut.isPending}
								onAcao={(jid, acao) =>
									participantesMut.mutate({
										communityId,
										tenantId: organizationId,
										participantes: [jid],
										acao,
									})
								}
							/>
							<SeletorParticipantes
								deviceId={deviceId}
								selecionados={novos}
								onChange={setNovos}
							/>
							<Button
								size="sm"
								className="h-8 self-start text-xs"
								disabled={participantesMut.isPending || novos.length === 0}
								onClick={() =>
									participantesMut.mutate({
										communityId,
										tenantId: organizationId,
										participantes: novos,
										acao: "adicionar",
									})
								}
							>
								<UserPlus className="size-3.5" /> Adicionar à comunidade
							</Button>
						</div>
					</div>
				) : null}
			</DialogContent>
		</Dialog>
	);
}
