import { Checkbox } from "@whatsapp-flow/ui/components/checkbox";
import { Input } from "@whatsapp-flow/ui/components/input";
import { Label } from "@whatsapp-flow/ui/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@whatsapp-flow/ui/components/select";
import type { ReactNode } from "react";

/**
 * Controles de formulário no padrão do sistema (packages/ui), para as
 * telas de Campanhas e Instagram não usarem select/checkbox nativos
 * destoando do restante. Inclui o campo de data/hora brasileiro
 * (dd/mm/aaaa hh:mm) com máscara e conversão para Date.
 */

export function Campo({
	label,
	htmlFor,
	hint,
	children,
	className,
}: {
	label: string;
	htmlFor?: string;
	hint?: string;
	children: ReactNode;
	className?: string;
}) {
	return (
		<div className={`flex min-w-0 flex-col gap-1 ${className ?? ""}`}>
			<Label htmlFor={htmlFor} className="text-xs">
				{label}
			</Label>
			{children}
			{hint ? (
				<span className="text-[11px] text-muted-foreground">{hint}</span>
			) : null}
		</div>
	);
}

export type OpcaoSelecao = { value: string; label: string };

export function Selecao({
	id,
	value,
	onChange,
	options,
	placeholder = "Selecione…",
	disabled,
	className,
	ariaLabel,
}: {
	id?: string;
	value: string;
	onChange: (value: string) => void;
	options: OpcaoSelecao[];
	placeholder?: string;
	disabled?: boolean;
	className?: string;
	ariaLabel?: string;
}) {
	return (
		<Select
			items={Object.fromEntries(
				options.map((option) => [option.value, option.label]),
			)}
			value={value === "" ? null : value}
			onValueChange={(next) => onChange(next ?? "")}
			disabled={disabled}
		>
			<SelectTrigger
				id={id}
				aria-label={ariaLabel}
				className={`w-full min-w-0 ${className ?? ""}`}
			>
				<SelectValue placeholder={placeholder} />
			</SelectTrigger>
			<SelectContent>
				{options.map((option) => (
					<SelectItem key={option.value} value={option.value}>
						{option.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

export function CaixaSelecao({
	checked,
	onChange,
	children,
	className,
	disabled,
}: {
	checked: boolean;
	onChange: (checked: boolean) => void;
	children: ReactNode;
	className?: string;
	disabled?: boolean;
}) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: o Checkbox do Base UI é o controle associado ao label
		<label
			className={`flex cursor-pointer items-start gap-2 text-xs ${className ?? ""}`}
		>
			<Checkbox
				className="mt-0.5"
				checked={checked}
				disabled={disabled}
				onCheckedChange={(next) => onChange(next === true)}
			/>
			<span className="min-w-0">{children}</span>
		</label>
	);
}

/** Máscara dd/mm/aaaa hh:mm aplicada enquanto digita. */
export function mascararDataHoraBr(texto: string): string {
	const digitos = texto.replace(/\D/g, "").slice(0, 12);
	const partes = [
		digitos.slice(0, 2),
		digitos.slice(2, 4),
		digitos.slice(4, 8),
		digitos.slice(8, 10),
		digitos.slice(10, 12),
	].filter((parte) => parte.length > 0);
	if (partes.length === 0) return "";
	let resultado = partes[0] ?? "";
	if (partes.length > 1) resultado += `/${partes[1]}`;
	if (partes.length > 2) resultado += `/${partes[2]}`;
	if (partes.length > 3) resultado += ` ${partes[3]}`;
	if (partes.length > 4) resultado += `:${partes[4]}`;
	return resultado;
}

/**
 * Converte "dd/mm/aaaa hh:mm" (horário local do navegador) para Date.
 * Retorna null se incompleto ou se a data não existe (ex.: 31/02).
 */
export function interpretarDataHoraBr(texto: string): Date | null {
	const match = texto
		.trim()
		.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?$/);
	if (!match) return null;
	const [, dia, mes, ano, hora = "0", minuto = "0"] = match;
	const data = new Date(
		Number(ano),
		Number(mes) - 1,
		Number(dia),
		Number(hora),
		Number(minuto),
		0,
		0,
	);
	if (
		data.getFullYear() !== Number(ano) ||
		data.getMonth() !== Number(mes) - 1 ||
		data.getDate() !== Number(dia) ||
		data.getHours() !== Number(hora) ||
		data.getMinutes() !== Number(minuto)
	) {
		return null;
	}
	return data;
}

export function formatarDataHoraBr(data: Date): string {
	const dois = (valor: number) => String(valor).padStart(2, "0");
	return `${dois(data.getDate())}/${dois(data.getMonth() + 1)}/${data.getFullYear()} ${dois(data.getHours())}:${dois(data.getMinutes())}`;
}

export function CampoDataHoraBr({
	id,
	value,
	onChange,
	placeholder = "dd/mm/aaaa hh:mm",
	className,
	disabled,
}: {
	id?: string;
	/** Texto mascarado dd/mm/aaaa hh:mm (vazio = sem data). */
	value: string;
	onChange: (value: string) => void;
	placeholder?: string;
	className?: string;
	disabled?: boolean;
}) {
	const invalido = value.trim() !== "" && !interpretarDataHoraBr(value);
	return (
		<div className="flex min-w-0 flex-col gap-1">
			<Input
				id={id}
				inputMode="numeric"
				autoComplete="off"
				placeholder={placeholder}
				value={value}
				disabled={disabled}
				aria-invalid={invalido || undefined}
				onChange={(event) => onChange(mascararDataHoraBr(event.target.value))}
				className={className}
			/>
			<span className="text-[11px] text-muted-foreground">
				{invalido
					? "Data/hora inválida — use dd/mm/aaaa hh:mm."
					: "Formato brasileiro: dd/mm/aaaa hh:mm (horário local)."}
			</span>
		</div>
	);
}
