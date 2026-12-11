import { protectedProcedure, publicProcedure, router } from "../index";
import { auditRouter } from "./audit";
import { campaignRouter } from "./campaign";
import { channelRouter } from "./channel";
import { communityRouter } from "./community";
import { contactRouter } from "./contact";
import { contactPauseRouter } from "./contact-pause";
import { deviceRouter } from "./device";
import { flowRouter } from "./flow";
import { flowLogRouter } from "./flow-log";
import { flowSessionRouter } from "./flow-session";
import { fluxoFerramentasRouter } from "./fluxo-ferramentas";
import { getfyRouter } from "./getfy";
import { groupRouter } from "./group";
import { groupConversationRouter } from "./group-conversation";
import { groupScheduleRouter } from "./group-schedule";
import { inboxRouter } from "./inbox";
import { instagramRouter } from "./instagram";
import { instagramExtrasRouter } from "./instagram-extras";
import { instagramInboxRouter } from "./instagram-inbox";
import { mediaRouter } from "./media";
import { organizationRouter } from "./organization";
import { painelRouter } from "./painel";
import { rbacRouter } from "./rbac";
import { settingsRouter } from "./settings";
import { tenantRouter } from "./tenant";
import { userRouter } from "./user";
import { webhookRouter } from "./webhook";
import { whatsappInboxRouter } from "./whatsapp-inbox";

export const appRouter = router({
	audit: auditRouter,
	healthCheck: publicProcedure.query(() => {
		return "OK";
	}),
	privateData: protectedProcedure.query(({ ctx }) => {
		return {
			message: "This is private",
			user: ctx.session.user,
		};
	}),
	device: deviceRouter,
	contact: contactRouter,
	group: groupRouter,
	community: communityRouter,
	groupConversation: groupConversationRouter,
	groupSchedule: groupScheduleRouter,
	channel: channelRouter,
	flow: flowRouter,
	flowLog: flowLogRouter,
	flowSession: flowSessionRouter,
	fluxoFerramentas: fluxoFerramentasRouter,
	inbox: inboxRouter,
	media: mediaRouter,
	organization: organizationRouter,
	painel: painelRouter,
	rbac: rbacRouter,
	webhook: webhookRouter,
	getfy: getfyRouter,
	campaign: campaignRouter,
	instagram: instagramRouter,
	instagramExtras: instagramExtrasRouter,
	instagramInbox: instagramInboxRouter,
	contactPause: contactPauseRouter,
	whatsappInbox: whatsappInboxRouter,
	settings: settingsRouter,
	tenant: tenantRouter,
	user: userRouter,
});

export type AppRouter = typeof appRouter;
