import { describe, expect, test } from "bun:test";
import {
	type CsvImportStore,
	importContactsCsv,
	parseContactsCsv,
	parseTagsCell,
} from "./csv-import";

describe("parseContactsCsv", () => {
	test("ponto-e-vírgula, tags separadas por vírgula, telefone formatado", () => {
		const parsed = parseContactsCsv(
			[
				"nome;telefone;email;tags",
				"Maria Silva;(86) 99999-0000;maria@email.com;cliente-vip, pix-pendente",
				"João;+55 11 98888-7777;joao@email.com;lead",
			].join("\n"),
		);
		expect(parsed.totalLinhas).toBe(2);
		expect(parsed.rows).toHaveLength(2);
		expect(parsed.rows[0]?.telefone).toBe("5586999990000");
		expect(parsed.rows[0]?.tags).toEqual(["cliente-vip", "pix-pendente"]);
		expect(parsed.rows[1]?.telefone).toBe("5511988887777");
		expect(parsed.ignoradas).toHaveLength(0);
	});

	test("vírgula como separador, tags entre aspas separadas por ponto-e-vírgula", () => {
		const parsed = parseContactsCsv(
			[
				"nome,telefone,email,tags",
				'"Silva, Maria",86999990000,maria@email.com,"vip;pix-pendente"',
			].join("\r\n"),
		);
		expect(parsed.rows).toHaveLength(1);
		expect(parsed.rows[0]?.nome).toBe("Silva, Maria");
		expect(parsed.rows[0]?.telefone).toBe("5586999990000");
		expect(parsed.rows[0]?.tags).toEqual(["vip", "pix-pendente"]);
	});

	test("dedupe por telefone dentro do arquivo mescla nome, e-mail e tags", () => {
		const parsed = parseContactsCsv(
			[
				"nome;telefone;email;tags",
				";(86) 99999-0000;;vip",
				"Maria;5586999990000;maria@email.com;pix-pendente, vip",
			].join("\n"),
		);
		expect(parsed.rows).toHaveLength(1);
		expect(parsed.duplicadasNoArquivo).toBe(1);
		expect(parsed.rows[0]?.nome).toBe("Maria");
		expect(parsed.rows[0]?.email).toBe("maria@email.com");
		expect(parsed.rows[0]?.tags).toEqual(["vip", "pix-pendente"]);
	});

	test("linhas inválidas são ignoradas com motivo, sem derrubar o resto", () => {
		const parsed = parseContactsCsv(
			[
				"nome;telefone;email;tags",
				"Sem DDD;99999-0000;;",
				"Vazio;;;lead",
				"Email Ruim;(86) 98888-1111;nao-e-email;lead",
				"Ok;(86) 97777-2222;ok@email.com;",
			].join("\n"),
		);
		expect(parsed.rows.map((r) => r.nome)).toEqual(["Email Ruim", "Ok"]);
		// E-mail inválido: contato entra sem e-mail, linha registrada.
		expect(parsed.rows[0]?.email).toBeNull();
		expect(parsed.ignoradas).toHaveLength(3);
		expect(parsed.ignoradas[0]?.motivo).toContain("Telefone inválido");
		expect(parsed.ignoradas[2]?.motivo).toContain("E-mail inválido");
	});

	test("cabeçalho sem telefone e arquivo vazio", () => {
		const semTelefone = parseContactsCsv("nome;email\nMaria;maria@email.com");
		expect(semTelefone.rows).toHaveLength(0);
		expect(semTelefone.ignoradas[0]?.motivo).toContain("telefone");
		expect(parseContactsCsv("").rows).toHaveLength(0);
		expect(parseContactsCsv("nome;telefone").rows).toHaveLength(0);
	});

	test("parseTagsCell deduplica sem diferenciar maiúsculas", () => {
		expect(parseTagsCell("Vip, vip; LEAD |lead")).toEqual(["Vip", "LEAD"]);
		expect(parseTagsCell("")).toEqual([]);
		expect(parseTagsCell(undefined)).toEqual([]);
	});
});

describe("importContactsCsv", () => {
	test("importa novos, atualiza existentes e aplica tags", async () => {
		const existentes = new Set(["5586999990000"]);
		const tagsAplicadas: string[] = [];
		const store: CsvImportStore = {
			async upsertContact({ telefone }) {
				const jaExistia = existentes.has(telefone);
				existentes.add(telefone);
				return { id: `contato-${telefone}`, jaExistia };
			},
			async applyTags({ tags }) {
				tagsAplicadas.push(...tags);
			},
		};
		const report = await importContactsCsv({
			csv: [
				"nome;telefone;email;tags",
				"Maria;(86) 99999-0000;maria@email.com;vip",
				"João;(11) 98888-7777;joao@email.com;lead, novo",
				"Ruim;123;;",
			].join("\n"),
			deviceId: "device-1",
			ownerUserId: "user-1",
			store,
		});
		expect(report.totalLinhas).toBe(3);
		expect(report.importados).toBe(1);
		expect(report.atualizados).toBe(1);
		expect(report.tagsAplicadas).toBe(3);
		expect(tagsAplicadas).toEqual(["vip", "lead", "novo"]);
		expect(report.ignorados).toHaveLength(1);
	});

	test("falha em uma linha vira ignorado com motivo e o resto continua", async () => {
		const store: CsvImportStore = {
			async upsertContact({ telefone }) {
				if (telefone.endsWith("0000")) throw new Error("banco fora do ar");
				return { id: "c1", jaExistia: false };
			},
			async applyTags() {},
		};
		const report = await importContactsCsv({
			csv: "nome;telefone\nMaria;86999990000\nJoão;11988887777",
			deviceId: "device-1",
			ownerUserId: "user-1",
			store,
		});
		expect(report.importados).toBe(1);
		expect(report.ignorados).toHaveLength(1);
		expect(report.ignorados[0]?.motivo).toContain("banco fora do ar");
	});

	test("coluna produtos vira tag produto:<nome> para segmento", () => {
		const parsed = parseContactsCsv(
			"nome;telefone;produtos\nMaria;86999990000;Curso A|Curso B",
		);
		expect(parsed.rows[0]?.produtos).toEqual(["Curso A", "Curso B"]);
		expect(parsed.rows[0]?.tags).toEqual([
			"produto:Curso A",
			"produto:Curso B",
		]);
	});
});
