import { describe, expect, test } from "bun:test";
import { menuPermissions, menuReadPermissionKeys } from "./rbac-menu";

describe("menu lateral do dono da organização", () => {
	test("dono sem atribuição global vê todos os itens do menu", () => {
		const permissions = menuPermissions({
			globalPermissions: [],
			organizationPermissions: [],
			isOrganizationOwner: true,
		});
		for (const key of menuReadPermissionKeys) {
			expect(permissions).toContain(key);
		}
	});

	test("membro sem permissão não vê os itens protegidos", () => {
		const permissions = menuPermissions({
			globalPermissions: [],
			organizationPermissions: [],
			isOrganizationOwner: false,
		});
		expect(permissions).toEqual([]);
	});

	test("membro com permissão da organização vê só o item equivalente", () => {
		const permissions = menuPermissions({
			globalPermissions: [],
			organizationPermissions: [
				"organization.devices.read",
				"organization.flows.read",
			],
			isOrganizationOwner: false,
		});
		expect(permissions).toContain("devices.read");
		expect(permissions).toContain("flows.read");
		expect(permissions).not.toContain("users.read");
		expect(permissions).not.toContain("audit.read");
		expect(permissions).not.toContain("settings.read");
	});

	test("permissão global continua valendo", () => {
		const permissions = menuPermissions({
			globalPermissions: ["audit.read", "roles.read"],
			isOrganizationOwner: false,
		});
		expect(permissions).toEqual(["audit.read", "roles.read"]);
	});
});
