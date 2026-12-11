import { describe, expect, test } from "bun:test";
import { evaluateInstagramSendGuard, INSTAGRAM_DM_HOURLY_LIMIT } from "./guard";
import { isPauseActive, pauseRemainingLabel } from "./pause";
import {
	defaultInstagramSettings,
	matchOptWord,
	normalizeIceBreakers,
	normalizeMenuItems,
	normalizeOptWords,
	validateIceBreakers,
	validateMenuItems,
} from "./settings";

describe("opt-in/opt-out configuráveis", () => {
	test("palavras padrão continuam valendo sem configuração", () => {
		expect(matchOptWord("parar", null)).toBe("opt_out");
		expect(matchOptWord("Começar", null)).toBe("opt_in");
		expect(matchOptWord("quero parar de receber", null)).toBeNull();
	});

	test("palavras próprias somam às padrão", () => {
		const settings = {
			...defaultInstagramSettings("conta-1"),
			optOutWords: ["não quero mais"],
			optInWords: ["pode mandar"],
		};
		expect(matchOptWord("Não quero mais", settings)).toBe("opt_out");
		expect(matchOptWord("pode mandar", settings)).toBe("opt_in");
		expect(matchOptWord("sair", settings)).toBe("opt_out");
	});

	test("desligar as padrão deixa só as configuradas", () => {
		const settings = {
			...defaultInstagramSettings("conta-1"),
			useDefaultOptWords: false,
			optOutWords: ["encerrar"],
			optInWords: [],
		};
		expect(matchOptWord("parar", settings)).toBeNull();
		expect(matchOptWord("encerrar", settings)).toBe("opt_out");
	});

	test("normalizeOptWords deduplica sem acento/caixa e limita", () => {
		expect(normalizeOptWords([" Parar ", "parar", "", "sair"])).toEqual([
			"Parar",
			"sair",
		]);
		expect(normalizeOptWords("não é lista")).toEqual([]);
	});
});

describe("menu persistente e ice breakers", () => {
	test("menu descarta item inválido e limita a 5", () => {
		const items = normalizeMenuItems([
			{ title: "Catálogo", type: "postback", payload: "menu_catalogo" },
			{ title: "Site", type: "web_url", url: "https://exemplo.com" },
			{ title: "Sem payload", type: "postback", payload: "" },
			{ title: "Link ruim", type: "web_url", url: "ftp://exemplo.com" },
			{ title: "", type: "postback", payload: "x" },
		]);
		expect(items).toHaveLength(2);
		expect(validateMenuItems(items)).toBeNull();
		expect(validateMenuItems([])).toContain("pelo menos um item");
	});

	test("ice breakers limitam a 4 (limite da Meta)", () => {
		const items = normalizeIceBreakers(
			Array.from({ length: 6 }, (_, index) => ({
				question: `Pergunta ${index + 1}?`,
				payload: `ice_${index + 1}`,
			})),
		);
		expect(items).toHaveLength(4);
		expect(validateIceBreakers(items)).toBeNull();
		expect(validateIceBreakers([])).toContain("pelo menos uma pergunta");
	});
});

describe("pausa humana", () => {
	test("sem prazo é ativa; vencida não; futura sim", () => {
		const now = new Date("2026-12-11T12:00:00Z");
		expect(isPauseActive(null, now)).toBe(false);
		expect(isPauseActive({ pausedUntil: null }, now)).toBe(true);
		expect(
			isPauseActive({ pausedUntil: new Date("2026-12-11T11:00:00Z") }, now),
		).toBe(false);
		expect(
			isPauseActive({ pausedUntil: new Date("2026-12-12T12:00:00Z") }, now),
		).toBe(true);
		expect(pauseRemainingLabel({ pausedUntil: null }, now)).toContain(
			"sem prazo",
		);
	});
});

describe("proteções de envio (janela de 24h e teto de 200/hora)", () => {
	const now = new Date("2026-12-11T12:00:00Z");
	const base = {
		kind: "automacao" as const,
		outboundLastHour: 0,
		optOut: false,
		now,
	};

	test("dentro da janela e abaixo do teto: permitido", () => {
		const decision = evaluateInstagramSendGuard({
			...base,
			lastInboundAt: new Date("2026-12-11T11:00:00Z"),
		});
		expect(decision.allowed).toBe(true);
	});

	test("fora da janela de 24h: bloqueado", () => {
		const decision = evaluateInstagramSendGuard({
			...base,
			lastInboundAt: new Date("2026-12-10T11:59:00Z"),
		});
		expect(decision.allowed).toBe(false);
		if (!decision.allowed) expect(decision.code).toBe("janela_24h");
	});

	test("sem interação anterior: bloqueado; resposta privada é isenta", () => {
		expect(
			evaluateInstagramSendGuard({ ...base, lastInboundAt: null }).allowed,
		).toBe(false);
		expect(
			evaluateInstagramSendGuard({
				...base,
				lastInboundAt: null,
				privateReply: true,
			}).allowed,
		).toBe(true);
	});

	test("teto de 200 DMs/hora bloqueia inclusive resposta privada", () => {
		const decision = evaluateInstagramSendGuard({
			...base,
			lastInboundAt: now,
			outboundLastHour: INSTAGRAM_DM_HOURLY_LIMIT,
			privateReply: true,
		});
		expect(decision.allowed).toBe(false);
		if (!decision.allowed) expect(decision.code).toBe("limite_hora");
	});

	test("opt-out bloqueia automação, mas não resposta manual nem sistema", () => {
		expect(
			evaluateInstagramSendGuard({
				...base,
				lastInboundAt: now,
				optOut: true,
			}).allowed,
		).toBe(false);
		expect(
			evaluateInstagramSendGuard({
				...base,
				kind: "manual",
				lastInboundAt: now,
				optOut: true,
			}).allowed,
		).toBe(true);
		expect(
			evaluateInstagramSendGuard({
				...base,
				kind: "sistema",
				lastInboundAt: now,
				optOut: true,
			}).allowed,
		).toBe(true);
	});
});
