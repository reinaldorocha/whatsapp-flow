import { isValidEmail, normalizePhone } from "./phone";

/**
 * Importação de contatos por CSV.
 *
 * Formato esperado (cabeçalho obrigatório, ordem livre):
 *   nome;telefone;email;tags
 *   Maria Silva;(86) 99999-0000;maria@email.com;cliente-vip, pix-pendente
 *
 * - Separador do arquivo: ";" ou "," (detectado pelo cabeçalho).
 * - Colunas aceitas: nome/name, telefone/phone/celular/whatsapp,
 *   email/e-mail, tags/tag/etiquetas.
 * - Tags de um contato separadas por vírgula, ponto-e-vírgula ou "|"
 *   (se o arquivo usa vírgula como separador, coloque as tags entre aspas).
 * - Telefone é normalizado (DDI 55 quando falta) e é a chave de
 *   deduplicação: repetido no arquivo ou já existente no dispositivo,
 *   o contato é atualizado (nome/e-mail preenchidos, tags somadas),
 *   nunca duplicado.
 */

export type CsvContactRow = {
	linha: number;
	nome: string | null;
	telefone: string;
	email: string | null;
	tags: string[];
	/** Produtos comprados (coluna produtos): viram tag produto:<nome>. */
	produtos: string[];
};

export type CsvIgnoredRow = {
	linha: number;
	motivo: string;
	conteudo: string;
};

export type CsvParseResult = {
	rows: CsvContactRow[];
	ignoradas: CsvIgnoredRow[];
	/** Telefones repetidos dentro do próprio arquivo (mesclados). */
	duplicadasNoArquivo: number;
	totalLinhas: number;
};

const COLUMN_ALIASES: Record<
	string,
	"nome" | "telefone" | "email" | "tags" | "produtos"
> = {
	nome: "nome",
	name: "nome",
	cliente: "nome",
	telefone: "telefone",
	phone: "telefone",
	celular: "telefone",
	whatsapp: "telefone",
	numero: "telefone",
	número: "telefone",
	email: "email",
	"e-mail": "email",
	tags: "tags",
	tag: "tags",
	etiquetas: "tags",
	etiqueta: "tags",
	produtos: "produtos",
	produto: "produtos",
	products: "produtos",
};

function splitCsvLine(line: string, delimiter: string): string[] {
	const cells: string[] = [];
	let current = "";
	let inQuotes = false;
	for (let i = 0; i < line.length; i++) {
		const char = line[i];
		if (inQuotes) {
			if (char === '"') {
				if (line[i + 1] === '"') {
					current += '"';
					i++;
				} else {
					inQuotes = false;
				}
			} else {
				current += char;
			}
		} else if (char === '"') {
			inQuotes = true;
		} else if (char === delimiter) {
			cells.push(current);
			current = "";
		} else {
			current += char;
		}
	}
	cells.push(current);
	return cells.map((cell) => cell.trim());
}

export function parseTagsCell(value: string | undefined): string[] {
	if (!value) return [];
	const seen = new Set<string>();
	const tags: string[] = [];
	for (const raw of value.split(/[,;|]/)) {
		const tag = raw.trim();
		if (!tag || tag.length > 64) continue;
		const key = tag.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		tags.push(tag);
	}
	return tags;
}

export function parseContactsCsv(csv: string): CsvParseResult {
	const text = csv.replace(/^\uFEFF/, "");
	const lines = text.split(/\r\n|\r|\n/).filter((line) => line.trim() !== "");
	if (lines.length === 0) {
		return { rows: [], ignoradas: [], duplicadasNoArquivo: 0, totalLinhas: 0 };
	}

	const headerLine = lines[0] as string;
	const delimiter =
		headerLine.split(";").length >= headerLine.split(",").length ? ";" : ",";
	const header = splitCsvLine(headerLine, delimiter).map(
		(cell) => COLUMN_ALIASES[cell.toLowerCase()] ?? null,
	);
	if (!header.includes("telefone")) {
		return {
			rows: [],
			ignoradas: [
				{
					linha: 1,
					motivo:
						"Cabeçalho sem a coluna de telefone (use: nome;telefone;email;tags)",
					conteudo: headerLine.slice(0, 200),
				},
			],
			duplicadasNoArquivo: 0,
			totalLinhas: lines.length - 1,
		};
	}

	const ignoradas: CsvIgnoredRow[] = [];
	const byPhone = new Map<string, CsvContactRow>();
	let duplicadasNoArquivo = 0;

	for (let index = 1; index < lines.length; index++) {
		const line = lines[index] as string;
		const linha = index + 1;
		const cells = splitCsvLine(line, delimiter);
		const get = (
			field: "nome" | "telefone" | "email" | "tags" | "produtos",
		) => {
			const column = header.indexOf(field);
			return column === -1 ? undefined : cells[column];
		};

		const telefone = normalizePhone(get("telefone"));
		if (!telefone) {
			ignoradas.push({
				linha,
				motivo: `Telefone inválido ou sem DDD: "${get("telefone") ?? ""}"`,
				conteudo: line.slice(0, 200),
			});
			continue;
		}
		const emailRaw = get("email")?.trim();
		const email = emailRaw
			? isValidEmail(emailRaw)
				? emailRaw.toLowerCase()
				: null
			: null;
		if (emailRaw && !email) {
			ignoradas.push({
				linha,
				motivo: `E-mail inválido: "${emailRaw}" (contato importado sem e-mail)`,
				conteudo: line.slice(0, 200),
			});
		}
		const produtos = parseTagsCell(get("produtos"));
		const row: CsvContactRow = {
			linha,
			nome: get("nome")?.trim() || null,
			telefone,
			email,
			// Produto comprado vira tag produto:<nome> p/ segmento de campanha.
			tags: [
				...parseTagsCell(get("tags")),
				...produtos.map((produto) => `produto:${produto}`.slice(0, 64)),
			],
			produtos,
		};

		const existing = byPhone.get(telefone);
		if (existing) {
			// Mesmo telefone repetido no arquivo: mescla, não duplica.
			duplicadasNoArquivo++;
			existing.nome = existing.nome ?? row.nome;
			existing.email = existing.email ?? row.email;
			existing.tags = parseTagsCell([...existing.tags, ...row.tags].join(","));
			existing.produtos = parseTagsCell(
				[...existing.produtos, ...row.produtos].join(","),
			);
		} else {
			byPhone.set(telefone, row);
		}
	}

	return {
		rows: [...byPhone.values()],
		ignoradas,
		duplicadasNoArquivo,
		totalLinhas: lines.length - 1,
	};
}

// ── Importação (dependências injetáveis para teste) ────────────────

export interface CsvImportStore {
	/** Cria ou atualiza o contato; informa se já existia. */
	upsertContact(input: {
		deviceId: string;
		telefone: string;
		nome: string | null;
		email: string | null;
	}): Promise<{ id: string; jaExistia: boolean }>;
	/** Aplica as tags ao contato (cria as tags que faltarem). */
	applyTags(input: {
		ownerUserId: string;
		contactId: string;
		tags: string[];
	}): Promise<void>;
}

export type CsvImportReport = {
	totalLinhas: number;
	importados: number;
	atualizados: number;
	duplicadasNoArquivo: number;
	ignorados: CsvIgnoredRow[];
	tagsAplicadas: number;
};

export async function importContactsCsv(input: {
	csv: string;
	deviceId: string;
	ownerUserId: string;
	store: CsvImportStore;
}): Promise<CsvImportReport> {
	const parsed = parseContactsCsv(input.csv);
	const report: CsvImportReport = {
		totalLinhas: parsed.totalLinhas,
		importados: 0,
		atualizados: 0,
		duplicadasNoArquivo: parsed.duplicadasNoArquivo,
		ignorados: [...parsed.ignoradas],
		tagsAplicadas: 0,
	};

	for (const row of parsed.rows) {
		try {
			const saved = await input.store.upsertContact({
				deviceId: input.deviceId,
				telefone: row.telefone,
				nome: row.nome,
				email: row.email,
			});
			if (saved.jaExistia) report.atualizados++;
			else report.importados++;
			if (row.tags.length > 0) {
				await input.store.applyTags({
					ownerUserId: input.ownerUserId,
					contactId: saved.id,
					tags: row.tags,
				});
				report.tagsAplicadas += row.tags.length;
			}
		} catch (error) {
			report.ignorados.push({
				linha: row.linha,
				motivo:
					error instanceof Error
						? `Falha ao importar: ${error.message}`
						: "Falha ao importar",
				conteudo: row.telefone,
			});
		}
	}
	return report;
}
