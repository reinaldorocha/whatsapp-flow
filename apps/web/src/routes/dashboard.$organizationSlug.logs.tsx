import { createFileRoute } from "@tanstack/react-router";
import { FlowLogsView } from "@/components/flow-logs-view";

export const Route = createFileRoute("/dashboard/$organizationSlug/logs")({
	component: LogsPage,
});

function LogsPage() {
	return (
		<FlowLogsView
			title="Registros de execução"
			description="Histórico de execuções de todos os seus fluxos."
		/>
	);
}
