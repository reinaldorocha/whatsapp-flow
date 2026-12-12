import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@whatsapp-flow/ui/components/dialog";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Switch } from "@whatsapp-flow/ui/components/switch";
import { Textarea } from "@whatsapp-flow/ui/components/textarea";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTRPC } from "@/utils/trpc";

/**
 * Boas-vindas + moderação básica de um grupo (tela de Grupos).
 * Mensagens aceitam {{participante_nome}}, {{participante_telefone}}
 * e {{grupo_nome}}. Apagar/remover só funciona se o número conectado
 * for admin do grupo; sem admin, a ação é registrada e avisada.
 */

type FormState = {
	welcomeEnabled: boolean;
	welcomeGroupMessage: string;
	welcomeDmMessage: string;
	moderationEnabled: boolean;
	blockLinks: boolean;
	forbiddenWords: string;
	warnInGroup: boolean;
	warnMessage: string;
	removeRepeatOffender: boolean;
	repeatThreshold: number;
};

const emptyForm: FormState = {
	welcomeEnabled: false,
	welcomeGroupMessage: "",
	welcomeDmMessage: "",
	moderationEnabled: false,
	blockLinks: true,
	forbiddenWords: "",
	warnInGroup: true,
	warnMessage: "",
	removeRepeatOffender: false,
	repeatThreshold: 3,
};

const actionLabel: Record<string, string> = {
	apagada: "Mensagem apagada",
	sem_admin: "Não apagada (sem admin)",
	avisada: "Aviso enviado no grupo",
	removido: "Participante removido",
	erro: "Erro",
};

const reasonLabel: Record<string, string> = {
	link: "link",
	palavra_proibida: "palavra proibida",
};

function Toggle({
	label,
	hint,
	checked,
	onChange,
}: {
	label: string;
	hint?: string;
	checked: boolean;
	onChange: (value: boolean) => void;
}) {
	return (
		<div className="flex items-start justify-between gap-3">
			<span className="flex flex-col">
				<span className="font-medium text-xs">{label}</span>
				{hint && (
					<span className="text-[10px] text-muted-foreground">{hint}</span>
				)}
			</span>
			<Switch aria-label={label} checked={checked} onCheckedChange={onChange} />
		</div>
	);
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
			<span className="font-medium text-xs">{label}</span>
			{children}
		</label>
	);
}

export function GrupoAutomacaoDialog({
	group,
	open,
	onOpenChange,
}: {
	group: { id: string; subject: string } | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const [form, setForm] = useState<FormState>(emptyForm);
	const settingsQuery = useQuery({
		...trpc.group.automationSettings.queryOptions({
			groupId: group?.id ?? "",
		}),
		enabled: open && Boolean(group),
	});
	const logsQuery = useQuery({
		...trpc.group.moderationLogs.queryOptions({
			groupId: group?.id ?? "",
			limit: 30,
		}),
		enabled: open && Boolean(group),
	});

	useEffect(() => {
		if (!open) return;
		const s = settingsQuery.data;
		setForm(
			s
				? {
						welcomeEnabled: s.welcomeEnabled,
						welcomeGroupMessage: s.welcomeGroupMessage ?? "",
						welcomeDmMessage: s.welcomeDmMessage ?? "",
						moderationEnabled: s.moderationEnabled,
						blockLinks: s.blockLinks,
						forbiddenWords: (s.forbiddenWords ?? []).join(", "),
						warnInGroup: s.warnInGroup,
						warnMessage: s.warnMessage ?? "",
						removeRepeatOffender: s.removeRepeatOffender,
						repeatThreshold: s.repeatThreshold,
					}
				: emptyForm,
		);
	}, [open, settingsQuery.data]);

	const saveMut = useMutation(
		trpc.group.saveAutomationSettings.mutationOptions({
			onSuccess: async () => {
				toast.success("Automação do grupo salva");
				await queryClient.invalidateQueries({
					queryKey: trpc.group.automationSettings.queryKey({
						groupId: group?.id ?? "",
					}),
				});
				onOpenChange(false);
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
		setForm((current) => ({ ...current, [key]: value }));

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>Boas-vindas e moderação</DialogTitle>
					<DialogDescription>
						{group?.subject}. Variáveis: {"{{participante_nome}}"},{" "}
						{"{{participante_telefone}}"} e {"{{grupo_nome}}"}. Para automações
						mais completas, use os gatilhos de grupo no editor de fluxos (se os
						dois estiverem ligados, os dois disparam).
					</DialogDescription>
				</DialogHeader>

				<div className="flex flex-col gap-4">
					<section className="flex flex-col gap-3 rounded-md border p-3">
						<Toggle
							label="Boas-vindas a novo participante"
							hint="Dispara quando alguém entra no grupo."
							checked={form.welcomeEnabled}
							onChange={(value) => set("welcomeEnabled", value)}
						/>
						{form.welcomeEnabled && (
							<>
								<Field label="Mensagem no grupo (vazio = não envia)">
									<Textarea
										className="min-h-16 text-xs"
										placeholder="Bem-vindo(a), {{participante_nome}}, ao {{grupo_nome}}!"
										value={form.welcomeGroupMessage}
										onChange={(e) => set("welcomeGroupMessage", e.target.value)}
									/>
								</Field>
								<Field label="Mensagem privada ao novo participante (vazio = não envia)">
									<Textarea
										className="min-h-16 text-xs"
										placeholder="Oi {{participante_nome}}! Qualquer dúvida, chama aqui."
										value={form.welcomeDmMessage}
										onChange={(e) => set("welcomeDmMessage", e.target.value)}
									/>
								</Field>
							</>
						)}
					</section>

					<section className="flex flex-col gap-3 rounded-md border p-3">
						<Toggle
							label="Moderação básica"
							hint="Apaga mensagem com link e/ou palavra proibida. Só apaga se o número conectado for admin do grupo; sem admin, registra e avisa. Admins do grupo não são moderados."
							checked={form.moderationEnabled}
							onChange={(value) => set("moderationEnabled", value)}
						/>
						{form.moderationEnabled && (
							<>
								<Toggle
									label="Apagar mensagens com link"
									checked={form.blockLinks}
									onChange={(value) => set("blockLinks", value)}
								/>
								<Field label="Palavras proibidas (separadas por vírgula)">
									<Input
										className="h-8 text-xs"
										placeholder="golpe, spam, aposta"
										value={form.forbiddenWords}
										onChange={(e) => set("forbiddenWords", e.target.value)}
									/>
								</Field>
								<Toggle
									label="Avisar no grupo ao moderar"
									checked={form.warnInGroup}
									onChange={(value) => set("warnInGroup", value)}
								/>
								{form.warnInGroup && (
									<Field label="Texto do aviso (vazio = texto padrão)">
										<Textarea
											className="min-h-16 text-xs"
											placeholder="{{participante_nome}}, sua mensagem foi removida por violar as regras do grupo."
											value={form.warnMessage}
											onChange={(e) => set("warnMessage", e.target.value)}
										/>
									</Field>
								)}
								<Toggle
									label="Remover participante reincidente"
									hint="Desligado por padrão. Remove quem atingir o limite de infrações (exige admin)."
									checked={form.removeRepeatOffender}
									onChange={(value) => set("removeRepeatOffender", value)}
								/>
								{form.removeRepeatOffender && (
									<Field label="Remover após quantas infrações">
										<Input
											className="h-8 w-24 text-xs"
											type="number"
											min={2}
											max={20}
											value={form.repeatThreshold}
											onChange={(e) =>
												set(
													"repeatThreshold",
													Math.min(
														20,
														Math.max(2, Number(e.target.value) || 3),
													),
												)
											}
										/>
									</Field>
								)}
							</>
						)}
					</section>

					<section className="flex flex-col gap-2">
						<h4 className="font-semibold text-xs">Registro de moderação</h4>
						{logsQuery.isLoading ? (
							<p className="text-[10px] text-muted-foreground">
								Carregando registro...
							</p>
						) : (logsQuery.data ?? []).length === 0 ? (
							<p className="text-[10px] text-muted-foreground">
								Nenhuma ação de moderação registrada neste grupo ainda.
							</p>
						) : (
							<ul className="flex flex-col gap-1">
								{(logsQuery.data ?? []).map((log) => (
									<li
										key={log.id}
										className="rounded-md border px-2 py-1.5 text-[11px]"
									>
										<span className="font-medium">
											{actionLabel[log.action] ?? log.action}
										</span>{" "}
										· {reasonLabel[log.reason] ?? log.reason}
										{log.matched ? ` (${log.matched})` : ""} ·{" "}
										{log.participantName ||
											log.participantNumber ||
											log.participantJid ||
											"participante"}{" "}
										· {new Date(log.createdAt).toLocaleString("pt-BR")}
										{log.detail && (
											<span className="block text-muted-foreground">
												{log.detail}
											</span>
										)}
									</li>
								))}
							</ul>
						)}
					</section>
				</div>

				<DialogFooter>
					<Button
						type="button"
						variant="outline"
						onClick={() => onOpenChange(false)}
					>
						Cancelar
					</Button>
					<Button
						type="button"
						disabled={!group || saveMut.isPending || settingsQuery.isLoading}
						onClick={() => {
							if (!group) return;
							saveMut.mutate({
								groupId: group.id,
								welcomeEnabled: form.welcomeEnabled,
								welcomeGroupMessage: form.welcomeGroupMessage || null,
								welcomeDmMessage: form.welcomeDmMessage || null,
								moderationEnabled: form.moderationEnabled,
								blockLinks: form.blockLinks,
								forbiddenWords: form.forbiddenWords
									.split(/[,;\n]/)
									.map((word) => word.trim())
									.filter(Boolean),
								warnInGroup: form.warnInGroup,
								warnMessage: form.warnMessage || null,
								removeRepeatOffender: form.removeRepeatOffender,
								repeatThreshold: form.repeatThreshold,
							});
						}}
					>
						{saveMut.isPending ? "Salvando..." : "Salvar"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
