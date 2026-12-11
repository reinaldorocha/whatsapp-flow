import { describe, expect, mock, test } from "bun:test";
import type { GroupMetadata } from "baileys";
import {
	createGrupoComunidadeService,
	GrupoComunidadeError,
	type GrupoComunidadeSocket,
	mapearMetadata,
	normalizarJidParticipante,
} from "./group-community-service";

const GRUPO = "120207111111111111@g.us";
const COMUNIDADE = "120207222222222222@g.us";
const AVISOS = "120207333333333333@g.us";
const SUBGRUPO = "120207444444444444@g.us";

function metadata(parcial: Partial<GroupMetadata> = {}): GroupMetadata {
	return {
		id: GRUPO,
		subject: "Clientes VIP",
		desc: "Grupo de clientes",
		owner: "5586999990001@s.whatsapp.net",
		size: 3,
		announce: true,
		restrict: false,
		memberAddMode: true,
		joinApprovalMode: false,
		participants: [
			{
				id: "5586999990001@s.whatsapp.net",
				name: "Dona",
				admin: "superadmin",
			},
			{ id: "5586999990002@s.whatsapp.net", notify: "Admin", admin: "admin" },
			{ id: "5586999990003@s.whatsapp.net" },
		],
		...parcial,
	} as GroupMetadata;
}

function socketFake() {
	const chamadas: [string, ...unknown[]][] = [];
	const registrar =
		(nome: string, resultado: unknown) =>
		(...args: unknown[]) => {
			chamadas.push([nome, ...args]);
			return Promise.resolve(resultado);
		};
	const socket = {
		groupMetadata: registrar("groupMetadata", metadata()),
		groupCreate: registrar("groupCreate", metadata()),
		groupLeave: registrar("groupLeave", undefined),
		groupUpdateSubject: registrar("groupUpdateSubject", undefined),
		groupUpdateDescription: registrar("groupUpdateDescription", undefined),
		groupParticipantsUpdate: registrar("groupParticipantsUpdate", [
			{ status: "200", jid: "5586999990002@s.whatsapp.net" },
			{ status: "403", jid: "5586999990004@s.whatsapp.net" },
		]),
		groupInviteCode: registrar("groupInviteCode", "AbC123"),
		groupRevokeInvite: registrar("groupRevokeInvite", "XyZ789"),
		groupSettingUpdate: registrar("groupSettingUpdate", undefined),
		groupMemberAddMode: registrar("groupMemberAddMode", undefined),
		groupJoinApprovalMode: registrar("groupJoinApprovalMode", undefined),
		groupFetchAllParticipating: registrar("groupFetchAllParticipating", {
			[GRUPO]: metadata(),
			[AVISOS]: metadata({
				id: AVISOS,
				subject: "Avisos",
				isCommunityAnnounce: true,
				linkedParent: COMUNIDADE,
			}),
			[SUBGRUPO]: metadata({
				id: SUBGRUPO,
				subject: "Suporte",
				linkedParent: COMUNIDADE,
			}),
		}),
		groupRequestParticipantsList: registrar("groupRequestParticipantsList", [
			{ jid: "5586999990005@s.whatsapp.net" },
		]),
		groupRequestParticipantsUpdate: registrar(
			"groupRequestParticipantsUpdate",
			[{ status: "200", jid: "5586999990005@s.whatsapp.net" }],
		),
		communityMetadata: registrar(
			"communityMetadata",
			metadata({
				id: COMUNIDADE,
				subject: "Comunidade Loja",
				isCommunity: true,
			}),
		),
		communityCreate: registrar(
			"communityCreate",
			metadata({ id: COMUNIDADE, subject: "Nova", isCommunity: true }),
		),
		communityCreateGroup: registrar(
			"communityCreateGroup",
			metadata({ id: SUBGRUPO, subject: "Novo sub", linkedParent: COMUNIDADE }),
		),
		communityLeave: registrar("communityLeave", undefined),
		communityUpdateSubject: registrar("communityUpdateSubject", undefined),
		communityUpdateDescription: registrar(
			"communityUpdateDescription",
			undefined,
		),
		communityLinkGroup: registrar("communityLinkGroup", undefined),
		communityUnlinkGroup: registrar("communityUnlinkGroup", undefined),
		communityFetchLinkedGroups: registrar("communityFetchLinkedGroups", {
			communityJid: COMUNIDADE,
			isCommunity: true,
			linkedGroups: [
				{ id: SUBGRUPO, subject: "Suporte", size: 10 },
				{ id: AVISOS, subject: "Avisos", size: 50 },
			],
		}),
		communityFetchAllParticipating: registrar(
			"communityFetchAllParticipating",
			{
				[COMUNIDADE]: metadata({
					id: COMUNIDADE,
					subject: "Comunidade Loja",
					isCommunity: true,
				}),
			},
		),
		communityParticipantsUpdate: registrar("communityParticipantsUpdate", [
			{ status: "200", jid: "5586999990002@s.whatsapp.net" },
		]),
		communityInviteCode: registrar("communityInviteCode", "Com123"),
		communityRevokeInvite: registrar("communityRevokeInvite", "Com456"),
		communitySettingUpdate: registrar("communitySettingUpdate", undefined),
		communityMemberAddMode: registrar("communityMemberAddMode", undefined),
		communityJoinApprovalMode: registrar(
			"communityJoinApprovalMode",
			undefined,
		),
		updateProfilePicture: registrar("updateProfilePicture", undefined),
		removeProfilePicture: registrar("removeProfilePicture", undefined),
		profilePictureUrl: registrar(
			"profilePictureUrl",
			"https://exemplo.com/foto.jpg",
		),
		sendMessage: registrar("sendMessage", { key: { id: "msg-1" } }),
	};
	return { socket: socket as unknown as GrupoComunidadeSocket, chamadas };
}

function servicoCom(socket: GrupoComunidadeSocket) {
	return createGrupoComunidadeService({
		resolverConexao: () => ({
			provider: "baileys",
			status: "connected",
			socket,
		}),
	});
}

describe("mapeamento de metadata", () => {
	test("papéis dono/admin/membro e configurações", () => {
		const info = mapearMetadata(metadata());
		expect(info.participantes.map((p) => p.papel)).toEqual([
			"dono",
			"admin",
			"membro",
		]);
		expect(info.somenteAdminsEnviam).toBe(true);
		expect(info.somenteAdminsEditam).toBe(false);
		expect(info.membrosAdicionam).toBe(true);
		expect(info.totalParticipantes).toBe(3);
	});

	test("normaliza telefone e rejeita participante inválido", () => {
		expect(normalizarJidParticipante("+55 (86) 99999-0002")).toBe(
			"5586999990002@s.whatsapp.net",
		);
		expect(normalizarJidParticipante("123@lid")).toBe("123@lid");
		expect(() => normalizarJidParticipante("abc")).toThrow(
			GrupoComunidadeError,
		);
	});
});

describe("gestão de grupo", () => {
	test("criar, sair, editar nome/descrição/foto e configurações", async () => {
		const { socket, chamadas } = socketFake();
		const servico = servicoCom(socket);

		const criado = await servico.criarGrupo("dev-1", {
			nome: " Clientes VIP ",
			participantes: ["5586999990002", "5586999990002@s.whatsapp.net"],
		});
		expect(criado.jid).toBe(GRUPO);
		expect(chamadas).toContainEqual([
			"groupCreate",
			"Clientes VIP",
			["5586999990002@s.whatsapp.net"],
		]);

		await servico.atualizarGrupo("dev-1", GRUPO, {
			nome: "Novo nome",
			descricao: "Nova descrição",
		});
		await servico.atualizarFotoGrupo("dev-1", GRUPO, {
			url: "https://exemplo.com/logo.png",
		});
		await servico.atualizarFotoGrupo("dev-1", GRUPO, {
			base64: Buffer.from("img").toString("base64"),
		});
		await servico.removerFotoGrupo("dev-1", GRUPO);
		await servico.configurarGrupo("dev-1", GRUPO, {
			somenteAdminsEnviam: false,
			somenteAdminsEditam: true,
			membrosAdicionam: false,
			aprovacaoEntrada: true,
		});
		await servico.sairDoGrupo("dev-1", GRUPO);

		expect(chamadas).toContainEqual(["groupUpdateSubject", GRUPO, "Novo nome"]);
		expect(chamadas).toContainEqual([
			"groupUpdateDescription",
			GRUPO,
			"Nova descrição",
		]);
		expect(chamadas).toContainEqual([
			"groupSettingUpdate",
			GRUPO,
			"not_announcement",
		]);
		expect(chamadas).toContainEqual(["groupSettingUpdate", GRUPO, "locked"]);
		expect(chamadas).toContainEqual(["groupMemberAddMode", GRUPO, "admin_add"]);
		expect(chamadas).toContainEqual(["groupJoinApprovalMode", GRUPO, "on"]);
		expect(chamadas).toContainEqual(["groupLeave", GRUPO]);
	});

	test("convite: ver e redefinir retornam link completo", async () => {
		const { socket } = socketFake();
		const servico = servicoCom(socket);
		expect(await servico.conviteGrupo("dev-1", GRUPO)).toEqual({
			codigo: "AbC123",
			link: "https://chat.whatsapp.com/AbC123",
		});
		expect(await servico.redefinirConviteGrupo("dev-1", GRUPO)).toEqual({
			codigo: "XyZ789",
			link: "https://chat.whatsapp.com/XyZ789",
		});
	});

	test("participantes: adicionar/remover/promover/rebaixar com resultado por pessoa", async () => {
		const { socket, chamadas } = socketFake();
		const servico = servicoCom(socket);
		for (const acao of ["add", "remove", "promote", "demote"] as const) {
			const resultados = await servico.atualizarParticipantesGrupo(
				"dev-1",
				GRUPO,
				["5586999990002"],
				acao,
			);
			expect(resultados[0]).toEqual({
				jid: "5586999990002@s.whatsapp.net",
				status: "200",
				ok: true,
			});
			expect(resultados[1]?.ok).toBe(false);
			expect(chamadas).toContainEqual([
				"groupParticipantsUpdate",
				GRUPO,
				["5586999990002@s.whatsapp.net"],
				acao,
			]);
		}
	});

	test("validações: nome vazio, sem participantes, foto não-https, jid inválido", async () => {
		const { socket } = socketFake();
		const servico = servicoCom(socket);
		await expect(
			servico.criarGrupo("dev-1", {
				nome: " ",
				participantes: ["5586999990002"],
			}),
		).rejects.toMatchObject({ codigo: "validacao" });
		await expect(
			servico.criarGrupo("dev-1", { nome: "X", participantes: [] }),
		).rejects.toMatchObject({ codigo: "validacao" });
		await expect(
			servico.atualizarFotoGrupo("dev-1", GRUPO, {
				url: "http://exemplo.com/x.png",
			}),
		).rejects.toMatchObject({ codigo: "validacao" });
		await expect(
			servico.sairDoGrupo("dev-1", "123@s.whatsapp.net"),
		).rejects.toMatchObject({ codigo: "validacao" });
	});
});

describe("comunidades", () => {
	test("listar com subgrupos e grupo de avisos identificado", async () => {
		const { socket } = socketFake();
		const comunidades = await servicoCom(socket).listarComunidades("dev-1");
		expect(comunidades).toHaveLength(1);
		expect(comunidades[0]?.grupoAvisosJid).toBe(AVISOS);
		expect(
			comunidades[0]?.subgrupos.find((g) => g.jid === AVISOS)?.ehGrupoAvisos,
		).toBe(true);
		expect(
			comunidades[0]?.subgrupos.find((g) => g.jid === SUBGRUPO)?.ehGrupoAvisos,
		).toBe(false);
	});

	test("criar comunidade, criar/vincular/desvincular subgrupo, participantes e convite", async () => {
		const { socket, chamadas } = socketFake();
		const servico = servicoCom(socket);
		const comunidade = await servico.criarComunidade("dev-1", {
			nome: "Nova",
			descricao: "Descrição",
		});
		expect(comunidade.jid).toBe(COMUNIDADE);
		const sub = await servico.criarSubgrupo("dev-1", COMUNIDADE, {
			nome: "Novo sub",
			participantes: ["5586999990002"],
		});
		expect(sub.comunidadePaiJid).toBe(COMUNIDADE);
		await servico.vincularGrupo("dev-1", COMUNIDADE, GRUPO);
		await servico.desvincularGrupo("dev-1", COMUNIDADE, GRUPO);
		await servico.atualizarParticipantesComunidade(
			"dev-1",
			COMUNIDADE,
			["5586999990002"],
			"promote",
		);
		expect((await servico.conviteComunidade("dev-1", COMUNIDADE)).link).toBe(
			"https://chat.whatsapp.com/Com123",
		);
		expect(chamadas).toContainEqual(["communityCreate", "Nova", "Descrição"]);
		expect(chamadas).toContainEqual(["communityLinkGroup", GRUPO, COMUNIDADE]);
		expect(chamadas).toContainEqual([
			"communityUnlinkGroup",
			GRUPO,
			COMUNIDADE,
		]);
		expect(chamadas).toContainEqual([
			"communityParticipantsUpdate",
			COMUNIDADE,
			["5586999990002@s.whatsapp.net"],
			"promote",
		]);
	});

	test("mensagem no grupo de avisos descobre o JID e envia lá, não na comunidade", async () => {
		const { socket, chamadas } = socketFake();
		const resultado = await servicoCom(socket).enviarMensagemAvisos(
			"dev-1",
			COMUNIDADE,
			"Promoção hoje!",
		);
		expect(resultado).toEqual({ mensagemId: "msg-1", grupoAvisosJid: AVISOS });
		expect(chamadas).toContainEqual([
			"sendMessage",
			AVISOS,
			{ text: "Promoção hoje!" },
		]);
	});

	test("sem grupo de avisos identificável, erro honesto e nada é enviado", async () => {
		const { socket, chamadas } = socketFake();
		(
			socket as { groupFetchAllParticipating: unknown }
		).groupFetchAllParticipating = mock(() =>
			Promise.resolve({ [GRUPO]: metadata() }),
		);
		await expect(
			servicoCom(socket).enviarMensagemAvisos("dev-1", COMUNIDADE, "Oi"),
		).rejects.toMatchObject({ codigo: "avisos_nao_encontrado" });
		expect(chamadas.some(([nome]) => nome === "sendMessage")).toBe(false);
	});

	test("sincronizarTudo retorna grupos e comunidades", async () => {
		const { socket } = socketFake();
		const tudo = await servicoCom(socket).sincronizarTudo("dev-1");
		expect(tudo.grupos).toHaveLength(3);
		expect(tudo.comunidades).toHaveLength(1);
		expect(tudo.comunidades[0]?.subgrupos).toHaveLength(2);
	});
});

describe("erros de provedor e conexão", () => {
	test("dispositivo Meta oficial é recusado com explicação", async () => {
		const { socket } = socketFake();
		const servico = createGrupoComunidadeService({
			resolverConexao: () => ({
				provider: "meta_cloud",
				status: "connected",
				socket,
			}),
		});
		await expect(servico.listarGrupos("dev-meta")).rejects.toMatchObject({
			codigo: "provedor_nao_suportado",
		});
		await expect(servico.listarComunidades("dev-meta")).rejects.toThrow(
			/API oficial da Meta não suporta/,
		);
	});

	test("desconectado ou sem conexão é recusado", async () => {
		const { socket } = socketFake();
		for (const conexao of [
			undefined,
			{ provider: "baileys", status: "disconnected", socket },
			{ provider: "baileys", status: "connected", socket: null },
		]) {
			const servico = createGrupoComunidadeService({
				resolverConexao: () => conexao,
			});
			await expect(
				servico.criarGrupo("dev-1", {
					nome: "X",
					participantes: ["5586999990002"],
				}),
			).rejects.toMatchObject({ codigo: "desconectado" });
		}
	});

	test("falha do WhatsApp vira erro legível em pt-BR", async () => {
		const { socket } = socketFake();
		(socket as { groupLeave: unknown }).groupLeave = mock(() =>
			Promise.reject(new Error("not-authorized")),
		);
		await expect(
			servicoCom(socket).sairDoGrupo("dev-1", GRUPO),
		).rejects.toMatchObject({ codigo: "falha_whatsapp" });
	});
});
