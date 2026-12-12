/**
 * Rate limit simples em memória para rotas públicas (webhooks, descadastro,
 * páginas públicas). Instalação é um servidor só (VPS), então memória basta;
 * com vários processos o limite vale por processo. Janela fixa por
 * chave (rota + IP), com limpeza preguiçosa para não crescer sem fim.
 */

export type RateLimiter = {
	/** true = pode seguir; false = estourou o limite da janela. */
	allow(key: string, now?: number): boolean;
};

export function createRateLimiter(options: {
	limit: number;
	windowMs: number;
	maxKeys?: number;
}): RateLimiter {
	const buckets = new Map<string, { windowStart: number; count: number }>();
	const maxKeys = options.maxKeys ?? 10_000;
	return {
		allow(key, now = Date.now()) {
			const bucket = buckets.get(key);
			if (!bucket || now - bucket.windowStart >= options.windowMs) {
				if (buckets.size >= maxKeys) {
					// Limpeza: remove janelas vencidas; se ainda estiver cheio,
					// recusa chave nova (protege a memória sob flood de IPs).
					for (const [k, v] of buckets) {
						if (now - v.windowStart >= options.windowMs) buckets.delete(k);
					}
					if (buckets.size >= maxKeys && !buckets.has(key)) return false;
				}
				buckets.set(key, { windowStart: now, count: 1 });
				return true;
			}
			bucket.count += 1;
			return bucket.count <= options.limit;
		},
	};
}

/** IP do cliente atrás do proxy reverso (Caddy/Nginx da instalação). */
export function clientIp(headers: Headers): string {
	const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
	return (
		headers.get("cf-connecting-ip") ??
		headers.get("x-real-ip") ??
		forwarded ??
		"sem-ip"
	);
}
