import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@whatsapp-flow/ui/components/badge";
import { Button } from "@whatsapp-flow/ui/components/button";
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
import { PauseCircle, PlayCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useTRPC } from "@/utils/trpc";

/**
 * Pausa humana por contato (frente Instagram, item 2): botão + diálogo
 * reutilizável na tela de Contatos e na conversa. Enquanto pausado, o
 * motor não dispara automação para o contato em nenhum canal.
 */

const DURATIONS: Array<{ label: string; hours: number | null }> = [
	{ label: "1 hora", hours: 1 },
	{ label: "4 horas", hours: 4 },
	{ label: "24 horas", hours: 24 },
	{ label: "3 dias", hours: 72 },
	{ label: "7 dias", hours: 168 },
	{ label: "Sem prazo (até retomar)", hours: null },
];

export function pauseLabel(pausedUntil: string | Date | null): string {
	if (!pausedUntil) return "automação pausada sem prazo";
	return `automação pausada até ${new Date(pausedUntil).toLocaleString("pt-BR")}`;
}

export function PausaAutomacaoBotao({
	tenantId,
	contactId,
	compact = false,
}: {
	tenantId: string;
	contactId: string;
	compact?: boolean;
}) {
	const trpc = useTRPC();
	const [open, setOpen] = useState(false);
	const [hours, setHours] = useState<number | null>(24);
	const [reason, setReason] = useState("");
	const { data, refetch } = useQuery(
		trpc.contactPause.get.queryOptions({ tenantId, contactId }),
	);
	const pause = data?.pause ?? null;
	const setMut = useMutation(
		trpc.contactPause.set.mutationOptions({
			onSuccess: (result) => {
				toast.success(
					result.pause
						? "Automação pausada para este contato"
						: "Automação retomada para este contato",
				);
				setOpen(false);
				void refetch();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	return (
		<span className="inline-flex items-center gap-1">
			{pause && !compact ? (
				<Badge variant="outline" className="h-4 px-1 text-[9px]">
					{pauseLabel(pause.pausedUntil)}
				</Badge>
			) : null}
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogTrigger
					render={
						<Button
							variant={pause ? "secondary" : "ghost"}
							size="sm"
							className="h-7 gap-1 text-xs"
							title={
								pause
									? pauseLabel(pause.pausedUntil)
									: "Pausar automação deste contato"
							}
						/>
					}
				>
					{pause ? (
						<PlayCircle className="size-3.5" />
					) : (
						<PauseCircle className="size-3.5" />
					)}
					{compact ? null : pause ? "Pausado" : "Pausar"}
				</DialogTrigger>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Pausa humana do contato</DialogTitle>
						<DialogDescription>
							Enquanto pausado, nenhum fluxo dispara para este contato
							(WhatsApp, Instagram, lembretes agendados). A conversa continua
							registrada para você atender manualmente.
						</DialogDescription>
					</DialogHeader>
					{pause ? (
						<p className="text-xs">
							{pauseLabel(pause.pausedUntil)}
							{pause.reason ? ` · ${pause.reason}` : ""}
						</p>
					) : null}
					<div className="flex flex-col gap-3">
						<div className="flex flex-wrap gap-1">
							{DURATIONS.map((duration) => (
								<Button
									key={duration.label}
									size="sm"
									variant={hours === duration.hours ? "default" : "outline"}
									className="h-7 text-xs"
									onClick={() => setHours(duration.hours)}
								>
									{duration.label}
								</Button>
							))}
						</div>
						<Input
							placeholder="Motivo (opcional), ex.: atendimento humano"
							value={reason}
							onChange={(event) => setReason(event.target.value)}
							className="h-8 text-xs"
						/>
					</div>
					<DialogFooter>
						{pause ? (
							<Button
								variant="outline"
								size="sm"
								disabled={setMut.isPending}
								onClick={() => setMut.mutate({ tenantId, contactId, hours: 0 })}
							>
								Retomar agora
							</Button>
						) : null}
						<Button
							size="sm"
							disabled={setMut.isPending}
							onClick={() =>
								setMut.mutate({
									tenantId,
									contactId,
									hours,
									reason: reason.trim() || undefined,
								})
							}
						>
							{pause ? "Atualizar pausa" : "Pausar automação"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</span>
	);
}
