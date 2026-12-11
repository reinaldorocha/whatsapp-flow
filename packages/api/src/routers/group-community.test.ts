import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
	createGrupoComunidadeService,
	GrupoComunidadeError,
	linkConvite,
} from "@whatsapp-flow/whatsapp/group-community-service";
import type { GroupMetadata } from "baileys";
import { expectTRPCError, makeCurrentUser, makeSession } from "../test/helpers";

process.env.DATABASE_URL ??=
	"postgres://usuario:senha@localhost:5432/crm_teste";
process.env.AUTH_SECRET ??= "x".repeat(32);
process.env.AUTH_URL ??= "http://localhost:3000";
process.env.CORS_ORIGIN ??= "http://localhost:3001";
process.env.META_WEBHOOK_VERIFY_TOKEN ??= "verify-token";
process.env.NODE_ENV = "test";

const GRUPO = "120207111111111111@g.us";
const COMUNIDADE = "120207222222222222@g.us";
const AVISOS = "120207333333333333@g.us";

function metadata(parcial: Partial<GroupMetadata> = {}): GroupMetadata {
	return {
		id: GRUPO,
		subject: "Clientes VIP",
		owner: "5586999990001@s.whatsapp.net",
		size: 2,
		participants: [
			{ id: "5586999990001@s.whatsapp.net", admin: "superadmin" },
			{ id: "5586999990002@s.whatsapp.net" },
		],
		...parcial,
	} as GroupMetadata;
}

const chamadasSocket: [string, ...unknown[]][] = [];
function registrar(nome: string, resultado: unknown) {
	return (...args: unknown[]) => {
		chamadasSocket.push([nome, ...args]);
		return Promise.resolve(resultado);
	};
}

const socketFake = {
	groupMetadata: registrar("groupMetadata", metadata()),
	groupCreate: registrar("groupCreate", metadata()),
	groupLeave: registrar("groupLeave", undefined),
	groupUpdateSubject: registrar("groupUpdateSubject", undefined),
	groupUpdateDescription: registrar("groupUpdateDescription", undefined),
	groupParticipantsUpdate: registrar("groupParticipantsUpdate", [
		{ status: "200", jid: "5586999990002@s.whatsapp.net" },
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
	}),
	groupRequestParticipantsList: registrar("groupRequestParticipantsList", []),
	groupRequestParticipantsUpdate: registrar(
		"groupRequestParticipantsUpdate",
		[],
	),
	communityMetadata: registrar(
		"communityMetadata",
		metadata({ id: COMUNIDADE, subject: "Comunidade", isCommunity: true }),
	),
	communityCreate: registrar(
		"communityCreate",
		metadata({ id: COMUNIDADE, subject: "Nova", isCommunity: true }),
	),
	communityCreateGroup: registrar(
		"communityCreateGroup",
		metadata({ id: GRUPO, subject: "Sub", linkedParent: COMUNIDADE }),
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
		linkedGroups: [{ id: AVISOS, subject: "Avisos", size: 10 }],
	}),
	communityFetchAllParticipating: registrar("communityFetchAllParticipating", {
		[COMUNIDADE]: metadata({
			id: COMUNIDADE,
			subject: "Comunidade",
			isCommunity: true,
		}),
	}),
	communityParticipantsUpdate: registrar("communityParticipantsUpdate", [
		{ status: "200", jid: "5586999990002@s.whatsapp.net" },
	]),
	communityInviteCode: registrar("communityInviteCode", "Com123"),
	communityRevokeInvite: registrar("communityRevokeInvite", "Com456"),
	communitySettingUpdate: registrar("communitySettingUpdate", undefined),
	communityMemberAddMode: registrar("communityMemberAddMode", undefined),
	communityJoinApprovalMode: registrar("communityJoinApprovalMode", undefined),
	updateProfilePicture: registrar("updateProfilePicture", undefined),
	removeProfilePicture: registrar("removeProfilePicture", undefined),
	profilePictureUrl: registrar("profilePictureUrl", undefined),
	sendMessage: registrar("sendMessage", { key: { id: "msg-1" } }),
};

let conexaoAtual: unknown = {
	provider: "baileys",
	status: "connected",
	socket: socketFake,
};

mock.module("@whatsapp-flow/whatsapp", () => ({
	connectionManager: {
		getConnection: () => conexaoAtual,
	},
	createGrupoComunidadeService,
	GrupoComunidadeError,
	linkConvite,
}));

const { groupRouter } = await import("./group");
const { communityRouter } = await import("./community");

/** Banco falso: fila de resultados de SELECT + cadeias insert/update/delete. */
function criarDbFake(selects: unknown[][]) {
	const fila = [...selects];
	const gravacoes: { tipo: string; valores?: unknown }[] = [];
	function consulta() {
		const resultado = fila.shift() ?? [];
		const cadeia: Record<string, unknown> = {};
		for (const metodo of [
			"from",
			"innerJoin",
			"leftJoin",
			"where",
			"orderBy",
		]) {
			cadeia[metodo] = () => cadeia;
		}
		cadeia.limit = () => Promise.resolve(resultado);
		// biome-ignore lint/suspicious/noThenProperty: cadeia falsa do Drizzle precisa ser thenable
		cadeia.then = (
			resolve: (valor: unknown) => unknown,
			reject?: (erro: unknown) => unknown,
		) => Promise.resolve(resultado).then(resolve, reject);
		return cadeia;
	}
	function escrita(tipo: string) {
		const cadeia: Record<string, unknown> = {};
		cadeia.values = (valores: unknown) => {
			gravacoes.push({ tipo, valores });
			return cadeia;
		};
		cadeia.set = (valores: unknown) => {
			gravacoes.push({ tipo, valores });
			return cadeia;
		};
		cadeia.where = () => cadeia;
		cadeia.onConflictDoUpdate = () => cadeia;
		cadeia.onConflictDoNothing = () => cadeia;
		cadeia.returning = () => Promise.resolve([{ id: "salvo-1" }]);
		// biome-ignore lint/suspicious/noThenProperty: cadeia falsa do Drizzle precisa ser thenable
		cadeia.then = (
			resolve: (valor: unknown) => unknown,
			reject?: (erro: unknown) => unknown,
		) => Promise.resolve(undefined).then(resolve, reject);
		return cadeia;
	}
	return {
		db: {
			select: () => consulta(),
			insert: () => escrita("insert"),
			update: () => escrita("update"),
			delete: () => escrita("delete"),
		},
		gravacoes,
	};
}

function chamadores(selects: unknown[][]) {
	const { db, gravacoes } = criarDbFake([[makeCurrentUser()], ...selects]);
	const ctx = {
		auth: null,
		session: makeSession(),
		db,
		requestIp: "127.0.0.1",
		requestUserAgent: "bun-test",
	} as never;
	return {
		grupos: groupRouter.createCaller(ctx),
		comunidades: communityRouter.createCaller(ctx),
		gravacoes,
	};
}

const deviceBaileys = {
	id: "dev-1",
	tenantId: "org-1",
	provider: "baileys",
	status: "connected",
	name: "Loja",
};
const grupoRow = {
	id: "grupo-1",
	deviceId: "dev-1",
	jid: GRUPO,
	subject: "Clientes VIP",
	description: null,
	ownerJid: "5586999990001@s.whatsapp.net",
	participantCount: 2,
	isMember: true,
	provider: "baileys",
	tenantId: "org-1",
};
const comunidadeRow = {
	id: "comunidade-1",
	deviceId: "dev-1",
	jid: COMUNIDADE,
	nome: "Comunidade",
	descricao: null,
	donoJid: "5586999990001@s.whatsapp.net",
	totalParticipantes: 10,
	grupoAvisosJid: AVISOS,
	ehMembro: true,
	provider: "baileys",
	tenantId: "org-1",
};

beforeEach(() => {
	chamadasSocket.length = 0;
	conexaoAtual = {
		provider: "baileys",
		status: "connected",
		socket: socketFake,
	};
});

describe("group.criar / gestão", () => {
	test("cria grupo no Baileys e persiste", async () => {
		const { grupos, gravacoes } = chamadores([[deviceBaileys]]);
		const criado = await grupos.criar({
			deviceId: "dev-1",
			tenantId: "org-1",
			nome: "Clientes VIP",
			participantes: ["5586999990002"],
		});
		expect(criado.id).toBe("salvo-1");
		expect(criado.jid).toBe(GRUPO);
		expect(chamadasSocket).toContainEqual([
			"groupCreate",
			"Clientes VIP",
			["5586999990002@s.whatsapp.net"],
		]);
		expect(gravacoes.some((g) => g.tipo === "insert")).toBe(true);
	});

	test("dispositivo Meta oficial: erro claro e nenhuma chamada ao WhatsApp", async () => {
		const { grupos } = chamadores([
			[{ ...deviceBaileys, provider: "meta_cloud" }],
		]);
		await expectTRPCError(
			grupos.criar({
				deviceId: "dev-1",
				nome: "X",
				participantes: ["5586999990002"],
			}),
			"PRECONDITION_FAILED",
			"API oficial da Meta não suporta grupos",
		);
		expect(chamadasSocket).toHaveLength(0);
	});

	test("dispositivo desconectado: erro claro", async () => {
		conexaoAtual = {
			provider: "baileys",
			status: "disconnected",
			socket: socketFake,
		};
		const { grupos } = chamadores([[deviceBaileys]]);
		await expectTRPCError(
			grupos.criar({
				deviceId: "dev-1",
				nome: "X",
				participantes: ["5586999990002"],
			}),
			"PRECONDITION_FAILED",
			"não está conectado",
		);
	});

	test("grupo de outro usuário/organização não é encontrado", async () => {
		const { grupos } = chamadores([[]]);
		await expectTRPCError(
			grupos.sair({ groupId: "grupo-alheio", tenantId: "org-1" }),
			"NOT_FOUND",
			"Grupo não encontrado",
		);
		expect(chamadasSocket).toHaveLength(0);
	});

	test("promover participante e sincronizar cópia local", async () => {
		const { grupos } = chamadores([[grupoRow]]);
		const resultado = await grupos.participantesAtualizar({
			groupId: "grupo-1",
			tenantId: "org-1",
			participantes: ["5586999990002"],
			acao: "promover",
		});
		expect(resultado.resultados[0]?.ok).toBe(true);
		expect(resultado.sincronizado).toBe(true);
		expect(chamadasSocket).toContainEqual([
			"groupParticipantsUpdate",
			GRUPO,
			["5586999990002@s.whatsapp.net"],
			"promote",
		]);
	});

	test("configurar e convite", async () => {
		const { grupos } = chamadores([[grupoRow]]);
		await grupos.configurar({
			groupId: "grupo-1",
			configuracoes: { somenteAdminsEnviam: true, somenteAdminsEditam: false },
		});
		expect(chamadasSocket).toContainEqual([
			"groupSettingUpdate",
			GRUPO,
			"announcement",
		]);
		expect(chamadasSocket).toContainEqual([
			"groupSettingUpdate",
			GRUPO,
			"unlocked",
		]);

		const segundo = chamadores([[grupoRow]]);
		const convite = await segundo.grupos.convite({ groupId: "grupo-1" });
		expect(convite.link).toBe("https://chat.whatsapp.com/AbC123");
	});

	test("sincronizarTudo persiste grupos e comunidades com contagens", async () => {
		const { grupos } = chamadores([[deviceBaileys]]);
		const resultado = await grupos.sincronizarTudo({
			deviceId: "dev-1",
			tenantId: "org-1",
		});
		expect(resultado).toEqual({
			sucesso: true,
			grupos: 2,
			comunidades: 1,
			subgrupos: 1,
		});
	});
});

describe("community.*", () => {
	test("criar comunidade persiste e retorna subgrupos/avisos", async () => {
		const { comunidades } = chamadores([[deviceBaileys]]);
		const criada = await comunidades.criar({
			deviceId: "dev-1",
			tenantId: "org-1",
			nome: "Nova",
			descricao: "Descrição",
		});
		expect(criada.id).toBe("salvo-1");
		expect(criada.jid).toBe(COMUNIDADE);
		expect(chamadasSocket).toContainEqual([
			"communityCreate",
			"Nova",
			"Descrição",
		]);
	});

	test("enviarAvisos envia no grupo de avisos conhecido", async () => {
		const { comunidades } = chamadores([[comunidadeRow]]);
		const resultado = await comunidades.enviarAvisos({
			communityId: "comunidade-1",
			tenantId: "org-1",
			texto: "Promoção hoje!",
		});
		expect(resultado.grupoAvisosJid).toBe(AVISOS);
		expect(chamadasSocket).toContainEqual([
			"sendMessage",
			AVISOS,
			{ text: "Promoção hoje!" },
		]);
	});

	test("criarSubgrupo vincula à comunidade", async () => {
		const { comunidades } = chamadores([[comunidadeRow]]);
		const sub = await comunidades.criarSubgrupo({
			communityId: "comunidade-1",
			nome: "Suporte",
			participantes: ["5586999990002"],
		});
		expect(sub.groupId).toBe("salvo-1");
		expect(chamadasSocket).toContainEqual([
			"communityCreateGroup",
			"Suporte",
			["5586999990002@s.whatsapp.net"],
			COMUNIDADE,
		]);
	});

	test("comunidade em dispositivo Meta: gestão recusada com aviso", async () => {
		const { comunidades } = chamadores([
			[{ ...comunidadeRow, provider: "meta_cloud" }],
		]);
		await expectTRPCError(
			comunidades.enviarAvisos({
				communityId: "comunidade-1",
				texto: "Oi",
			}),
			"PRECONDITION_FAILED",
			"API oficial da Meta não suporta",
		);
		expect(chamadasSocket).toHaveLength(0);
	});

	test("detalhe retorna subgrupos, participantes e link de convite", async () => {
		const { comunidades } = chamadores([
			[comunidadeRow],
			[{ ...comunidadeRow, codigoConvite: "Com123" }],
			[{ id: "sub-1", grupoJid: AVISOS, nome: "Avisos", ehGrupoAvisos: true }],
			[
				{
					id: "p-1",
					jid: "5586999990001@s.whatsapp.net",
					nome: "Dona",
					papel: "dono",
				},
			],
		]);
		const detalhe = await comunidades.detalhe({
			communityId: "comunidade-1",
			tenantId: "org-1",
		});
		expect(detalhe.subgrupos).toHaveLength(1);
		expect(detalhe.participantes[0]?.papel).toBe("dono");
		expect(detalhe.linkConvite).toBe("https://chat.whatsapp.com/Com123");
		expect(detalhe.suportaGestao).toBe(true);
	});
});
