import {
	campaign,
	campaignEmailSetting,
	campaignRecipient,
} from "@whatsapp-flow/db/schema/campaign";
import { contact, contactTag, tag } from "@whatsapp-flow/db/schema/contact";
import {
	device,
	flow,
	flowExecutionLog,
} from "@whatsapp-flow/db/schema/device";
import { getfyReceivedEvent } from "@whatsapp-flow/db/schema/getfy";
import { inboxMessage, inboxThread } from "@whatsapp-flow/db/schema/inbox";
import { instagramAccount } from "@whatsapp-flow/db/schema/instagram";
import { smtpSetting } from "@whatsapp-flow/db/schema/settings";
import { and, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { requireTenantMembership } from "../authorization/tenant-access";
import { protectedProcedure, router } from "../index";

/**
 * Painel inicial: indicadores reais da organização, sem número inventado.
 *
 * Fonte de cada número (tudo filtrado pela organização/tenant):
 * - Contatos: linhas de `contact` dos dispositivos da organização
 *   (novos = `created_at` nos últimos 7 dias).
 * - Fluxos: `flow` da organização, por status (active/paused/draft).
 * - Mensagens enviadas hoje/7 dias:
 *   - WhatsApp e Instagram: `inbox_message` com direction='outbound',
 *     separadas pelo provider do dispositivo (instagram = Direct;
 *     baileys/meta_cloud = WhatsApp). Campanhas de WhatsApp NÃO gravam
 *     em inbox_message, então não entram aqui (aparecem em Campanhas).
 *   - E-mail: blocos "Enviar e-mail" com sucesso nas execuções
 *     (`flow_execution_log.node_results`, output `email-enviado:...`,
 *     datados pelo início da execução) + destinatários de campanha de
 *     e-mail enviados/entregues (`campaign_recipient.sent_at`).
 * - Pix (eventos do Getfy em `getfy_received_event`): gerados/pagos por
 *   evento `pix_gerado`/`pedido_pago`; pendentes = pedidos com
 *   `pix_gerado` nos últimos 30 dias e sem `pedido_pago` do mesmo
 *   pedido; recuperados (7 dias) = `pedido_pago` cujo pedido teve
 *   `pix_gerado` antes. Também conta contatos com a tag
 *   `pagamento-pendente` (receita de recuperação do guia).
 * - Campanhas ativas: status enviando/agendada/pausada, com progresso
 *   dos destinatários (enviado+entregue / total).
 * - Canais: dispositivos WhatsApp (status), contas Instagram (status e
 *   validade do token) e SMTP (configurado = host+remetente presentes
 *   no banco ou no ambiente; não testa a conexão).
 * - Recentes: últimas execuções de fluxo e últimos eventos do Getfy.
 *
 * "Hoje" é o dia no fuso America/Sao_Paulo; "7 dias" inclui hoje.
 * Sem dado, o retorno traz zeros/listas vazias e a tela mostra o estado
 * vazio honesto — nada é estimado.
 */

type Database = ReturnType<typeof import("@whatsapp-flow/db").createDb>;

export interface ContagemPeriodo {
	hoje: number;
	seteDias: number;
}

export interface CampanhaPainel {
	id: string;
	nome: string;
	canal: string;
	status: string;
	totalDestinatarios: number;
	enviados: number;
	erros: number;
	pendentes: number;
	progressoPercentual: number;
	agendadaPara: Date | null;
}

export interface PainelBruto {
	contatos: { total: number; novosSeteDias: number };
	fluxos: {
		total: number;
		ativos: number;
		pausados: number;
		rascunhos: number;
	};
	mensagens: {
		whatsapp: ContagemPeriodo & { recebidasHoje: number };
		instagram: ContagemPeriodo & { recebidasHoje: number };
		email: ContagemPeriodo;
	};
	execucoes: ContagemPeriodo & { falhasSeteDias: number };
	pix: {
		temEventos: boolean;
		gerados: ContagemPeriodo;
		pagos: ContagemPeriodo;
		pendentesTrintaDias: number;
		recuperadosSeteDias: number;
		contatosComTagPendente: number;
	};
	campanhasAtivas: Array<Omit<CampanhaPainel, "progressoPercentual">>;
	canais: {
		whatsapp: Array<{
			id: string;
			nome: string;
			provedor: string;
			status: string;
			telefone: string | null;
		}>;
		instagram: Array<{
			id: string;
			usuario: string;
			status: string;
			tokenExpiraEm: Date | null;
		}>;
		smtp: {
			configurado: boolean;
			fonte: "banco" | "ambiente" | null;
			remetente: string | null;
		};
		emailCampanhas: { configurado: boolean; remetente: string | null };
	};
	recentes: {
		execucoes: Array<{
			id: string;
			fluxoNome: string;
			status: string;
			origem: string;
			contato: string | null;
			iniciadaEm: Date;
		}>;
		eventosGetfy: Array<{
			id: string;
			evento: string;
			pedidoId: string | null;
			status: string;
			recebidoEm: Date;
		}>;
	};
}

export interface JanelasPainel {
	hoje: Date;
	seteDias: Date;
	trintaDias: Date;
}

/** Store injetável (fake nos testes, Drizzle em produção). */
export interface PainelStore {
	coletar(tenantId: string, janelas: JanelasPainel): Promise<PainelBruto>;
}

/** Início do dia (00:00) em America/Sao_Paulo para o instante dado. */
export function inicioDoDiaSaoPaulo(agora: Date): Date {
	const partes = new Intl.DateTimeFormat("en-CA", {
		timeZone: "America/Sao_Paulo",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(agora);
	const valor = (tipo: string) =>
		Number(partes.find((parte) => parte.type === tipo)?.value ?? "0");
	// São Paulo é UTC-3 o ano todo desde 2019 (sem horário de verão).
	return new Date(Date.UTC(valor("year"), valor("month") - 1, valor("day"), 3));
}

export function janelasDoPainel(agora: Date): JanelasPainel {
	const hoje = inicioDoDiaSaoPaulo(agora);
	const diaMs = 24 * 60 * 60 * 1000;
	return {
		hoje,
		seteDias: new Date(hoje.getTime() - 6 * diaMs),
		trintaDias: new Date(hoje.getTime() - 29 * diaMs),
	};
}

/** Deriva totais/progresso a partir do bruto (função pura, testável). */
export function montarPainel(bruto: PainelBruto, geradoEm: Date) {
	const campanhasAtivas: CampanhaPainel[] = bruto.campanhasAtivas.map(
		(campanha) => ({
			...campanha,
			progressoPercentual:
				campanha.totalDestinatarios > 0
					? Math.round(
							((campanha.enviados + campanha.erros) /
								campanha.totalDestinatarios) *
								100,
						)
					: 0,
		}),
	);
	return {
		geradoEm,
		contatos: bruto.contatos,
		fluxos: bruto.fluxos,
		mensagens: {
			...bruto.mensagens,
			totalHoje:
				bruto.mensagens.whatsapp.hoje +
				bruto.mensagens.instagram.hoje +
				bruto.mensagens.email.hoje,
			totalSeteDias:
				bruto.mensagens.whatsapp.seteDias +
				bruto.mensagens.instagram.seteDias +
				bruto.mensagens.email.seteDias,
		},
		execucoes: bruto.execucoes,
		pix: bruto.pix,
		campanhasAtivas,
		canais: bruto.canais,
		recentes: bruto.recentes,
	};
}

export async function obterIndicadores(
	store: PainelStore,
	tenantId: string,
	agora: Date = new Date(),
) {
	const bruto = await store.coletar(tenantId, janelasDoPainel(agora));
	return montarPainel(bruto, agora);
}

const somaSe = (condicao: ReturnType<typeof sql>) =>
	sql<number>`coalesce(sum(case when ${condicao} then 1 else 0 end), 0)::int`;

export function createPainelStore(db: Database): PainelStore {
	return {
		async coletar(tenantId, { hoje, seteDias, trintaDias }) {
			const [contatosRow] = await db
				.select({
					total: sql<number>`count(*)::int`,
					novosSeteDias: somaSe(sql`${contact.createdAt} >= ${seteDias}`),
				})
				.from(contact)
				.innerJoin(device, eq(contact.deviceId, device.id))
				.where(eq(device.tenantId, tenantId));

			const [fluxosRow] = await db
				.select({
					total: sql<number>`count(*)::int`,
					ativos: somaSe(sql`${flow.status} = 'active'`),
					pausados: somaSe(sql`${flow.status} = 'paused'`),
					rascunhos: somaSe(sql`${flow.status} = 'draft'`),
				})
				.from(flow)
				.where(eq(flow.tenantId, tenantId));

			const mensagensRows = await db
				.select({
					provedor: device.provider,
					hoje: somaSe(
						sql`${inboxMessage.direction} = 'outbound' and ${inboxMessage.createdAt} >= ${hoje}`,
					),
					seteDias: somaSe(
						sql`${inboxMessage.direction} = 'outbound' and ${inboxMessage.createdAt} >= ${seteDias}`,
					),
					recebidasHoje: somaSe(
						sql`${inboxMessage.direction} = 'inbound' and ${inboxMessage.createdAt} >= ${hoje}`,
					),
				})
				.from(inboxMessage)
				.innerJoin(inboxThread, eq(inboxMessage.threadId, inboxThread.id))
				.innerJoin(device, eq(inboxThread.deviceId, device.id))
				.where(
					and(
						eq(device.tenantId, tenantId),
						gte(inboxMessage.createdAt, seteDias),
					),
				)
				.groupBy(device.provider);
			// Instagram é o device-sombra; baileys/meta_cloud são WhatsApp.
			const canalMsg = (canal: "whatsapp" | "instagram") =>
				mensagensRows
					.filter((item) =>
						canal === "instagram"
							? item.provedor === "instagram"
							: item.provedor !== "instagram",
					)
					.reduce(
						(total, item) => ({
							hoje: total.hoje + item.hoje,
							seteDias: total.seteDias + item.seteDias,
							recebidasHoje: total.recebidasHoje + item.recebidasHoje,
						}),
						{ hoje: 0, seteDias: 0, recebidasHoje: 0 },
					);

			// E-mail de fluxo: node_results com output "email-enviado:<destino>".
			const emailFluxo = await db.execute(sql`
				select
					coalesce(sum(case when l.started_at >= ${hoje} then 1 else 0 end), 0)::int as hoje,
					count(*)::int as sete_dias
				from flow_execution_log l
				inner join flow f on f.id = l.flow_id
				cross join lateral jsonb_array_elements(
					case when jsonb_typeof(l.node_results) = 'array'
						then l.node_results else '[]'::jsonb end
				) as elem
				where f.tenant_id = ${tenantId}
					and l.started_at >= ${seteDias}
					and elem->>'status' = 'success'
					and elem->>'output' like 'email-enviado:%'
			`);
			const emailFluxoRow = (emailFluxo.rows[0] ?? {}) as {
				hoje?: number;
				sete_dias?: number;
			};

			const [emailCampanhaRow] = await db
				.select({
					hoje: somaSe(sql`${campaignRecipient.sentAt} >= ${hoje}`),
					seteDias: sql<number>`count(*)::int`,
				})
				.from(campaignRecipient)
				.innerJoin(campaign, eq(campaignRecipient.campaignId, campaign.id))
				.where(
					and(
						eq(campaign.tenantId, tenantId),
						eq(campaignRecipient.channel, "email"),
						inArray(campaignRecipient.status, ["enviado", "entregue"]),
						gte(campaignRecipient.sentAt, seteDias),
					),
				);

			const [execucoesRow] = await db
				.select({
					hoje: somaSe(sql`${flowExecutionLog.startedAt} >= ${hoje}`),
					seteDias: sql<number>`count(*)::int`,
					falhasSeteDias: somaSe(sql`${flowExecutionLog.status} = 'failed'`),
				})
				.from(flowExecutionLog)
				.innerJoin(flow, eq(flowExecutionLog.flowId, flow.id))
				.where(
					and(
						eq(flow.tenantId, tenantId),
						gte(flowExecutionLog.startedAt, seteDias),
					),
				);

			const [pixRow] = await db
				.select({
					totalEventos: sql<number>`count(*)::int`,
					geradosHoje: somaSe(
						sql`${getfyReceivedEvent.event} = 'pix_gerado' and ${getfyReceivedEvent.createdAt} >= ${hoje}`,
					),
					geradosSeteDias: somaSe(
						sql`${getfyReceivedEvent.event} = 'pix_gerado' and ${getfyReceivedEvent.createdAt} >= ${seteDias}`,
					),
					pagosHoje: somaSe(
						sql`${getfyReceivedEvent.event} = 'pedido_pago' and ${getfyReceivedEvent.createdAt} >= ${hoje}`,
					),
					pagosSeteDias: somaSe(
						sql`${getfyReceivedEvent.event} = 'pedido_pago' and ${getfyReceivedEvent.createdAt} >= ${seteDias}`,
					),
				})
				.from(getfyReceivedEvent)
				.where(eq(getfyReceivedEvent.tenantId, tenantId));

			const pixDetalhe = await db.execute(sql`
				select
					(
						select count(distinct g.order_id)::int
						from getfy_received_event g
						where g.tenant_id = ${tenantId}
							and g.event = 'pix_gerado'
							and g.order_id is not null
							and g.created_at >= ${trintaDias}
							and not exists (
								select 1 from getfy_received_event p
								where p.tenant_id = g.tenant_id
									and p.event = 'pedido_pago'
									and p.order_id = g.order_id
							)
					) as pendentes,
					(
						select count(distinct p.order_id)::int
						from getfy_received_event p
						where p.tenant_id = ${tenantId}
							and p.event = 'pedido_pago'
							and p.order_id is not null
							and p.created_at >= ${seteDias}
							and exists (
								select 1 from getfy_received_event g
								where g.tenant_id = p.tenant_id
									and g.event = 'pix_gerado'
									and g.order_id = p.order_id
									and g.created_at <= p.created_at
							)
					) as recuperados
			`);
			const pixDetalheRow = (pixDetalhe.rows[0] ?? {}) as {
				pendentes?: number;
				recuperados?: number;
			};

			const [tagPendenteRow] = await db
				.select({ total: sql<number>`count(distinct ${contact.id})::int` })
				.from(contactTag)
				.innerJoin(tag, eq(contactTag.tagId, tag.id))
				.innerJoin(contact, eq(contactTag.contactId, contact.id))
				.innerJoin(device, eq(contact.deviceId, device.id))
				.where(
					and(
						eq(device.tenantId, tenantId),
						sql`lower(${tag.name}) = 'pagamento-pendente'`,
					),
				);

			const campanhasRows = await db
				.select({
					id: campaign.id,
					nome: campaign.name,
					canal: campaign.channel,
					status: campaign.status,
					agendadaPara: campaign.scheduledAt,
					totalDestinatarios: sql<number>`count(${campaignRecipient.id})::int`,
					enviados: somaSe(
						sql`${campaignRecipient.status} in ('enviado', 'entregue')`,
					),
					erros: somaSe(sql`${campaignRecipient.status} = 'erro'`),
					pendentes: somaSe(
						sql`${campaignRecipient.status} in ('pendente', 'enviando')`,
					),
				})
				.from(campaign)
				.leftJoin(
					campaignRecipient,
					eq(campaignRecipient.campaignId, campaign.id),
				)
				.where(
					and(
						eq(campaign.tenantId, tenantId),
						inArray(campaign.status, ["enviando", "agendada", "pausada"]),
					),
				)
				.groupBy(campaign.id)
				.orderBy(desc(campaign.updatedAt))
				.limit(5);

			const whatsappDevices = await db
				.select({
					id: device.id,
					nome: device.name,
					provedor: device.provider,
					status: device.status,
					telefone: device.displayPhoneNumber,
					phoneNumber: device.phoneNumber,
				})
				.from(device)
				.where(
					and(eq(device.tenantId, tenantId), ne(device.provider, "instagram")),
				)
				.orderBy(desc(device.updatedAt))
				.limit(10);

			const instagramRows = await db
				.select({
					id: instagramAccount.id,
					usuario: instagramAccount.username,
					status: instagramAccount.status,
					tokenExpiraEm: instagramAccount.tokenExpiresAt,
				})
				.from(instagramAccount)
				.where(eq(instagramAccount.tenantId, tenantId))
				.orderBy(desc(instagramAccount.updatedAt))
				.limit(10);

			const [smtpRow] = await db
				.select({
					host: smtpSetting.host,
					fromAddress: smtpSetting.fromAddress,
				})
				.from(smtpSetting)
				.where(eq(smtpSetting.id, "global"))
				.limit(1);
			const smtpBanco = Boolean(smtpRow?.host && smtpRow?.fromAddress);
			const smtpAmbiente = Boolean(
				process.env.SMTP_HOST && process.env.SMTP_FROM,
			);

			const [emailCampanhasRow] = await db
				.select({
					host: campaignEmailSetting.host,
					fromAddress: campaignEmailSetting.fromAddress,
				})
				.from(campaignEmailSetting)
				.where(eq(campaignEmailSetting.tenantId, tenantId))
				.limit(1);

			const execucoesRecentes = await db
				.select({
					id: flowExecutionLog.id,
					fluxoNome: flow.name,
					status: flowExecutionLog.status,
					origem: flowExecutionLog.triggerSource,
					contato: flowExecutionLog.contactNumber,
					iniciadaEm: flowExecutionLog.startedAt,
				})
				.from(flowExecutionLog)
				.innerJoin(flow, eq(flowExecutionLog.flowId, flow.id))
				.where(eq(flow.tenantId, tenantId))
				.orderBy(desc(flowExecutionLog.startedAt))
				.limit(8);

			const eventosRecentes = await db
				.select({
					id: getfyReceivedEvent.id,
					evento: getfyReceivedEvent.event,
					pedidoId: getfyReceivedEvent.orderId,
					status: getfyReceivedEvent.status,
					recebidoEm: getfyReceivedEvent.createdAt,
				})
				.from(getfyReceivedEvent)
				.where(eq(getfyReceivedEvent.tenantId, tenantId))
				.orderBy(desc(getfyReceivedEvent.createdAt))
				.limit(8);

			return {
				contatos: {
					total: contatosRow?.total ?? 0,
					novosSeteDias: contatosRow?.novosSeteDias ?? 0,
				},
				fluxos: {
					total: fluxosRow?.total ?? 0,
					ativos: fluxosRow?.ativos ?? 0,
					pausados: fluxosRow?.pausados ?? 0,
					rascunhos: fluxosRow?.rascunhos ?? 0,
				},
				mensagens: {
					whatsapp: canalMsg("whatsapp"),
					instagram: canalMsg("instagram"),
					email: {
						hoje: (emailFluxoRow.hoje ?? 0) + (emailCampanhaRow?.hoje ?? 0),
						seteDias:
							(emailFluxoRow.sete_dias ?? 0) +
							(emailCampanhaRow?.seteDias ?? 0),
					},
				},
				execucoes: {
					hoje: execucoesRow?.hoje ?? 0,
					seteDias: execucoesRow?.seteDias ?? 0,
					falhasSeteDias: execucoesRow?.falhasSeteDias ?? 0,
				},
				pix: {
					temEventos: (pixRow?.totalEventos ?? 0) > 0,
					gerados: {
						hoje: pixRow?.geradosHoje ?? 0,
						seteDias: pixRow?.geradosSeteDias ?? 0,
					},
					pagos: {
						hoje: pixRow?.pagosHoje ?? 0,
						seteDias: pixRow?.pagosSeteDias ?? 0,
					},
					pendentesTrintaDias: pixDetalheRow.pendentes ?? 0,
					recuperadosSeteDias: pixDetalheRow.recuperados ?? 0,
					contatosComTagPendente: tagPendenteRow?.total ?? 0,
				},
				campanhasAtivas: campanhasRows,
				canais: {
					whatsapp: whatsappDevices.map(({ phoneNumber, ...rest }) => ({
						...rest,
						telefone: rest.telefone ?? phoneNumber,
					})),
					instagram: instagramRows,
					smtp: {
						configurado: smtpBanco || smtpAmbiente,
						fonte: smtpBanco ? "banco" : smtpAmbiente ? "ambiente" : null,
						remetente: smtpBanco
							? (smtpRow?.fromAddress ?? null)
							: smtpAmbiente
								? (process.env.SMTP_FROM ?? null)
								: null,
					},
					emailCampanhas: {
						configurado: Boolean(
							emailCampanhasRow?.host && emailCampanhasRow?.fromAddress,
						),
						remetente: emailCampanhasRow?.fromAddress ?? null,
					},
				},
				recentes: {
					execucoes: execucoesRecentes,
					eventosGetfy: eventosRecentes,
				},
			};
		},
	};
}

export const painelRouter = router({
	indicadores: protectedProcedure
		.input(z.object({ tenantId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await requireTenantMembership(
				ctx.db,
				input.tenantId,
				ctx.session.user.id,
			);
			return obterIndicadores(createPainelStore(ctx.db), input.tenantId);
		}),
});
