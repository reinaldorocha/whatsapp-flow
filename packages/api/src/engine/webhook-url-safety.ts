import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

// Mesma lógica de packages/whatsapp/src/url-safety.ts (duplicada para não
// importar o pacote whatsapp inteiro aqui — isso quebra mocks/env).
function isPrivateIpAddress(address: string): boolean {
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

export async function assertSafeOutboundWebhookUrl(value: string) {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new Error("Webhook URL is invalid");
	}

	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error("Webhook URL must use HTTP or HTTPS");
	}
	if (url.username || url.password) {
		throw new Error("Webhook URL cannot include credentials");
	}

	const hostname = url.hostname.toLowerCase();
	if (hostname === "localhost" || hostname.endsWith(".localhost")) {
		throw new Error("Webhook URL cannot target localhost");
	}

	let resolved: { address: string }[];
	try {
		resolved = isIP(hostname)
			? [{ address: hostname }]
			: await lookup(hostname, { all: true });
	} catch {
		throw new Error("Webhook URL host cannot be resolved");
	}
	if (resolved.some((item) => isPrivateIpAddress(item.address))) {
		throw new Error("Webhook URL cannot target private networks");
	}
}

export async function fetchSafeOutboundWebhookUrl(
	value: string,
	body: string,
	headers: Record<string, string>,
) {
	let currentUrl = value;
	for (let redirectCount = 0; redirectCount <= 3; redirectCount += 1) {
		await assertSafeOutboundWebhookUrl(currentUrl);
		const response = await fetch(currentUrl, {
			method: "POST",
			headers,
			body,
			redirect: "manual",
			signal: AbortSignal.timeout(10_000),
		});

		if (![301, 302, 303, 307, 308].includes(response.status)) {
			return response;
		}

		const location = response.headers.get("location");
		if (!location) return response;
		currentUrl = new URL(location, currentUrl).toString();
	}

	throw new Error("Webhook URL redirected too many times");
}
