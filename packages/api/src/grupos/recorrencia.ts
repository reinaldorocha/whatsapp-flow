/**
 * Recorrência de mensagens para grupos — lógica pura e testável.
 *
 * Fuso horário EXPLÍCITO por agendamento (padrão da tela:
 * America/Fortaleza). O horário configurado ("HH:MM") é sempre horário
 * local nesse fuso; `nextRunAt` gravado/enfileirado é o instante UTC
 * correspondente. A conversão usa `Intl.DateTimeFormat` (sem dependência
 * nova) e trata virada de semana/mês e fusos com horário de verão.
 */

export const FUSO_PADRAO = "America/Fortaleza";

export type FrequenciaAgendamento = "avulso" | "diario" | "semanal" | "mensal";

export type RegraRecorrencia = {
	frequency: FrequenciaAgendamento;
	/** "HH:MM" local no fuso (recorrente). */
	timeOfDay?: string | null;
	/** 0=domingo .. 6=sábado (semanal). */
	weekDays?: number[] | null;
	/** 1..31 (mensal; meses curtos usam o último dia do mês). */
	monthDay?: number | null;
	timezone?: string | null;
	/** Instante do envio avulso. */
	scheduledAt?: Date | null;
	/** Fim opcional da recorrência (inclusive). */
	endsAt?: Date | null;
};

export function fusoValido(timezone: string): boolean {
	try {
		new Intl.DateTimeFormat("pt-BR", { timeZone: timezone });
		return true;
	} catch {
		return false;
	}
}

/** Valida a regra; retorna mensagem em pt-BR ou null se estiver ok. */
export function validarRegraRecorrencia(
	regra: RegraRecorrencia,
	agora: Date = new Date(),
): string | null {
	const timezone = regra.timezone?.trim() || FUSO_PADRAO;
	if (!fusoValido(timezone)) {
		return `Fuso horário inválido: ${timezone} (use um fuso IANA, ex.: America/Fortaleza)`;
	}
	if (regra.frequency === "avulso") {
		if (!regra.scheduledAt) {
			return "Agendamento avulso precisa de data e hora";
		}
		if (regra.scheduledAt.getTime() <= agora.getTime()) {
			return "A data/hora do agendamento avulso precisa ser no futuro";
		}
		return null;
	}
	if (!regra.timeOfDay || !/^([01]\d|2[0-3]):[0-5]\d$/.test(regra.timeOfDay)) {
		return "Informe o horário no formato HH:MM (ex.: 09:30)";
	}
	if (regra.frequency === "semanal") {
		const dias = regra.weekDays ?? [];
		if (
			dias.length === 0 ||
			dias.some((dia) => !Number.isInteger(dia) || dia < 0 || dia > 6)
		) {
			return "Agendamento semanal precisa de pelo menos um dia da semana";
		}
	}
	if (regra.frequency === "mensal") {
		const dia = regra.monthDay ?? 0;
		if (!Number.isInteger(dia) || dia < 1 || dia > 31) {
			return "Agendamento mensal precisa do dia do mês (1 a 31)";
		}
	}
	if (regra.endsAt && regra.endsAt.getTime() <= agora.getTime()) {
		return "A data de fim precisa ser no futuro";
	}
	return null;
}

type PartesLocais = {
	ano: number;
	mes: number; // 1..12
	dia: number;
	hora: number;
	minuto: number;
	segundo: number;
};

function partesLocais(instante: Date, timezone: string): PartesLocais {
	const partes = new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	}).formatToParts(instante);
	const valor = (tipo: string) =>
		Number(partes.find((parte) => parte.type === tipo)?.value ?? "0");
	return {
		ano: valor("year"),
		mes: valor("month"),
		dia: valor("day"),
		hora: valor("hour") % 24,
		minuto: valor("minute"),
		segundo: valor("second"),
	};
}

/**
 * Converte um horário de parede (ano/mês/dia HH:MM no fuso) para o
 * instante UTC. Itera duas vezes para acertar o offset mesmo perto de
 * transições de horário de verão.
 */
export function instanteLocalParaUtc(
	ano: number,
	mes: number,
	dia: number,
	hora: number,
	minuto: number,
	timezone: string,
): Date {
	const alvoComoUtc = Date.UTC(ano, mes - 1, dia, hora, minuto, 0);
	let candidato = alvoComoUtc;
	for (let tentativa = 0; tentativa < 3; tentativa += 1) {
		const locais = partesLocais(new Date(candidato), timezone);
		const locaisComoUtc = Date.UTC(
			locais.ano,
			locais.mes - 1,
			locais.dia,
			locais.hora,
			locais.minuto,
			locais.segundo,
		);
		const diferenca = alvoComoUtc - locaisComoUtc;
		if (diferenca === 0) break;
		candidato += diferenca;
	}
	return new Date(candidato);
}

function ultimoDiaDoMes(ano: number, mes: number): number {
	return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

/**
 * Próxima execução ESTRITAMENTE depois de `depoisDe`, ou null quando a
 * regra acabou (avulso já passou / passou do `endsAt`).
 */
export function proximaExecucao(
	regra: RegraRecorrencia,
	depoisDe: Date,
): Date | null {
	if (regra.frequency === "avulso") {
		if (!regra.scheduledAt) return null;
		if (regra.scheduledAt.getTime() <= depoisDe.getTime()) return null;
		if (regra.endsAt && regra.scheduledAt.getTime() > regra.endsAt.getTime()) {
			return null;
		}
		return new Date(regra.scheduledAt.getTime());
	}
	const timezone = regra.timezone?.trim() || FUSO_PADRAO;
	const [hora, minuto] = (regra.timeOfDay ?? "09:00")
		.split(":")
		.map((parte) => Number(parte));
	const inicio = partesLocais(depoisDe, timezone);
	// Varre dia a dia a partir da data local de `depoisDe` (no máximo
	// ~13 meses, suficiente para mensal virar o ano).
	for (let deslocamento = 0; deslocamento <= 400; deslocamento += 1) {
		const dataUtc = new Date(
			Date.UTC(inicio.ano, inicio.mes - 1, inicio.dia + deslocamento),
		);
		const ano = dataUtc.getUTCFullYear();
		const mes = dataUtc.getUTCMonth() + 1;
		const dia = dataUtc.getUTCDate();
		const diaSemana = dataUtc.getUTCDay();
		if (regra.frequency === "semanal") {
			if (!(regra.weekDays ?? []).includes(diaSemana)) continue;
		}
		if (regra.frequency === "mensal") {
			const diaAlvo = Math.min(regra.monthDay ?? 1, ultimoDiaDoMes(ano, mes));
			if (dia !== diaAlvo) continue;
		}
		const candidato = instanteLocalParaUtc(
			ano,
			mes,
			dia,
			hora ?? 9,
			minuto ?? 0,
			timezone,
		);
		if (candidato.getTime() <= depoisDe.getTime()) continue;
		if (regra.endsAt && candidato.getTime() > regra.endsAt.getTime()) {
			return null;
		}
		return candidato;
	}
	return null;
}

/** Próximas N execuções (prévia na tela). */
export function proximasExecucoes(
	regra: RegraRecorrencia,
	depoisDe: Date,
	quantidade = 3,
): Date[] {
	const resultado: Date[] = [];
	let cursor = depoisDe;
	for (let indice = 0; indice < quantidade; indice += 1) {
		const proxima = proximaExecucao(regra, cursor);
		if (!proxima) break;
		resultado.push(proxima);
		cursor = proxima;
	}
	return resultado;
}

const DIAS_SEMANA = [
	"domingo",
	"segunda-feira",
	"terça-feira",
	"quarta-feira",
	"quinta-feira",
	"sexta-feira",
	"sábado",
];

/** Descrição legível da regra em pt-BR (lista e revisão). */
export function descreverRecorrencia(regra: RegraRecorrencia): string {
	const timezone = regra.timezone?.trim() || FUSO_PADRAO;
	if (regra.frequency === "avulso") {
		return regra.scheduledAt
			? `Uma vez, em ${regra.scheduledAt.toLocaleString("pt-BR", { timeZone: timezone })} (${timezone})`
			: "Uma vez (sem data definida)";
	}
	const horario = `${regra.timeOfDay ?? "09:00"} (${timezone})`;
	if (regra.frequency === "diario") return `Todos os dias às ${horario}`;
	if (regra.frequency === "semanal") {
		const dias = [...new Set(regra.weekDays ?? [])]
			.sort((a, b) => a - b)
			.map((dia) => DIAS_SEMANA[dia])
			.join(", ");
		return `Toda semana (${dias || "sem dia definido"}) às ${horario}`;
	}
	return `Todo mês, no dia ${regra.monthDay ?? 1}, às ${horario}`;
}
