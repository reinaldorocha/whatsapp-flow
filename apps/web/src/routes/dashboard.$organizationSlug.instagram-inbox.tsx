import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@whatsapp-flow/ui/components/button";
import { Camera } from "lucide-react";
import { useState } from "react";
import { useActiveOrganization } from "@/components/active-organization";
import { InstagramInbox } from "@/components/instagram-inbox";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute(
	"/dashboard/$organizationSlug/instagram-inbox",
)({
	component: InstagramInboxPage,
});

function InstagramInboxPage() {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const { data: accounts = [] } = useSuspenseQuery(
		trpc.instagram.listAccounts.queryOptions({ tenantId: organization.id }),
	);
	const activeAccounts = accounts.filter((account) => account.isActive);
	const [accountId, setAccountId] = useState<string | null>(null);
	const selected =
		activeAccounts.find((account) => account.id === accountId) ??
		activeAccounts[0];

	return (
		<div className="flex flex-col gap-4 p-4">
			<div>
				<h1 className="flex items-center gap-2 font-semibold text-lg">
					<Camera className="size-5" /> Caixa de entrada do Instagram
				</h1>
				<p className="text-muted-foreground text-sm">
					Conversas do direct e comentários, com painel do contato e resposta
					manual. Responder manualmente pausa a automação do contato por 24h.
				</p>
			</div>
			{activeAccounts.length > 1 ? (
				<div className="flex flex-wrap gap-1">
					{activeAccounts.map((account) => (
						<Button
							key={account.id}
							size="sm"
							variant={selected?.id === account.id ? "default" : "outline"}
							className="h-7 text-xs"
							onClick={() => setAccountId(account.id)}
						>
							@{account.username}
						</Button>
					))}
				</div>
			) : null}
			{selected ? (
				<InstagramInbox
					tenantId={organization.id}
					accountId={selected.id}
					username={selected.username}
				/>
			) : (
				<p className="text-muted-foreground text-sm">
					Nenhuma conta do Instagram conectada.{" "}
					<Link
						to="/dashboard/$organizationSlug/instagram"
						params={{ organizationSlug: organization.slug }}
						className="underline underline-offset-2"
					>
						Conectar na tela do Instagram
					</Link>
					.
				</p>
			)}
		</div>
	);
}
