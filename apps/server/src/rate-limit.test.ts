import { describe, expect, test } from "bun:test";
import { clientIp, createRateLimiter } from "./rate-limit";

describe("createRateLimiter", () => {
	test("permite até o limite e recusa depois, por chave", () => {
		const limiter = createRateLimiter({ limit: 3, windowMs: 60_000 });
		expect(limiter.allow("a", 0)).toBe(true);
		expect(limiter.allow("a", 1)).toBe(true);
		expect(limiter.allow("a", 2)).toBe(true);
		expect(limiter.allow("a", 3)).toBe(false);
		expect(limiter.allow("b", 3)).toBe(true);
	});
	test("janela nova libera de novo", () => {
		const limiter = createRateLimiter({ limit: 1, windowMs: 1_000 });
		expect(limiter.allow("a", 0)).toBe(true);
		expect(limiter.allow("a", 500)).toBe(false);
		expect(limiter.allow("a", 1_000)).toBe(true);
	});
});

describe("clientIp", () => {
	test("prefere cf-connecting-ip, depois x-real-ip, depois x-forwarded-for", () => {
		expect(
			clientIp(
				new Headers({
					"cf-connecting-ip": "1.1.1.1",
					"x-forwarded-for": "2.2.2.2, 3.3.3.3",
				}),
			),
		).toBe("1.1.1.1");
		expect(
			clientIp(new Headers({ "x-forwarded-for": "2.2.2.2, 3.3.3.3" })),
		).toBe("2.2.2.2");
		expect(clientIp(new Headers())).toBe("sem-ip");
	});
});
