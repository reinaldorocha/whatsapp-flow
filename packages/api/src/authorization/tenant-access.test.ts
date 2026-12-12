import { describe, expect, test } from "bun:test";
import { hasTenantWriteAccess } from "./tenant-access";

describe("hasTenantWriteAccess (RBAC das rotas novas)", () => {
	test("dono sempre escreve, mesmo sem atribuição RBAC", () => {
		expect(hasTenantWriteAccess("owner", [])).toBe(true);
	});
	test("viewer/auditor (só leitura) não escreve nem envia", () => {
		expect(
			hasTenantWriteAccess("member", [
				"organization.flows.read",
				"organization.devices.read",
			]),
		).toBe(false);
		expect(hasTenantWriteAccess("member", [])).toBe(false);
	});
	test("operador/colaborador/admin escrevem", () => {
		expect(hasTenantWriteAccess("member", ["organization.flows.execute"])).toBe(
			true,
		);
		expect(hasTenantWriteAccess("member", ["organization.flows.manage"])).toBe(
			true,
		);
		expect(
			hasTenantWriteAccess("member", ["organization.devices.manage"]),
		).toBe(true);
	});
});
