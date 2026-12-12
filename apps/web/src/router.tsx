import { QueryCache, QueryClient } from "@tanstack/react-query";
import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { createIsomorphicFn } from "@tanstack/react-start";
import { createTRPCClient, httpBatchLink } from "@trpc/client";
import { createTRPCOptionsProxy } from "@trpc/tanstack-react-query";
import type { AppRouter } from "@whatsapp-flow/api/routers/index";
import { env } from "@whatsapp-flow/env/web";
import { toast } from "sonner";

import Loader from "./components/loader";
import { routeTree } from "./routeTree.gen";
import { TRPCProvider } from "./utils/trpc";

export const queryClient = new QueryClient({
	queryCache: new QueryCache({
		onError: (error, query) => {
			toast.error(error.message, {
				action: {
					label: "Tentar de novo",
					onClick: query.invalidate,
				},
			});
		},
	}),
	defaultOptions: { queries: { staleTime: 60 * 1000 } },
});

const getServerRequestCookie = createIsomorphicFn()
	.client(() => undefined)
	.server(async () => {
		const { getRequestCookie } = await import(
			"./functions/request-cookie.server"
		);
		return getRequestCookie();
	});

const trpcClient = createTRPCClient<AppRouter>({
	links: [
		httpBatchLink({
			url: `${env.VITE_SERVER_URL}/trpc`,
			async fetch(url, options) {
				const headers = new Headers(options?.headers);
				const cookie = await getServerRequestCookie();
				if (cookie) {
					headers.set("cookie", cookie);
				}

				return fetch(url, {
					...options,
					headers,
					credentials: "include",
				});
			},
		}),
	],
});

const trpc = createTRPCOptionsProxy({
	client: trpcClient,
	queryClient: queryClient,
});

export const getRouter = () => {
	const router = createTanStackRouter({
		routeTree,
		scrollRestoration: true,
		defaultPreloadStaleTime: 0,
		context: { trpc, queryClient },
		defaultPendingComponent: () => <Loader />,
		defaultNotFoundComponent: () => (
			<div className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
				<h1 className="font-semibold text-lg">Página não encontrada</h1>
				<p className="text-muted-foreground text-sm">
					O endereço pode ter mudado ou a página não existe mais.
				</p>
				<a className="text-primary text-sm underline" href="/dashboard">
					Voltar para o painel
				</a>
			</div>
		),
		defaultErrorComponent: ({ error, reset }) => (
			<div className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
				<h1 className="font-semibold text-lg">Algo deu errado</h1>
				<p className="max-w-md text-muted-foreground text-sm">
					Não foi possível carregar esta tela. Confira sua conexão e tente de
					novo; se continuar, veja os logs do servidor.
				</p>
				{error instanceof Error && error.message ? (
					<p className="max-w-md break-words text-destructive text-xs">
						{error.message}
					</p>
				) : null}
				<div className="flex gap-2">
					<button
						type="button"
						className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground text-sm"
						onClick={reset}
					>
						Tentar de novo
					</button>
					<a
						className="rounded-md border px-3 py-1.5 text-sm"
						href="/dashboard"
					>
						Voltar para o painel
					</a>
				</div>
			</div>
		),
		Wrap: ({ children }) => (
			<TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
				{children}
			</TRPCProvider>
		),
	});

	setupRouterSsrQueryIntegration({
		router,
		queryClient,
	});

	return router;
};

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
