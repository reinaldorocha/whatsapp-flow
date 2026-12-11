import { TRPCError } from "@trpc/server";
import type { createDb } from "@whatsapp-flow/db";
import { chatGroup } from "@whatsapp-flow/db/schema/contact";
import { device } from "@whatsapp-flow/db/schema/device";
import { whatsappComunidade } from "@whatsapp-flow/db/schema/grupos-comunidades";
import {
	connectionManager,
	createGrupoComunidadeService,
	GrupoComunidadeError,
} from "@whatsapp-flow/whatsapp";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

type Database = ReturnType<typeof createDb>;

/**
 * Serviço de grupos/comunidades ligado ao connection-manager real.
 * Nos testes, o módulo @whatsapp-flow/whatsapp é mockado com um socket
 * Baileys falso (nenhum número real é conectado).
 */
export const servicoGruposComunidades = createGrupoComunidadeService({
	resolverConexao: (deviceId) => connectionManager.getConnection(deviceId),
});

export const MENSAGEM_META_SEM_GRUPOS =
	"Grupos e comunidades só funcionam em dispositivo WhatsApp por QR Code (Baileys). A API oficial da Meta não suporta grupos nem comunidades.";

export const tenantIdOpcional = z.string().min(1).optional();

export const configuracoesSchema = z.object({
	somenteAdminsEnviam: z.boolean().optional(),
	somenteAdminsEditam: z.boolean().optional(),
	membrosAdicionam: z.boolean().optional(),
	aprovacaoEntrada: z.boolean().optional(),
});

export const participantesSchema = z
	.array(z.string().min(3).max(64))
	.min(1)
	.max(512);

export const acaoParticipanteSchema = z.enum([
	"adicionar",
	"remover",
	"promover",
	"rebaixar",
]);

export function acaoBaileys(
	acao: z.infer<typeof acaoParticipanteSchema>,
): "add" | "remove" | "promote" | "demote" {
	switch (acao) {
		case "adicionar":
			return "add";
		case "remover":
			return "remove";
		case "promover":
			return "promote";
		case "rebaixar":
			return "demote";
	}
}

/** Converte erro do serviço Baileys em erro tRPC preservando a mensagem pt-BR. */
export function lancarErroGrupoComunidade(erro: unknown): never {
	if (erro instanceof GrupoComunidadeError) {
		throw new TRPCError({
			code: erro.codigo === "validacao" ? "BAD_REQUEST" : "PRECONDITION_FAILED",
			message: erro.message,
			cause: erro,
		});
	}
	throw erro;
}

export async function comServico<T>(operacao: () => Promise<T>): Promise<T> {
	try {
		return await operacao();
	} catch (erro) {
		return lancarErroGrupoComunidade(erro);
	}
}

function exigirProvedorBaileys(provider: string) {
	if (provider !== "baileys") {
		throw new TRPCError({
			code: "PRECONDITION_FAILED",
			message: MENSAGEM_META_SEM_GRUPOS,
		});
	}
}

/**
 * Posse do device: precisa ser do usuário logado e, quando a tela informa a
 * organização (tenantId), pertencer a ela. Grupos/comunidades exigem ainda
 * provedor Baileys (QR); a conexão em si é conferida pelo serviço.
 */
export async function exigirDeviceBaileys(
	db: Database,
	userId: string,
	deviceId: string,
	tenantId?: string,
) {
	const condicoes = [eq(device.id, deviceId), eq(device.userId, userId)];
	if (tenantId) condicoes.push(eq(device.tenantId, tenantId));
	const [row] = await db
		.select({
			id: device.id,
			tenantId: device.tenantId,
			provider: device.provider,
			status: device.status,
			name: device.name,
		})
		.from(device)
		.where(and(...condicoes))
		.limit(1);
	if (!row) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Dispositivo não encontrado nesta organização.",
		});
	}
	exigirProvedorBaileys(row.provider);
	return row;
}

export async function exigirGrupoDoUsuario(
	db: Database,
	userId: string,
	groupId: string,
	tenantId?: string,
) {
	const condicoes = [eq(chatGroup.id, groupId), eq(device.userId, userId)];
	if (tenantId) condicoes.push(eq(device.tenantId, tenantId));
	const [row] = await db
		.select({
			id: chatGroup.id,
			deviceId: chatGroup.deviceId,
			jid: chatGroup.jid,
			subject: chatGroup.subject,
			description: chatGroup.description,
			ownerJid: chatGroup.ownerJid,
			participantCount: chatGroup.participantCount,
			isMember: chatGroup.isMember,
			provider: device.provider,
			tenantId: device.tenantId,
		})
		.from(chatGroup)
		.innerJoin(device, eq(chatGroup.deviceId, device.id))
		.where(and(...condicoes))
		.limit(1);
	if (!row) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Grupo não encontrado nesta organização.",
		});
	}
	return row;
}

export async function exigirGrupoBaileys(
	db: Database,
	userId: string,
	groupId: string,
	tenantId?: string,
) {
	const grupo = await exigirGrupoDoUsuario(db, userId, groupId, tenantId);
	exigirProvedorBaileys(grupo.provider);
	return grupo;
}

export async function exigirComunidadeDoUsuario(
	db: Database,
	userId: string,
	communityId: string,
	tenantId?: string,
) {
	const condicoes = [
		eq(whatsappComunidade.id, communityId),
		eq(device.userId, userId),
	];
	if (tenantId) condicoes.push(eq(device.tenantId, tenantId));
	const [row] = await db
		.select({
			id: whatsappComunidade.id,
			deviceId: whatsappComunidade.deviceId,
			jid: whatsappComunidade.jid,
			nome: whatsappComunidade.nome,
			descricao: whatsappComunidade.descricao,
			donoJid: whatsappComunidade.donoJid,
			totalParticipantes: whatsappComunidade.totalParticipantes,
			grupoAvisosJid: whatsappComunidade.grupoAvisosJid,
			ehMembro: whatsappComunidade.ehMembro,
			provider: device.provider,
			tenantId: device.tenantId,
		})
		.from(whatsappComunidade)
		.innerJoin(device, eq(whatsappComunidade.deviceId, device.id))
		.where(and(...condicoes))
		.limit(1);
	if (!row) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Comunidade não encontrada nesta organização.",
		});
	}
	return row;
}

export async function exigirComunidadeBaileys(
	db: Database,
	userId: string,
	communityId: string,
	tenantId?: string,
) {
	const comunidade = await exigirComunidadeDoUsuario(
		db,
		userId,
		communityId,
		tenantId,
	);
	exigirProvedorBaileys(comunidade.provider);
	return comunidade;
}

/**
 * Sincronização completa (grupos + comunidades + subgrupos) ao conectar o
 * dispositivo por QR. Chamado pelo servidor depois da sincronização de
 * grupos existente; falha aqui não derruba a conexão (quem chama trata).
 */
export async function sincronizarGruposEComunidadesAoConectar(
	db: Database,
	deviceId: string,
) {
	const { persistirSincronizacaoCompleta } = await import(
		"./persistencia-grupos-comunidades"
	);
	const dados = await servicoGruposComunidades.sincronizarTudo(deviceId);
	return persistirSincronizacaoCompleta(db, deviceId, dados);
}
