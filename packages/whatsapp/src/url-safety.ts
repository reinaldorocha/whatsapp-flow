import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Proteção SSRF para URLs que o SERVIDOR baixa (mídia do Baileys, foto de
 * grupo, prévia de link, webhook de saída do fluxo). A URL pode vir de
 * configuração do usuário ou de variável de fluxo (ex.: campo do checkout),
 * então nunca pode apontar para rede privada/localhost/metadados de nuvem.
 *
 * Exceção: o host público do próprio CRM (PUBLIC_BASE_URL/AUTH_URL/
 * CORS_ORIGIN) é permitido mesmo se resolver para IP privado (split-DNS) —
 * é de lá que sai a mídia enviada pelo painel (/api/media/public/...).
 * Limitação conhecida: DNS rebinding entre a checagem e o download do
 * Baileys não é totalmente eliminado (o download não é nosso).
 */

export function isPrivateIpAddress(address: string): boolean {
	const normalized = address.toLowerCase();
	if (normalized === "::1" || normalized === "::") return true;
	if (normalized.startsWith("::ffff:")) {
		return isPrivateIpAddress(normalized.slice("::ffff:".length));
	}
	// IPv6 link-local fe80::/10 e unique-local fc00::/7.
	if (/^fe[89ab][0-9a-f]:/.test(normalized)) return true;
	if (/^f[cd][0-9a-f]{2}:/.test(normalized)) return true;

	const parts = normalized.split(".").map((part) => Number(part));
	if (parts.length === 4 && parts.every((part) => Number.isInteger(part))) {
		const [a, b] = parts as [number, number, number, number];
		return (
			a === 0 ||
			a === 10 ||
			a === 127 ||
			(a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64/10
			(a === 169 && b === 254) || // link-local / metadados
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 0) ||
			(a === 192 && b === 168) ||
			(a === 198 && (b === 18 || b === 19)) || // benchmarking
			a >= 240
		);
	}
	return false;
}

function ownPublicHostnames(): Set<string> {
	const hosts = new Set<string>();
	for (const value of [
		process.env.PUBLIC_BASE_URL,
		process.env.AUTH_URL,
		process.env.CORS_ORIGIN,
	]) {
		if (!value) continue;
		try {
			hosts.add(new URL(value).hostname.toLowerCase());
		} catch {
			// variável malformada não vira exceção de segurança
		}
	}
	return hosts;
}

/**
 * Lança erro (pt-BR) se a URL não puder ser baixada pelo servidor.
 * `lookupFn` injetável para teste sem DNS.
 */
export async function assertSafeOutboundUrl(
	value: string,
	options: {
		lookupFn?: (hostname: string) => Promise<{ address: string }[]>;
	} = {},
): Promise<void> {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new Error("URL de mídia inválida");
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error("URL de mídia precisa ser http(s)");
	}
	if (url.username || url.password) {
		throw new Error("URL de mídia não pode conter usuário/senha");
	}
	const hostname = url.hostname.toLowerCase();
	if (ownPublicHostnames().has(hostname)) return;
	if (
		hostname === "localhost" ||
		hostname.endsWith(".localhost") ||
		hostname.endsWith(".local") ||
		hostname.endsWith(".internal")
	) {
		throw new Error("URL de mídia não pode apontar para a rede local");
	}
	let resolved: { address: string }[];
	try {
		resolved = isIP(hostname)
			? [{ address: hostname }]
			: await (options.lookupFn
					? options.lookupFn(hostname)
					: lookup(hostname, { all: true }));
	} catch {
		throw new Error("Não foi possível resolver o endereço da URL de mídia");
	}
	if (resolved.some((item) => isPrivateIpAddress(item.address))) {
		throw new Error("URL de mídia não pode apontar para rede privada");
	}
}
