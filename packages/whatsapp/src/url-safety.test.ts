import { describe, expect, test } from "bun:test";
import { assertSafeOutboundUrl, isPrivateIpAddress } from "./url-safety";

describe("isPrivateIpAddress", () => {
	test("faixas privadas/reservadas", () => {
		for (const ip of [
			"127.0.0.1",
			"10.0.0.5",
			"172.16.0.1",
			"172.31.255.1",
			"192.168.1.1",
			"169.254.169.254",
			"100.64.0.1",
			"0.0.0.0",
			"::1",
			"fd00::1",
			"fc12::1",
			"fe80::1",
			"febf::1",
			"::ffff:127.0.0.1",
		]) {
			expect(isPrivateIpAddress(ip)).toBe(true);
		}
	});
	test("endereços públicos", () => {
		for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1"]) {
			expect(isPrivateIpAddress(ip)).toBe(false);
		}
	});
});

describe("assertSafeOutboundUrl", () => {
	test("recusa localhost, IP privado e metadados", async () => {
		for (const url of [
			"https://localhost:3000/api",
			"http://127.0.0.1/admin",
			"https://169.254.169.254/latest/meta-data",
			"https://[::1]/",
			"https://192.168.0.10/foto.jpg",
			"https://interno.local/foto.jpg",
		]) {
			await expect(assertSafeOutboundUrl(url)).rejects.toThrow();
		}
	});
	test("recusa esquema não http(s) e credencial na URL", async () => {
		await expect(assertSafeOutboundUrl("ftp://8.8.8.8/x")).rejects.toThrow();
		await expect(
			assertSafeOutboundUrl("https://user:pass@8.8.8.8/x.jpg"),
		).rejects.toThrow();
	});
	test("aceita IP público e host que resolve para público", async () => {
		await assertSafeOutboundUrl("https://8.8.8.8/foto.jpg");
		await assertSafeOutboundUrl("https://cdn.exemplo.com/foto.jpg", {
			lookupFn: async () => [{ address: "93.184.216.34" }],
		});
	});
	test("recusa host público que resolve para IP privado (rebinding simples)", async () => {
		await expect(
			assertSafeOutboundUrl("https://cdn.exemplo.com/foto.jpg", {
				lookupFn: async () => [{ address: "10.0.0.1" }],
			}),
		).rejects.toThrow();
	});
});
