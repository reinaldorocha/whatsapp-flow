import type { createDb } from "@whatsapp-flow/db";
import { chatGroup, groupParticipant } from "@whatsapp-flow/db/schema/contact";
import {
	grupoComunidadeMeta,
	whatsappComunidade,
	whatsappComunidadeParticipante,
	whatsappComunidadeSubgrupo,
} from "@whatsapp-flow/db/schema/grupos-comunidades";
import type { ComunidadeInfo, GrupoInfo } from "@whatsapp-flow/whatsapp";
import { and, eq, inArray, notInArray } from "drizzle-orm";

type Database = ReturnType<typeof createDb>;

/**
 * Persistência da Frente A: grava o que o Baileys retornou em `chat_group` /
 * `group_participant` (tabelas existentes, mesmo formato da sincronização
 * atual) e nas tabelas novas de metadados/comunidades. Nenhuma operação
 * aqui fala com o WhatsApp — quem fala é o serviço em
 * packages/whatsapp/src/group-community-service.ts.
 */

function papelGrupo(papel: GrupoInfo["participantes"][number]["papel"]) {
	// group_participant_role: member | admin | superadmin (dono = superadmin).
	if (papel === "dono" || papel === "superadmin") return "superadmin" as const;
	if (papel === "admin") return "admin" as const;
	return "member" as const;
}

export async function persistirGrupo(
	db: Database,
	deviceId: string,
	grupo: GrupoInfo,
	opcoes: {
		fonte?: "sync" | "manual";
		reconciliarParticipantes?: boolean;
	} = {},
): Promise<string> {
	const agora = new Date();
	const [salvo] = await db
		.insert(chatGroup)
		.values({
			id: crypto.randomUUID(),
			deviceId,
			jid: grupo.jid,
			subject: grupo.nome || grupo.jid,
			description: grupo.descricao ?? null,
			ownerJid: grupo.donoJid ?? null,
			participantCount: grupo.totalParticipantes,
			isMember: true,
			source: opcoes.fonte ?? "sync",
		})
		.onConflictDoUpdate({
			target: [chatGroup.deviceId, chatGroup.jid],
			set: {
				subject: grupo.nome || undefined,
				description: grupo.descricao ?? null,
				ownerJid: grupo.donoJid ?? null,
				participantCount: grupo.totalParticipantes,
				isMember: true,
				updatedAt: agora,
			},
		})
		.returning({ id: chatGroup.id });
	if (!salvo) throw new Error("Não foi possível salvar o grupo sincronizado");

	await persistirMetaGrupo(db, deviceId, grupo);

	if (grupo.participantes.length > 0 || opcoes.reconciliarParticipantes) {
		for (const participante of grupo.participantes) {
			await db
				.insert(groupParticipant)
				.values({
					id: crypto.randomUUID(),
					groupId: salvo.id,
					jid: participante.jid,
					role: papelGrupo(participante.papel),
				})
				.onConflictDoUpdate({
					target: [groupParticipant.groupId, groupParticipant.jid],
					set: { role: papelGrupo(participante.papel), updatedAt: agora },
				});
		}
		if (opcoes.reconciliarParticipantes) {
			const jids = grupo.participantes.map((p) => p.jid);
			await db
				.delete(groupParticipant)
				.where(
					jids.length > 0
						? and(
								eq(groupParticipant.groupId, salvo.id),
								notInArray(groupParticipant.jid, jids),
							)
						: eq(groupParticipant.groupId, salvo.id),
				);
		}
	}
	return salvo.id;
}

export async function persistirMetaGrupo(
	db: Database,
	deviceId: string,
	grupo: GrupoInfo,
	extra: { codigoConvite?: string; fotoUrl?: string | null } = {},
) {
	const agora = new Date();
	await db
		.insert(grupoComunidadeMeta)
		.values({
			id: crypto.randomUUID(),
			deviceId,
			grupoJid: grupo.jid,
			ehComunidade: grupo.ehComunidade,
			ehGrupoAvisos: grupo.ehGrupoAvisos,
			comunidadePaiJid: grupo.comunidadePaiJid ?? null,
			somenteAdminsEnviam: grupo.somenteAdminsEnviam,
			somenteAdminsEditam: grupo.somenteAdminsEditam,
			membrosAdicionam: grupo.membrosAdicionam,
			aprovacaoEntrada: grupo.aprovacaoEntrada,
			codigoConvite: extra.codigoConvite ?? grupo.codigoConvite ?? null,
			fotoUrl: extra.fotoUrl ?? null,
		})
		.onConflictDoUpdate({
			target: [grupoComunidadeMeta.deviceId, grupoComunidadeMeta.grupoJid],
			set: {
				ehComunidade: grupo.ehComunidade,
				ehGrupoAvisos: grupo.ehGrupoAvisos,
				comunidadePaiJid: grupo.comunidadePaiJid ?? null,
				somenteAdminsEnviam: grupo.somenteAdminsEnviam,
				somenteAdminsEditam: grupo.somenteAdminsEditam,
				membrosAdicionam: grupo.membrosAdicionam,
				aprovacaoEntrada: grupo.aprovacaoEntrada,
				...(extra.codigoConvite !== undefined
					? { codigoConvite: extra.codigoConvite }
					: grupo.codigoConvite !== undefined
						? { codigoConvite: grupo.codigoConvite }
						: {}),
				...(extra.fotoUrl !== undefined ? { fotoUrl: extra.fotoUrl } : {}),
				updatedAt: agora,
			},
		});
}

export async function atualizarMetaGrupo(
	db: Database,
	deviceId: string,
	grupoJid: string,
	campos: Partial<{
		somenteAdminsEnviam: boolean;
		somenteAdminsEditam: boolean;
		membrosAdicionam: boolean;
		aprovacaoEntrada: boolean;
		codigoConvite: string | null;
		fotoUrl: string | null;
		comunidadePaiJid: string | null;
	}>,
) {
	await db
		.insert(grupoComunidadeMeta)
		.values({
			id: crypto.randomUUID(),
			deviceId,
			grupoJid,
			...campos,
		})
		.onConflictDoUpdate({
			target: [grupoComunidadeMeta.deviceId, grupoComunidadeMeta.grupoJid],
			set: { ...campos, updatedAt: new Date() },
		});
}

export async function marcarGrupoComoSaiu(
	db: Database,
	deviceId: string,
	grupoJid: string,
) {
	await db
		.update(chatGroup)
		.set({ isMember: false, updatedAt: new Date() })
		.where(and(eq(chatGroup.deviceId, deviceId), eq(chatGroup.jid, grupoJid)));
}

export async function persistirComunidade(
	db: Database,
	deviceId: string,
	comunidade: ComunidadeInfo,
): Promise<string> {
	const agora = new Date();
	const [salva] = await db
		.insert(whatsappComunidade)
		.values({
			id: crypto.randomUUID(),
			deviceId,
			jid: comunidade.jid,
			nome: comunidade.nome || comunidade.jid,
			descricao: comunidade.descricao ?? null,
			donoJid: comunidade.donoJid ?? null,
			totalParticipantes: comunidade.totalParticipantes,
			grupoAvisosJid: comunidade.grupoAvisosJid ?? null,
			somenteAdminsEnviam: comunidade.somenteAdminsEnviam,
			somenteAdminsEditam: comunidade.somenteAdminsEditam,
			membrosAdicionam: comunidade.membrosAdicionam,
			aprovacaoEntrada: comunidade.aprovacaoEntrada,
			codigoConvite: comunidade.codigoConvite ?? null,
			ehMembro: true,
		})
		.onConflictDoUpdate({
			target: [whatsappComunidade.deviceId, whatsappComunidade.jid],
			set: {
				nome: comunidade.nome || undefined,
				descricao: comunidade.descricao ?? null,
				donoJid: comunidade.donoJid ?? null,
				totalParticipantes: comunidade.totalParticipantes,
				grupoAvisosJid: comunidade.grupoAvisosJid ?? null,
				somenteAdminsEnviam: comunidade.somenteAdminsEnviam,
				somenteAdminsEditam: comunidade.somenteAdminsEditam,
				membrosAdicionam: comunidade.membrosAdicionam,
				aprovacaoEntrada: comunidade.aprovacaoEntrada,
				...(comunidade.codigoConvite !== undefined
					? { codigoConvite: comunidade.codigoConvite }
					: {}),
				ehMembro: true,
				updatedAt: agora,
			},
		})
		.returning({ id: whatsappComunidade.id });
	if (!salva) {
		throw new Error("Não foi possível salvar a comunidade sincronizada");
	}

	// Subgrupos: reconcilia com a lista atual do WhatsApp.
	const subJids = comunidade.subgrupos.map((sub) => sub.jid);
	for (const sub of comunidade.subgrupos) {
		await db
			.insert(whatsappComunidadeSubgrupo)
			.values({
				id: crypto.randomUUID(),
				comunidadeId: salva.id,
				grupoJid: sub.jid,
				nome: sub.nome || sub.jid,
				totalParticipantes: sub.totalParticipantes ?? null,
				donoJid: sub.donoJid ?? null,
				ehGrupoAvisos: sub.ehGrupoAvisos,
			})
			.onConflictDoUpdate({
				target: [
					whatsappComunidadeSubgrupo.comunidadeId,
					whatsappComunidadeSubgrupo.grupoJid,
				],
				set: {
					nome: sub.nome || undefined,
					totalParticipantes: sub.totalParticipantes ?? null,
					donoJid: sub.donoJid ?? null,
					ehGrupoAvisos: sub.ehGrupoAvisos,
					updatedAt: agora,
				},
			});
	}
	await db
		.delete(whatsappComunidadeSubgrupo)
		.where(
			subJids.length > 0
				? and(
						eq(whatsappComunidadeSubgrupo.comunidadeId, salva.id),
						notInArray(whatsappComunidadeSubgrupo.grupoJid, subJids),
					)
				: eq(whatsappComunidadeSubgrupo.comunidadeId, salva.id),
		);

	// Participantes da comunidade (quando o Baileys os retorna).
	if (comunidade.participantes.length > 0) {
		for (const participante of comunidade.participantes) {
			await db
				.insert(whatsappComunidadeParticipante)
				.values({
					id: crypto.randomUUID(),
					comunidadeId: salva.id,
					jid: participante.jid,
					nome: participante.nome ?? null,
					papel: participante.papel,
				})
				.onConflictDoUpdate({
					target: [
						whatsappComunidadeParticipante.comunidadeId,
						whatsappComunidadeParticipante.jid,
					],
					set: {
						nome: participante.nome ?? null,
						papel: participante.papel,
						updatedAt: agora,
					},
				});
		}
		const jids = comunidade.participantes.map((p) => p.jid);
		await db
			.delete(whatsappComunidadeParticipante)
			.where(
				and(
					eq(whatsappComunidadeParticipante.comunidadeId, salva.id),
					notInArray(whatsappComunidadeParticipante.jid, jids),
				),
			);
	}

	await persistirMetaGrupo(db, deviceId, comunidade);
	return salva.id;
}

/**
 * Sincronização completa persistida: grupos que sumiram do WhatsApp são
 * marcados como "saiu" (is_member=false), comunidades idem — sem apagar
 * histórico/tags.
 */
export async function persistirSincronizacaoCompleta(
	db: Database,
	deviceId: string,
	dados: { grupos: GrupoInfo[]; comunidades: ComunidadeInfo[] },
) {
	const agora = new Date();
	for (const grupo of dados.grupos) {
		await persistirGrupo(db, deviceId, grupo, {
			reconciliarParticipantes: true,
		});
	}
	const grupoJids = dados.grupos.map((g) => g.jid);
	await db
		.update(chatGroup)
		.set({ isMember: false, updatedAt: agora })
		.where(
			grupoJids.length > 0
				? and(
						eq(chatGroup.deviceId, deviceId),
						notInArray(chatGroup.jid, grupoJids),
					)
				: eq(chatGroup.deviceId, deviceId),
		);

	for (const comunidade of dados.comunidades) {
		await persistirComunidade(db, deviceId, comunidade);
	}
	const comunidadeJids = dados.comunidades.map((c) => c.jid);
	await db
		.update(whatsappComunidade)
		.set({ ehMembro: false, updatedAt: agora })
		.where(
			comunidadeJids.length > 0
				? and(
						eq(whatsappComunidade.deviceId, deviceId),
						notInArray(whatsappComunidade.jid, comunidadeJids),
					)
				: eq(whatsappComunidade.deviceId, deviceId),
		);

	return {
		grupos: dados.grupos.length,
		comunidades: dados.comunidades.length,
		subgrupos: dados.comunidades.reduce(
			(total, c) => total + c.subgrupos.length,
			0,
		),
	};
}

export async function listarMetaGrupos(
	db: Database,
	deviceIds: string[],
	grupoJids: string[],
) {
	if (deviceIds.length === 0 || grupoJids.length === 0) return [];
	return db
		.select()
		.from(grupoComunidadeMeta)
		.where(
			and(
				inArray(grupoComunidadeMeta.deviceId, deviceIds),
				inArray(grupoComunidadeMeta.grupoJid, grupoJids),
			),
		);
}
