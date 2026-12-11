import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { useActiveOrganization } from "@/components/active-organization";
import { WhatsappInbox } from "@/components/whatsapp-inbox";

export const Route = createFileRoute("/dashboard/$organizationSlug/inbox")({
	validateSearch: z.object({
		thread: z.string().optional(),
	}),
	component: InboxPage,
});

function InboxPage() {
	const organization = useActiveOrganization();
	const { thread } = Route.useSearch();
	return <WhatsappInbox tenantId={organization.id} initialThreadId={thread} />;
}
