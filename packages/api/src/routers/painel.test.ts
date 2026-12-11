import { describe, expect, test } from "bun:test";
import type { PainelBruto, PainelStore } from "./painel";

process.env.DATABASE_URL ??=
	"postgres://usuario:senha@localhost:5432/crm_teste";
process.env.AUTH_SECRET ??= "x".repeat(32);
process.env.AUTH_URL ??= "http://localhost:3000";
process.env.CORS_ORIGIN ??= "http://localhost:3001";
process.env.META_WEBHOOK_VERIFY_TOKEN ??= "verify-token";
process.env.NODE_ENV = "test";

const { inicioDoDiaSaoPaulo, janelasDoPainel, montarPainel, obterIndicadores } =
	await import("./painel");

function brutoVazio(): PainelBruto {
	return {
		contatos: { total: 0, novosSeteDias: 0 },
		fluxos: { total: 0, ativos: 0, pausados: 0, rascunhos: 0 },
		mensagens: {
			whatsapp: { hoje: 0, seteDias: 0, recebidasHoje: 0 },
			instagram: { hoje: 0, seteDias: 0, recebidasHoje: 0 },
			email: { hoje: 0, seteDias: 0 },
		},
		execucoes: { hoje: 0, seteDias: 0, falhasSeteDias: 0 },
		pix: {
			temEventos: false,
			gerados: { hoje: 0, seteDias: 0 },
			pagos: { hoje: 0, seteDias: 0 },
			pendentesTrintaDias: 0,
			recuperadosSeteDias: 0,
			contatosComTagPendente: 0,
		},
		campanhasAtivas: [],
		canais: {
			whatsapp: [],
			instagram: [],
			smtp: { configurado: false, fonte: null, remetente: null },
			emailCampanhas: { configurado: false, remetente: null },
		},
		recentes: { execucoes: [], eventosGetfy: [] },
	};
}

describe("painel: janelas de tempo", () => {
	test("hoje começa à meia-noite de São Paulo (UTC-3)", () => {
		// 2026-12-11T15:00Z = 12:00 em São Paulo.
		const inicio = inicioDoDiaSaoPaulo(new Date("2026-12-11T15:00:00Z"));
		expect(inicio.toISOString()).toBe("2026-12-11T03:00:00.000Z");
	});

	test("madrugada em UTC ainda é o dia anterior em São Paulo", () => {
		// 2026-12-11T02:30Z = 2026-12-10 23:30 em São Paulo.
		const inicio = inicioDoDiaSaoPaulo(new Date("2026-12-11T02:30:00Z"));
		expect(inicio.toISOString()).toBe("2026-12-10T03:00:00.000Z");
	});

	test("7 e 30 dias incluem hoje", () => {
		const janelas = janelasDoPainel(new Date("2026-12-11T15:00:00Z"));
		expect(janelas.seteDias.toISOString()).toBe("2026-12-05T03:00:00.000Z");
		expect(janelas.trintaDias.toISOString()).toBe("2026-11-12T03:00:00.000Z");
	});
});

describe("painel: montarPainel", () => {
	test("soma mensagens dos canais e calcula progresso da campanha", () => {
		const bruto = brutoVazio();
		bruto.mensagens.whatsapp = { hoje: 10, seteDias: 70, recebidasHoje: 4 };
		bruto.mensagens.instagram = { hoje: 3, seteDias: 20, recebidasHoje: 9 };
		bruto.mensagens.email = { hoje: 2, seteDias: 15 };
		bruto.campanhasAtivas = [
			{
				id: "camp-1",
				nome: "Recuperação",
				canal: "whatsapp",
				status: "enviando",
				totalDestinatarios: 200,
				enviados: 90,
				erros: 10,
				pendentes: 100,
				agendadaPara: null,
			},
			{
				id: "camp-2",
				nome: "Agendada sem público",
				canal: "email",
				status: "agendada",
				totalDestinatarios: 0,
				enviados: 0,
				erros: 0,
				pendentes: 0,
				agendadaPara: new Date("2026-12-12T12:00:00Z"),
			},
		];

		const painel = montarPainel(bruto, new Date("2026-12-11T15:00:00Z"));
		expect(painel.mensagens.totalHoje).toBe(15);
		expect(painel.mensagens.totalSeteDias).toBe(105);
		// (90 enviados + 10 erros) / 200 = 50% processado.
		expect(painel.campanhasAtivas[0]?.progressoPercentual).toBe(50);
		// Sem destinatários, progresso é 0 (não inventa percentual).
		expect(painel.campanhasAtivas[1]?.progressoPercentual).toBe(0);
	});

	test("organização vazia devolve zeros e listas vazias (estado honesto)", () => {
		const painel = montarPainel(brutoVazio(), new Date());
		expect(painel.contatos.total).toBe(0);
		expect(painel.pix.temEventos).toBe(false);
		expect(painel.campanhasAtivas).toEqual([]);
		expect(painel.canais.smtp.configurado).toBe(false);
		expect(painel.recentes.execucoes).toEqual([]);
	});
});

describe("painel: obterIndicadores com store falso", () => {
	test("passa tenant e janelas certas para o store", async () => {
		const chamadas: Array<{ tenantId: string; hoje: string }> = [];
		const store: PainelStore = {
			async coletar(tenantId, janelas) {
				chamadas.push({ tenantId, hoje: janelas.hoje.toISOString() });
				const bruto = brutoVazio();
				bruto.contatos = { total: 42, novosSeteDias: 5 };
				bruto.pix.temEventos = true;
				bruto.pix.pendentesTrintaDias = 7;
				bruto.pix.recuperadosSeteDias = 3;
				return bruto;
			},
		};

		const painel = await obterIndicadores(
			store,
			"tenant-1",
			new Date("2026-12-11T15:00:00Z"),
		);
		expect(chamadas).toEqual([
			{ tenantId: "tenant-1", hoje: "2026-12-11T03:00:00.000Z" },
		]);
		expect(painel.contatos.total).toBe(42);
		expect(painel.pix.pendentesTrintaDias).toBe(7);
		expect(painel.pix.recuperadosSeteDias).toBe(3);
		expect(painel.geradoEm.toISOString()).toBe("2026-12-11T15:00:00.000Z");
	});
});
