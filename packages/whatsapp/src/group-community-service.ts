import type { GroupMetadata, ParticipantAction, WASocket } from "baileys";
import { assertSafeOutboundUrl } from "./url-safety";

/**
 * Gestão de grupos e comunidades do WhatsApp (somente Baileys/QR).
 *
 * A API oficial da Meta (meta_cloud) não expõe grupos nem comunidades, por
 * isso toda operação aqui exige um socket Baileys conectado. O socket é
 * resolvido por uma função injetável para permitir testes com Baileys
 * mockado, sem conectar nenhum número real.
 *
 * Suporte verificado nos .d.ts do baileys 7.0.0-rc13 instalado:
 * - Grupos (lib/Socket/groups.d.ts): groupCreate, groupLeave,
 *   groupUpdateSubject, groupUpdateDescription, groupParticipantsUpdate
 *   (ParticipantAction = add|remove|promote|demote|modify),
 *   groupSettingUpdate (announcement|not_announcement|locked|unlocked),
 *   groupMemberAddMode, groupJoinApprovalMode, groupInviteCode,
 *   groupRevokeInvite, groupMetadata, groupFetchAllParticipating e
 *   groupRequestParticipantsList/Update.
 * - Foto do grupo: updateProfilePicture/removeProfilePicture/profilePictureUrl
 *   (lib/Socket/chats.d.ts, herdados pelo socket completo).
 * - Comunidades (lib/Socket/communities.d.ts): communityCreate,
 *   communityCreateGroup, communityLinkGroup, communityUnlinkGroup,
 *   communityFetchLinkedGroups, communityFetchAllParticipating,
 *   communityMetadata, communityLeave, communityUpdateSubject,
 *   communityUpdateDescription, communityParticipantsUpdate,
 *   communitySettingUpdate, communityMemberAddMode,
 *   communityJoinApprovalMode, communityInviteCode, communityRevokeInvite.
 * - GroupMetadata (lib/Types/GroupMetadata.d.ts) traz isCommunity,
 *   isCommunityAnnounce, linkedParent, announce, restrict, memberAddMode e
 *   joinApprovalMode — é assim que o grupo de avisos é identificado.
 *
 * Não há no Baileys 7: transferir a posse (dono) do grupo/comunidade,
 * apagar o grupo para todos, nem listar o grupo de avisos diretamente a
 * partir da comunidade (communityFetchLinkedGroups não marca qual é o de
 * avisos); o grupo de avisos é descoberto entre os grupos participantes
 * com isCommunityAnnounce=true e linkedParent=<comunidade>.
 */

export type GrupoComunidadeSocket = Pick<
	WASocket,
	| "groupMetadata"
	| "groupCreate"
	| "groupLeave"
	| "groupUpdateSubject"
	| "groupUpdateDescription"
	| "groupParticipantsUpdate"
	| "groupInviteCode"
	| "groupRevokeInvite"
	| "groupSettingUpdate"
	| "groupMemberAddMode"
	| "groupJoinApprovalMode"
	| "groupFetchAllParticipating"
	| "groupRequestParticipantsList"
	| "groupRequestParticipantsUpdate"
	| "communityMetadata"
	| "communityCreate"
	| "communityCreateGroup"
	| "communityLeave"
	| "communityUpdateSubject"
	| "communityUpdateDescription"
	| "communityLinkGroup"
	| "communityUnlinkGroup"
	| "communityFetchLinkedGroups"
	| "communityFetchAllParticipating"
	| "communityParticipantsUpdate"
	| "communityInviteCode"
	| "communityRevokeInvite"
	| "communitySettingUpdate"
	| "communityMemberAddMode"
	| "communityJoinApprovalMode"
	| "updateProfilePicture"
	| "removeProfilePicture"
	| "profilePictureUrl"
	| "sendMessage"
>;

export type ConexaoGrupoComunidade = {
	provider?: string;
	status?: string;
	socket?: GrupoComunidadeSocket | null;
};

export type GrupoComunidadeErroCodigo =
	| "provedor_nao_suportado"
	| "desconectado"
	| "validacao"
	| "avisos_nao_encontrado"
	| "falha_whatsapp";

export class GrupoComunidadeError extends Error {
	readonly codigo: GrupoComunidadeErroCodigo;

	constructor(codigo: GrupoComunidadeErroCodigo, mensagem: string) {
		super(mensagem);
		this.name = "GrupoComunidadeError";
		this.codigo = codigo;
	}
}

export type PapelParticipante = "dono" | "superadmin" | "admin" | "membro";

export type ParticipanteInfo = {
	jid: string;
	nome?: string;
	telefone?: string;
	papel: PapelParticipante;
};

export type GrupoInfo = {
	jid: string;
	nome: string;
	descricao?: string;
	donoJid?: string;
	totalParticipantes: number;
	/** true = só admins enviam mensagens. */
	somenteAdminsEnviam: boolean;
	/** true = só admins editam nome/foto/descrição. */
	somenteAdminsEditam: boolean;
	/** true = membros também podem adicionar participantes. */
	membrosAdicionam: boolean;
	/** true = entrada exige aprovação de admin. */
	aprovacaoEntrada: boolean;
	ehComunidade: boolean;
	ehGrupoAvisos: boolean;
	comunidadePaiJid?: string;
	codigoConvite?: string;
	participantes: ParticipanteInfo[];
};

export type SubgrupoInfo = {
	jid: string;
	nome: string;
	totalParticipantes?: number;
	donoJid?: string;
	ehGrupoAvisos: boolean;
};

export type ComunidadeInfo = GrupoInfo & {
	subgrupos: SubgrupoInfo[];
	grupoAvisosJid?: string;
};

export type ResultadoParticipante = {
	jid?: string;
	status: string;
	ok: boolean;
};

export type ConfiguracoesGrupo = {
	somenteAdminsEnviam?: boolean;
	somenteAdminsEditam?: boolean;
	membrosAdicionam?: boolean;
	aprovacaoEntrada?: boolean;
};

export type FotoGrupo = { url: string } | { base64: string };

const MENSAGEM_PROVEDOR =
	"Grupos e comunidades só funcionam em dispositivo WhatsApp por QR Code (Baileys). A API oficial da Meta não suporta grupos nem comunidades.";
const MENSAGEM_DESCONECTADO =
	"O dispositivo WhatsApp não está conectado. Conecte pelo QR Code e tente de novo.";

export function normalizarJidParticipante(valor: string): string {
	const texto = valor.trim();
	if (texto.endsWith("@s.whatsapp.net") || texto.endsWith("@lid")) {
		return texto;
	}
	const digitos = texto.replace(/\D/g, "");
	if (digitos.length >= 8 && digitos.length <= 15 && !texto.includes("@")) {
		return `${digitos}@s.whatsapp.net`;
	}
	throw new GrupoComunidadeError(
		"validacao",
		`Participante inválido: "${valor}". Informe um contato do WhatsApp ou um número com DDI e DDD.`,
	);
}

export function normalizarJidsParticipantes(valores: string[]): string[] {
	return [...new Set(valores.map(normalizarJidParticipante))];
}

export function validarJidGrupo(jid: string): string {
	const texto = jid.trim();
	if (!texto.endsWith("@g.us")) {
		throw new GrupoComunidadeError(
			"validacao",
			`Identificador de grupo/comunidade inválido: "${jid}".`,
		);
	}
	return texto;
}

export function linkConvite(codigo: string): string {
	return `https://chat.whatsapp.com/${codigo}`;
}

function papelDoParticipante(
	participante: GroupMetadata["participants"][number],
	donoJid: string | undefined,
): PapelParticipante {
	if (donoJid && participante.id === donoJid) return "dono";
	if (participante.admin === "superadmin" || participante.isSuperAdmin) {
		return "superadmin";
	}
	if (participante.admin === "admin" || participante.isAdmin) return "admin";
	return "membro";
}

export function mapearMetadata(metadata: GroupMetadata): GrupoInfo {
	const participantes = (metadata.participants ?? []).map((participante) => ({
		jid: participante.id,
		nome: participante.name ?? participante.notify ?? participante.verifiedName,
		telefone: participante.phoneNumber?.split("@")[0],
		papel: papelDoParticipante(participante, metadata.owner),
	}));
	return {
		jid: metadata.id,
		nome: metadata.subject ?? "",
		descricao: metadata.desc,
		donoJid: metadata.owner,
		totalParticipantes: metadata.size ?? participantes.length,
		somenteAdminsEnviam: metadata.announce === true,
		somenteAdminsEditam: metadata.restrict === true,
		membrosAdicionam: metadata.memberAddMode === true,
		aprovacaoEntrada: metadata.joinApprovalMode === true,
		ehComunidade: metadata.isCommunity === true,
		ehGrupoAvisos: metadata.isCommunityAnnounce === true,
		comunidadePaiJid: metadata.linkedParent,
		codigoConvite: metadata.inviteCode,
		participantes,
	};
}

function mapearResultados(
	resultados: { status: string; jid?: string }[],
): ResultadoParticipante[] {
	return resultados.map((resultado) => ({
		jid: resultado.jid,
		status: resultado.status,
		ok: resultado.status === "200",
	}));
}

async function chamar<T>(operacao: () => Promise<T>): Promise<T> {
	try {
		return await operacao();
	} catch (erro) {
		if (erro instanceof GrupoComunidadeError) throw erro;
		const detalhe = erro instanceof Error ? erro.message : String(erro);
		throw new GrupoComunidadeError(
			"falha_whatsapp",
			`O WhatsApp recusou ou não respondeu à operação: ${detalhe}`,
		);
	}
}

export type GrupoComunidadeService = ReturnType<
	typeof createGrupoComunidadeService
>;

export function createGrupoComunidadeService(opcoes: {
	resolverConexao: (
		deviceId: string,
	) => ConexaoGrupoComunidade | undefined | null;
}) {
	function socketConectado(deviceId: string): GrupoComunidadeSocket {
		const conexao = opcoes.resolverConexao(deviceId);
		if (conexao?.provider && conexao.provider !== "baileys") {
			throw new GrupoComunidadeError(
				"provedor_nao_suportado",
				MENSAGEM_PROVEDOR,
			);
		}
		if (!conexao?.socket || conexao.status !== "connected") {
			throw new GrupoComunidadeError("desconectado", MENSAGEM_DESCONECTADO);
		}
		return conexao.socket;
	}

	async function aplicarConfiguracoes(
		aplicar: (config: ConfiguracoesGrupo) => Promise<void>,
		config: ConfiguracoesGrupo,
	) {
		await chamar(() => aplicar(config));
	}

	function configuracoesDeGrupo(
		socket: GrupoComunidadeSocket,
		jid: string,
	): (config: ConfiguracoesGrupo) => Promise<void> {
		return async (config) => {
			if (config.somenteAdminsEnviam !== undefined) {
				await socket.groupSettingUpdate(
					jid,
					config.somenteAdminsEnviam ? "announcement" : "not_announcement",
				);
			}
			if (config.somenteAdminsEditam !== undefined) {
				await socket.groupSettingUpdate(
					jid,
					config.somenteAdminsEditam ? "locked" : "unlocked",
				);
			}
			if (config.membrosAdicionam !== undefined) {
				await socket.groupMemberAddMode(
					jid,
					config.membrosAdicionam ? "all_member_add" : "admin_add",
				);
			}
			if (config.aprovacaoEntrada !== undefined) {
				await socket.groupJoinApprovalMode(
					jid,
					config.aprovacaoEntrada ? "on" : "off",
				);
			}
		};
	}

	function configuracoesDeComunidade(
		socket: GrupoComunidadeSocket,
		jid: string,
	): (config: ConfiguracoesGrupo) => Promise<void> {
		return async (config) => {
			if (config.somenteAdminsEnviam !== undefined) {
				await socket.communitySettingUpdate(
					jid,
					config.somenteAdminsEnviam ? "announcement" : "not_announcement",
				);
			}
			if (config.somenteAdminsEditam !== undefined) {
				await socket.communitySettingUpdate(
					jid,
					config.somenteAdminsEditam ? "locked" : "unlocked",
				);
			}
			if (config.membrosAdicionam !== undefined) {
				await socket.communityMemberAddMode(
					jid,
					config.membrosAdicionam ? "all_member_add" : "admin_add",
				);
			}
			if (config.aprovacaoEntrada !== undefined) {
				await socket.communityJoinApprovalMode(
					jid,
					config.aprovacaoEntrada ? "on" : "off",
				);
			}
		};
	}

	async function detalharComunidade(
		socket: GrupoComunidadeSocket,
		metadata: GroupMetadata,
		gruposParticipantes: GrupoInfo[],
	): Promise<ComunidadeInfo> {
		const base = mapearMetadata(metadata);
		const vinculados = await chamar(() =>
			socket.communityFetchLinkedGroups(base.jid),
		).catch(() => null);
		const avisos = gruposParticipantes.find(
			(grupo) => grupo.ehGrupoAvisos && grupo.comunidadePaiJid === base.jid,
		);
		const subgrupos: SubgrupoInfo[] = (vinculados?.linkedGroups ?? [])
			.filter((grupo) => grupo.id)
			.map((grupo) => ({
				jid: grupo.id as string,
				nome: grupo.subject,
				totalParticipantes: grupo.size,
				donoJid: grupo.owner,
				ehGrupoAvisos: grupo.id === avisos?.jid,
			}));
		// Se o grupo de avisos não veio na lista de vinculados, ele ainda
		// aparece como subgrupo (é onde as mensagens de avisos são enviadas).
		if (avisos && !subgrupos.some((grupo) => grupo.jid === avisos.jid)) {
			subgrupos.unshift({
				jid: avisos.jid,
				nome: avisos.nome,
				totalParticipantes: avisos.totalParticipantes,
				donoJid: avisos.donoJid,
				ehGrupoAvisos: true,
			});
		}
		return { ...base, subgrupos, grupoAvisosJid: avisos?.jid };
	}

	return {
		// ---- Grupos -------------------------------------------------------
		async listarGrupos(deviceId: string): Promise<GrupoInfo[]> {
			const socket = socketConectado(deviceId);
			const grupos = await chamar(() => socket.groupFetchAllParticipating());
			return Object.values(grupos).map(mapearMetadata);
		},

		async obterGrupo(deviceId: string, jid: string): Promise<GrupoInfo> {
			const socket = socketConectado(deviceId);
			const metadata = await chamar(() =>
				socket.groupMetadata(validarJidGrupo(jid)),
			);
			return mapearMetadata(metadata);
		},

		async criarGrupo(
			deviceId: string,
			entrada: { nome: string; participantes: string[] },
		): Promise<GrupoInfo> {
			const socket = socketConectado(deviceId);
			const nome = entrada.nome.trim();
			if (!nome) {
				throw new GrupoComunidadeError("validacao", "Informe o nome do grupo.");
			}
			const participantes = normalizarJidsParticipantes(entrada.participantes);
			if (participantes.length === 0) {
				throw new GrupoComunidadeError(
					"validacao",
					"Escolha pelo menos um participante para criar o grupo.",
				);
			}
			const metadata = await chamar(() =>
				socket.groupCreate(nome, participantes),
			);
			return mapearMetadata(metadata);
		},

		async sairDoGrupo(deviceId: string, jid: string): Promise<void> {
			const socket = socketConectado(deviceId);
			await chamar(() => socket.groupLeave(validarJidGrupo(jid)));
		},

		async atualizarGrupo(
			deviceId: string,
			jid: string,
			entrada: { nome?: string; descricao?: string },
		): Promise<void> {
			const socket = socketConectado(deviceId);
			const grupoJid = validarJidGrupo(jid);
			if (entrada.nome !== undefined) {
				const nome = entrada.nome.trim();
				if (!nome) {
					throw new GrupoComunidadeError(
						"validacao",
						"O nome do grupo não pode ficar vazio.",
					);
				}
				await chamar(() => socket.groupUpdateSubject(grupoJid, nome));
			}
			if (entrada.descricao !== undefined) {
				await chamar(() =>
					socket.groupUpdateDescription(
						grupoJid,
						entrada.descricao?.trim() || undefined,
					),
				);
			}
		},

		async atualizarFotoGrupo(
			deviceId: string,
			jid: string,
			foto: FotoGrupo,
		): Promise<void> {
			const socket = socketConectado(deviceId);
			const grupoJid = validarJidGrupo(jid);
			if ("url" in foto) {
				if (!foto.url.startsWith("https://")) {
					throw new GrupoComunidadeError(
						"validacao",
						"A foto do grupo precisa ser um endereço https:// ou um arquivo de imagem.",
					);
				}
				// O Baileys baixa a foto neste processo: barrar SSRF.
				await assertSafeOutboundUrl(foto.url).catch((error: unknown) => {
					throw new GrupoComunidadeError(
						"validacao",
						error instanceof Error
							? error.message
							: "URL da foto do grupo não permitida.",
					);
				});
				await chamar(() =>
					socket.updateProfilePicture(grupoJid, { url: foto.url }),
				);
				return;
			}
			const buffer = Buffer.from(foto.base64, "base64");
			if (buffer.length === 0) {
				throw new GrupoComunidadeError(
					"validacao",
					"Arquivo de imagem inválido para a foto do grupo.",
				);
			}
			await chamar(() => socket.updateProfilePicture(grupoJid, buffer));
		},

		async removerFotoGrupo(deviceId: string, jid: string): Promise<void> {
			const socket = socketConectado(deviceId);
			await chamar(() => socket.removeProfilePicture(validarJidGrupo(jid)));
		},

		async fotoGrupo(
			deviceId: string,
			jid: string,
		): Promise<string | undefined> {
			const socket = socketConectado(deviceId);
			return chamar(() =>
				socket.profilePictureUrl(validarJidGrupo(jid), "image"),
			).catch(() => undefined);
		},

		async configurarGrupo(
			deviceId: string,
			jid: string,
			config: ConfiguracoesGrupo,
		): Promise<void> {
			const socket = socketConectado(deviceId);
			await aplicarConfiguracoes(
				configuracoesDeGrupo(socket, validarJidGrupo(jid)),
				config,
			);
		},

		async conviteGrupo(
			deviceId: string,
			jid: string,
		): Promise<{ codigo: string; link: string }> {
			const socket = socketConectado(deviceId);
			const codigo = await chamar(() =>
				socket.groupInviteCode(validarJidGrupo(jid)),
			);
			if (!codigo) {
				throw new GrupoComunidadeError(
					"falha_whatsapp",
					"O WhatsApp não retornou o link de convite. Normalmente só administradores conseguem ver o link.",
				);
			}
			return { codigo, link: linkConvite(codigo) };
		},

		async redefinirConviteGrupo(
			deviceId: string,
			jid: string,
		): Promise<{ codigo: string; link: string }> {
			const socket = socketConectado(deviceId);
			const codigo = await chamar(() =>
				socket.groupRevokeInvite(validarJidGrupo(jid)),
			);
			if (!codigo) {
				throw new GrupoComunidadeError(
					"falha_whatsapp",
					"O WhatsApp não retornou o novo link de convite. Normalmente só administradores conseguem redefinir o link.",
				);
			}
			return { codigo, link: linkConvite(codigo) };
		},

		async atualizarParticipantesGrupo(
			deviceId: string,
			jid: string,
			participantes: string[],
			acao: Extract<ParticipantAction, "add" | "remove" | "promote" | "demote">,
		): Promise<ResultadoParticipante[]> {
			const socket = socketConectado(deviceId);
			const jids = normalizarJidsParticipantes(participantes);
			if (jids.length === 0) {
				throw new GrupoComunidadeError(
					"validacao",
					"Escolha pelo menos um participante.",
				);
			}
			const resultados = await chamar(() =>
				socket.groupParticipantsUpdate(validarJidGrupo(jid), jids, acao),
			);
			return mapearResultados(resultados);
		},

		async pedidosEntradaGrupo(
			deviceId: string,
			jid: string,
		): Promise<{ jid: string }[]> {
			const socket = socketConectado(deviceId);
			const pedidos = await chamar(() =>
				socket.groupRequestParticipantsList(validarJidGrupo(jid)),
			);
			return pedidos
				.map((pedido) => ({ jid: pedido.jid ?? "" }))
				.filter((pedido) => pedido.jid);
		},

		async responderPedidosEntradaGrupo(
			deviceId: string,
			jid: string,
			participantes: string[],
			acao: "approve" | "reject",
		): Promise<ResultadoParticipante[]> {
			const socket = socketConectado(deviceId);
			const resultados = await chamar(() =>
				socket.groupRequestParticipantsUpdate(
					validarJidGrupo(jid),
					normalizarJidsParticipantes(participantes),
					acao,
				),
			);
			return mapearResultados(resultados);
		},

		async enviarTextoGrupo(
			deviceId: string,
			jid: string,
			texto: string,
		): Promise<{ mensagemId?: string }> {
			const socket = socketConectado(deviceId);
			const conteudo = texto.trim();
			if (!conteudo) {
				throw new GrupoComunidadeError(
					"validacao",
					"Escreva a mensagem antes de enviar.",
				);
			}
			const resultado = await chamar(() =>
				socket.sendMessage(validarJidGrupo(jid), { text: conteudo }),
			);
			return { mensagemId: resultado?.key?.id ?? undefined };
		},

		// ---- Comunidades --------------------------------------------------
		async listarComunidades(deviceId: string): Promise<ComunidadeInfo[]> {
			const socket = socketConectado(deviceId);
			const [comunidades, grupos] = await Promise.all([
				chamar(() => socket.communityFetchAllParticipating()),
				chamar(() => socket.groupFetchAllParticipating()).catch(
					() => ({}) as Record<string, GroupMetadata>,
				),
			]);
			const gruposInfo = Object.values(grupos).map(mapearMetadata);
			const resultado: ComunidadeInfo[] = [];
			for (const metadata of Object.values(comunidades)) {
				resultado.push(await detalharComunidade(socket, metadata, gruposInfo));
			}
			return resultado;
		},

		async obterComunidade(
			deviceId: string,
			jid: string,
		): Promise<ComunidadeInfo> {
			const socket = socketConectado(deviceId);
			const comunidadeJid = validarJidGrupo(jid);
			const [metadata, grupos] = await Promise.all([
				chamar(() => socket.communityMetadata(comunidadeJid)),
				chamar(() => socket.groupFetchAllParticipating()).catch(
					() => ({}) as Record<string, GroupMetadata>,
				),
			]);
			return detalharComunidade(
				socket,
				metadata,
				Object.values(grupos).map(mapearMetadata),
			);
		},

		async criarComunidade(
			deviceId: string,
			entrada: { nome: string; descricao?: string },
		): Promise<ComunidadeInfo> {
			const socket = socketConectado(deviceId);
			const nome = entrada.nome.trim();
			if (!nome) {
				throw new GrupoComunidadeError(
					"validacao",
					"Informe o nome da comunidade.",
				);
			}
			const metadata = await chamar(() =>
				socket.communityCreate(nome, entrada.descricao?.trim() ?? ""),
			);
			if (!metadata) {
				throw new GrupoComunidadeError(
					"falha_whatsapp",
					"O WhatsApp criou a comunidade, mas não retornou os dados dela. Sincronize as comunidades para vê-la na lista.",
				);
			}
			return detalharComunidade(socket, metadata, []);
		},

		async criarSubgrupo(
			deviceId: string,
			comunidadeJid: string,
			entrada: { nome: string; participantes: string[] },
		): Promise<GrupoInfo> {
			const socket = socketConectado(deviceId);
			const nome = entrada.nome.trim();
			if (!nome) {
				throw new GrupoComunidadeError(
					"validacao",
					"Informe o nome do subgrupo.",
				);
			}
			const metadata = await chamar(() =>
				socket.communityCreateGroup(
					nome,
					normalizarJidsParticipantes(entrada.participantes),
					validarJidGrupo(comunidadeJid),
				),
			);
			if (!metadata) {
				throw new GrupoComunidadeError(
					"falha_whatsapp",
					"O WhatsApp criou o subgrupo, mas não retornou os dados dele. Sincronize para vê-lo na lista.",
				);
			}
			return mapearMetadata(metadata);
		},

		async vincularGrupo(
			deviceId: string,
			comunidadeJid: string,
			grupoJid: string,
		): Promise<void> {
			const socket = socketConectado(deviceId);
			await chamar(() =>
				socket.communityLinkGroup(
					validarJidGrupo(grupoJid),
					validarJidGrupo(comunidadeJid),
				),
			);
		},

		async desvincularGrupo(
			deviceId: string,
			comunidadeJid: string,
			grupoJid: string,
		): Promise<void> {
			const socket = socketConectado(deviceId);
			await chamar(() =>
				socket.communityUnlinkGroup(
					validarJidGrupo(grupoJid),
					validarJidGrupo(comunidadeJid),
				),
			);
		},

		async sairDaComunidade(deviceId: string, jid: string): Promise<void> {
			const socket = socketConectado(deviceId);
			await chamar(() => socket.communityLeave(validarJidGrupo(jid)));
		},

		async atualizarComunidade(
			deviceId: string,
			jid: string,
			entrada: { nome?: string; descricao?: string },
		): Promise<void> {
			const socket = socketConectado(deviceId);
			const comunidadeJid = validarJidGrupo(jid);
			if (entrada.nome !== undefined) {
				const nome = entrada.nome.trim();
				if (!nome) {
					throw new GrupoComunidadeError(
						"validacao",
						"O nome da comunidade não pode ficar vazio.",
					);
				}
				await chamar(() => socket.communityUpdateSubject(comunidadeJid, nome));
			}
			if (entrada.descricao !== undefined) {
				await chamar(() =>
					socket.communityUpdateDescription(
						comunidadeJid,
						entrada.descricao?.trim() || undefined,
					),
				);
			}
		},

		async configurarComunidade(
			deviceId: string,
			jid: string,
			config: ConfiguracoesGrupo,
		): Promise<void> {
			const socket = socketConectado(deviceId);
			await aplicarConfiguracoes(
				configuracoesDeComunidade(socket, validarJidGrupo(jid)),
				config,
			);
		},

		async atualizarParticipantesComunidade(
			deviceId: string,
			jid: string,
			participantes: string[],
			acao: Extract<ParticipantAction, "add" | "remove" | "promote" | "demote">,
		): Promise<ResultadoParticipante[]> {
			const socket = socketConectado(deviceId);
			const jids = normalizarJidsParticipantes(participantes);
			if (jids.length === 0) {
				throw new GrupoComunidadeError(
					"validacao",
					"Escolha pelo menos um participante.",
				);
			}
			const resultados = await chamar(() =>
				socket.communityParticipantsUpdate(validarJidGrupo(jid), jids, acao),
			);
			return mapearResultados(resultados);
		},

		async conviteComunidade(
			deviceId: string,
			jid: string,
		): Promise<{ codigo: string; link: string }> {
			const socket = socketConectado(deviceId);
			const codigo = await chamar(() =>
				socket.communityInviteCode(validarJidGrupo(jid)),
			);
			if (!codigo) {
				throw new GrupoComunidadeError(
					"falha_whatsapp",
					"O WhatsApp não retornou o link de convite da comunidade. Normalmente só administradores conseguem ver o link.",
				);
			}
			return { codigo, link: linkConvite(codigo) };
		},

		async redefinirConviteComunidade(
			deviceId: string,
			jid: string,
		): Promise<{ codigo: string; link: string }> {
			const socket = socketConectado(deviceId);
			const codigo = await chamar(() =>
				socket.communityRevokeInvite(validarJidGrupo(jid)),
			);
			if (!codigo) {
				throw new GrupoComunidadeError(
					"falha_whatsapp",
					"O WhatsApp não retornou o novo link de convite da comunidade.",
				);
			}
			return { codigo, link: linkConvite(codigo) };
		},

		/**
		 * Envia texto no grupo de avisos da comunidade. Se o JID do grupo de
		 * avisos não for informado, ele é descoberto entre os grupos
		 * participantes (isCommunityAnnounce + linkedParent). Sem grupo de
		 * avisos identificável, o erro é explícito — nunca envia para o JID
		 * da comunidade fingindo que é o grupo de avisos.
		 */
		async enviarMensagemAvisos(
			deviceId: string,
			comunidadeJid: string,
			texto: string,
			grupoAvisosJid?: string,
		): Promise<{ mensagemId?: string; grupoAvisosJid: string }> {
			const socket = socketConectado(deviceId);
			const comunidade = validarJidGrupo(comunidadeJid);
			let avisosJid = grupoAvisosJid
				? validarJidGrupo(grupoAvisosJid)
				: undefined;
			if (!avisosJid) {
				const grupos = await chamar(() => socket.groupFetchAllParticipating());
				avisosJid = Object.values(grupos)
					.map(mapearMetadata)
					.find(
						(grupo) =>
							grupo.ehGrupoAvisos && grupo.comunidadePaiJid === comunidade,
					)?.jid;
			}
			if (!avisosJid) {
				throw new GrupoComunidadeError(
					"avisos_nao_encontrado",
					"Não foi possível identificar o grupo de avisos desta comunidade no WhatsApp. Sincronize grupos e comunidades e tente de novo; se continuar, envie pelo aplicativo do WhatsApp.",
				);
			}
			const conteudo = texto.trim();
			if (!conteudo) {
				throw new GrupoComunidadeError(
					"validacao",
					"Escreva a mensagem antes de enviar.",
				);
			}
			const resultado = await chamar(() =>
				socket.sendMessage(avisosJid, { text: conteudo }),
			);
			return {
				mensagemId: resultado?.key?.id ?? undefined,
				grupoAvisosJid: avisosJid,
			};
		},

		/** Sincronização completa: grupos + comunidades com subgrupos/avisos. */
		async sincronizarTudo(deviceId: string): Promise<{
			grupos: GrupoInfo[];
			comunidades: ComunidadeInfo[];
		}> {
			const socket = socketConectado(deviceId);
			const [gruposRaw, comunidadesRaw] = await Promise.all([
				chamar(() => socket.groupFetchAllParticipating()),
				chamar(() => socket.communityFetchAllParticipating()),
			]);
			const grupos = Object.values(gruposRaw).map(mapearMetadata);
			const comunidades: ComunidadeInfo[] = [];
			for (const metadata of Object.values(comunidadesRaw)) {
				comunidades.push(await detalharComunidade(socket, metadata, grupos));
			}
			return { grupos, comunidades };
		},
	};
}
