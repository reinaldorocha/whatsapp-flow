import type { createDb } from "@whatsapp-flow/db";
import { contact } from "@whatsapp-flow/db/schema/contact";
import { device } from "@whatsapp-flow/db/schema/device";
import { connectionManager } from "@whatsapp-flow/whatsapp";
import { and, eq } from "drizzle-orm";
import { enqueueJob } from "../engine/job-queue";
import { campaignDispatchJobIdempotencyKey } from "../engine/job-types";
import { campaignOptOutOrIn, normalizeDestination } from "./protections";
import {
	cancelCampaign,
	pauseCampaign,
	processCampaignDispatch,
	resumeCampaign,
} from "./service";
import {
	createCampaignSenders,
	createCampaignStore,
	recordCampaignOptOut,
	removeCampaignOptOut,
} from "./store";

type Database = ReturnType<typeof createDb>;

/** Agenda um disparo da campanha na fila de jobs do Postgres. */
export async function enqueueCampaignDispatch(
	campaignId: string,
	runAt: Date,
): Promise<void> {
	await enqueueJob({
		kind: "campaign.dispatch",
		payload: { campaignId },
		runAt,
		idempotencyKey: campaignDispatchJobIdempotencyKey(
			campaignId,
			runAt,
			crypto.randomUUID(),
		),
		// Disparo de campanha não deve ser reexecutado automaticamente pela
		// fila em caso de erro: o próximo destinatário é outro job, e um
		// retry cego poderia duplicar mensagem.
		maxAttempts: 1,
	});
}

export async function processCampaignDispatchJob(
	db: Database,
	campaignId: string,
) {
	return processCampaignDispatch(campaignId, {
		store: createCampaignStore(db),
		senders: createCampaignSenders(db),
		enqueueNext: ({ campaignId: id, runAt }) =>
			enqueueCampaignDispatch(id, runAt),
	});
}

export async function pauseCampaignById(db: Database, campaignId: string) {
	return pauseCampaign(createCampaignStore(db), campaignId);
}

export async function resumeCampaignById(db: Database, campaignId: string) {
	return resumeCampaign(
		createCampaignStore(db),
		campaignId,
		({ campaignId: id, runAt }) => enqueueCampaignDispatch(id, runAt),
	);
}

export async function cancelCampaignById(db: Database, campaignId: string) {
	return cancelCampaign(createCampaignStore(db), campaignId);
}

let optOutListenerStarted = false;

/**
 * Opt-out por palavra-chave no WhatsApp: quem responde PARAR (mensagem
 * inteira) sai das campanhas da organização daquele dispositivo; VOLTAR
 * desfaz. Listener próprio, sem tocar no dispatcher de fluxos — a
 * mensagem continua podendo disparar fluxo, se houver um configurado.
 */
export function startCampaignOptOutListener(db: Database): void {
	if (optOutListenerStarted) return;
	optOutListenerStarted = true;
	connectionManager.on("device:message", async (event) => {
		try {
			const text = event.message.text ?? "";
			const action = campaignOptOutOrIn(text);
			if (!action) return;
			if (event.chat && event.chat.type !== "private") return;
			const phone =
				event.contact.number ??
				normalizeDestination(
					"whatsapp",
					event.contact.jid?.split("@")[0] ?? null,
				);
			const destination = normalizeDestination("whatsapp", phone);
			if (!destination) return;
			const [deviceRow] = await db
				.select({ tenantId: device.tenantId })
				.from(device)
				.where(eq(device.id, event.deviceId))
				.limit(1);
			if (!deviceRow) return;
			const [contactRow] = await db
				.select({ id: contact.id })
				.from(contact)
				.where(
					and(
						eq(contact.deviceId, event.deviceId),
						eq(contact.phoneNumber, destination),
					),
				)
				.limit(1);
			if (action === "opt_out") {
				await recordCampaignOptOut(db, {
					tenantId: deviceRow.tenantId,
					channel: "whatsapp",
					destination,
					source: "palavra_chave",
					contactId: contactRow?.id ?? null,
				});
			} else {
				await removeCampaignOptOut(db, {
					tenantId: deviceRow.tenantId,
					channel: "whatsapp",
					destination,
				});
			}
		} catch (error) {
			console.error("Falha ao registrar opt-out de campanha", error);
		}
	});
}
