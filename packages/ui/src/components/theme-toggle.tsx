"use client";

import { Button } from "@whatsapp-flow/ui/components/button";
import { cn } from "@whatsapp-flow/ui/lib/utils";
import { Moon, Sun } from "lucide-react";
import * as React from "react";

/**
 * Tema claro/escuro sem dependência externa.
 * - Persistência: localStorage `crm-tema` = "claro" | "escuro"
 *   (sem valor salvo, o padrão continua sendo o escuro).
 * - Sem flash: o script bloqueante no <head> (routes/__root.tsx) lê a
 *   mesma chave e aplica a classe `dark` antes da pintura.
 * - Sincroniza instâncias/abas via evento próprio + evento `storage`.
 */
export const TEMA_STORAGE_KEY = "crm-tema";
const TEMA_EVENTO = "crm-tema-alterado";

export type Tema = "claro" | "escuro";

function temaAtual(): Tema {
	if (typeof document === "undefined") return "escuro";
	return document.documentElement.classList.contains("dark")
		? "escuro"
		: "claro";
}

export function aplicarTema(tema: Tema) {
	const raiz = document.documentElement;
	raiz.classList.toggle("dark", tema === "escuro");
	raiz.style.colorScheme = tema === "escuro" ? "dark" : "light";
	try {
		window.localStorage.setItem(TEMA_STORAGE_KEY, tema);
	} catch {
		// Sem localStorage (modo privado etc.): tema vale só nesta sessão.
	}
	window.dispatchEvent(new CustomEvent(TEMA_EVENTO, { detail: tema }));
}

export function useTema() {
	const [tema, setTema] = React.useState<Tema>("escuro");

	React.useEffect(() => {
		setTema(temaAtual());
		const aoMudar = () => setTema(temaAtual());
		window.addEventListener(TEMA_EVENTO, aoMudar);
		window.addEventListener("storage", aoMudar);
		return () => {
			window.removeEventListener(TEMA_EVENTO, aoMudar);
			window.removeEventListener("storage", aoMudar);
		};
	}, []);

	const alternar = React.useCallback(() => {
		aplicarTema(temaAtual() === "escuro" ? "claro" : "escuro");
	}, []);

	return { tema, alternar };
}

export function ThemeToggle({
	className,
	labelClassName,
}: {
	className?: string;
	labelClassName?: string;
}) {
	const { tema, alternar } = useTema();
	const rotulo = tema === "escuro" ? "Tema claro" : "Tema escuro";

	return (
		<Button
			type="button"
			variant="ghost"
			size="sm"
			onClick={alternar}
			aria-label={`Alternar para ${rotulo.toLowerCase()}`}
			title={rotulo}
			className={cn("justify-start gap-2", className)}
		>
			{tema === "escuro" ? (
				<Sun className="size-4" />
			) : (
				<Moon className="size-4" />
			)}
			<span className={labelClassName}>{rotulo}</span>
		</Button>
	);
}
