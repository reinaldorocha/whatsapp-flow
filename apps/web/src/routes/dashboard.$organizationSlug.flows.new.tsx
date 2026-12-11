import { useMutation } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import { useActiveOrganization } from "@/components/active-organization";
import { useTRPC } from "@/utils/trpc";

export const Route = createFileRoute("/dashboard/$organizationSlug/flows/new")({
	component: NewFlowPage,
});

function NewFlowPage() {
	const organization = useActiveOrganization();
	const trpc = useTRPC();
	const navigate = useNavigate();

	const createMut = useMutation(
		trpc.flow.create.mutationOptions({
			onSuccess: (data) => {
				toast.success("Fluxo criado");
				navigate({
					to: "/dashboard/$organizationSlug/flows/$flowId",
					params: { organizationSlug: organization.slug, flowId: data.id },
				});
			},
			onError: () => {
				toast.error("Falha ao criar o fluxo");
				navigate({
					to: "/dashboard/$organizationSlug/flows",
					params: { organizationSlug: organization.slug },
				});
			},
		}),
	);

	useEffect(() => {
		createMut.mutate({ name: "Fluxo sem título", tenantId: organization.id });
	}, [createMut.mutate, organization.id]);

	return (
		<div className="flex items-center justify-center py-20">
			<div className="flex flex-col items-center gap-3">
				<Loader2 className="size-8 animate-spin text-muted-foreground" />
				<p className="text-muted-foreground text-sm">Criando fluxo...</p>
			</div>
		</div>
	);
}
