import { describe, expect, test } from "bun:test";
import { provisionPersonalTenant } from "@whatsapp-flow/auth/provision-personal-tenant";
import {
	tenant,
	tenantMember,
	tenantPermission,
	tenantRole,
	tenantRoleAssignment,
	tenantRolePermission,
} from "@whatsapp-flow/db/schema/tenant";
import {
	assignDefaultGuestRole,
	healNeverSeededOrganizationRbac,
	organizationPermissions,
	organizationSystemRoles,
	seedOrganizationRbacWithOwner,
} from "./organization-rbac";

type InsertRecord = {
	table: unknown;
	values: Record<string, unknown> | Record<string, unknown>[];
};

type SelectResult = unknown[] | (() => unknown[]);

/**
 * Minimal recording fake for the drizzle chains used by the RBAC seeding
 * code. Select results are consumed in call order; a function result is
 * evaluated lazily so seed queries can return rows built from the inserts
 * recorded so far.
 */
function createFakeDb(selectQueue: SelectResult[] = []) {
	const inserts: InsertRecord[] = [];
	const deletes: unknown[] = [];
	const executed: unknown[] = [];
	let transactionCalls = 0;

	const nextSelect = () => {
		const item = selectQueue.shift();
		return typeof item === "function" ? item() : (item ?? []);
	};

	const db: Record<string, unknown> = {
		select() {
			const chain = {
				from: () => chain,
				innerJoin: () => chain,
				leftJoin: () => chain,
				where: () => chain,
				limit: () => Promise.resolve(nextSelect()),
				// biome-ignore lint/suspicious/noThenProperty: Drizzle query builders are awaitable.
				then: (
					resolve: (value: unknown[]) => unknown,
					reject: (reason: unknown) => unknown,
				) => Promise.resolve(nextSelect()).then(resolve, reject),
			};
			return chain;
		},
		insert(table: unknown) {
			return {
				values(values: InsertRecord["values"]) {
					inserts.push({ table, values });
					return {
						onConflictDoUpdate: () => Promise.resolve(),
						onConflictDoNothing: () => Promise.resolve(),
						// biome-ignore lint/suspicious/noThenProperty: Drizzle query builders are awaitable.
						then: (
							resolve: (value: undefined) => unknown,
							reject: (reason: unknown) => unknown,
						) => Promise.resolve(undefined).then(resolve, reject),
					};
				},
			};
		},
		delete(table: unknown) {
			deletes.push(table);
			const chain = {
				where: () => chain,
				// biome-ignore lint/suspicious/noThenProperty: Drizzle query builders are awaitable.
				then: (
					resolve: (value: undefined) => unknown,
					reject: (reason: unknown) => unknown,
				) => Promise.resolve(undefined).then(resolve, reject),
			};
			return chain;
		},
		execute(query: unknown) {
			executed.push(query);
			return Promise.resolve();
		},
		async transaction<T>(fn: (tx: typeof db) => Promise<T>) {
			transactionCalls += 1;
			return fn(db);
		},
	};

	return {
		db,
		inserts,
		deletes,
		executed,
		get transactionCalls() {
			return transactionCalls;
		},
	};
}

function seededRows(inserts: InsertRecord[], table: unknown) {
	return inserts
		.filter((insert) => insert.table === table)
		.map((insert) => {
			const values = insert.values as Record<string, unknown>;
			return { id: values.id as string, key: values.key as string };
		});
}

function seedSelectQueue(inserts: InsertRecord[]): SelectResult[] {
	return [
		() => seededRows(inserts, tenantPermission),
		() => seededRows(inserts, tenantRole),
	];
}

function insertsFor(inserts: InsertRecord[], table: unknown) {
	return inserts.filter((insert) => insert.table === table);
}

describe("seedOrganizationRbacWithOwner", () => {
	test("seeds every system role/permission and assigns the owner role", async () => {
		const queue: SelectResult[] = [];
		const { db, inserts } = createFakeDb(queue);
		queue.push(...seedSelectQueue(inserts));

		await seedOrganizationRbacWithOwner(db as never, "tenant-1", "user-1");

		expect(
			insertsFor(inserts, tenantPermission).map(
				(insert) => (insert.values as Record<string, unknown>).key,
			),
		).toEqual(organizationPermissions.map((permission) => permission.key));
		expect(
			insertsFor(inserts, tenantRole).map(
				(insert) => (insert.values as Record<string, unknown>).key,
			),
		).toEqual(organizationSystemRoles.map((role) => role.key));

		const ownerRole = seededRows(inserts, tenantRole).find(
			(role) => role.key === "owner",
		);
		const ownerMappings = insertsFor(inserts, tenantRolePermission)
			.flatMap((insert) => insert.values as Record<string, unknown>[])
			.filter((mapping) => mapping.roleId === ownerRole?.id);
		// The owner role carries every organization permission, including the
		// flows/devices ones the sign-up owner was locked out of.
		expect(ownerMappings).toHaveLength(organizationPermissions.length);

		const [assignment] = insertsFor(inserts, tenantRoleAssignment);
		expect(assignment?.values).toEqual({
			tenantId: "tenant-1",
			userId: "user-1",
			roleId: ownerRole?.id,
			assignedByUserId: "user-1",
		});
	});
});

describe("provisionPersonalTenant (sign-up)", () => {
	test("creates tenant, owner membership and seeded RBAC in one transaction", async () => {
		const queue: SelectResult[] = [];
		const fake = createFakeDb(queue);
		queue.push(...seedSelectQueue(fake.inserts));

		await provisionPersonalTenant(fake.db as never, {
			id: "user-1",
			name: "Ana",
		});

		expect(fake.transactionCalls).toBe(1);
		const [tenantInsert] = insertsFor(fake.inserts, tenant);
		expect(tenantInsert?.values).toEqual({
			id: "user-1",
			name: "Ana's workspace",
			createdByUserId: "user-1",
		});
		const [memberInsert] = insertsFor(fake.inserts, tenantMember);
		expect(memberInsert?.values).toEqual({
			tenantId: "user-1",
			userId: "user-1",
			role: "owner",
		});
		expect(insertsFor(fake.inserts, tenantPermission)).toHaveLength(
			organizationPermissions.length,
		);
		expect(insertsFor(fake.inserts, tenantRole)).toHaveLength(
			organizationSystemRoles.length,
		);
		const [assignment] = insertsFor(fake.inserts, tenantRoleAssignment);
		expect(assignment?.values).toMatchObject({
			tenantId: "user-1",
			userId: "user-1",
			assignedByUserId: "user-1",
		});
	});
});

describe("healNeverSeededOrganizationRbac", () => {
	test("seeds a never-seeded organization and assigns owner to legacy owners only", async () => {
		const queue: SelectResult[] = [[], []];
		const fake = createFakeDb(queue);
		queue.push(...seedSelectQueue(fake.inserts), [
			{ userId: "user-1" },
			{ userId: "user-2" },
		]);

		await expect(
			healNeverSeededOrganizationRbac(fake.db as never, "tenant-1"),
		).resolves.toBeTrue();

		expect(fake.transactionCalls).toBe(1);
		expect(fake.executed).toHaveLength(1); // advisory lock
		const ownerRole = seededRows(fake.inserts, tenantRole).find(
			(role) => role.key === "owner",
		);
		const [assignment] = insertsFor(fake.inserts, tenantRoleAssignment);
		expect(assignment?.values).toEqual([
			{
				tenantId: "tenant-1",
				userId: "user-1",
				roleId: ownerRole?.id,
				assignedByUserId: "user-1",
			},
			{
				tenantId: "tenant-1",
				userId: "user-2",
				roleId: ownerRole?.id,
				assignedByUserId: "user-2",
			},
		]);
	});

	test("does nothing when roles already exist (revoked access stays revoked)", async () => {
		const fake = createFakeDb([[{ id: "role-1" }]]);

		await expect(
			healNeverSeededOrganizationRbac(fake.db as never, "tenant-1"),
		).resolves.toBeFalse();
		expect(fake.inserts).toHaveLength(0);
	});

	test("does nothing when permissions already exist", async () => {
		const fake = createFakeDb([[], [{ id: "permission-1" }]]);

		await expect(
			healNeverSeededOrganizationRbac(fake.db as never, "tenant-1"),
		).resolves.toBeFalse();
		expect(fake.inserts).toHaveLength(0);
	});
});

describe("assignDefaultGuestRole (aceite de convite)", () => {
	test("atribui viewer a convidado sem papel, sem ressemeiar a organização", async () => {
		// selects: nenhuma atribuição existente; papel viewer já semeado
		const fake = createFakeDb([[], [{ id: "role-viewer" }]]);
		await expect(
			assignDefaultGuestRole(fake.db as never, "tenant-1", "user-2", "user-1"),
		).resolves.toBe("viewer");
		const assignments = insertsFor(fake.inserts, tenantRoleAssignment);
		expect(assignments).toHaveLength(1);
		expect(assignments[0]?.values).toEqual({
			tenantId: "tenant-1",
			userId: "user-2",
			roleId: "role-viewer",
			assignedByUserId: "user-1",
		});
		// Não ressemeou papéis/permissões (não desfaz customizações).
		expect(insertsFor(fake.inserts, tenantRole)).toHaveLength(0);
		expect(insertsFor(fake.inserts, tenantPermission)).toHaveLength(0);
	});

	test("não mexe em quem já tem papel na organização", async () => {
		const fake = createFakeDb([[{ roleId: "role-admin" }]]);
		await expect(
			assignDefaultGuestRole(fake.db as never, "tenant-1", "user-2", "user-1"),
		).resolves.toBeNull();
		expect(fake.inserts).toHaveLength(0);
	});

	test("semeia organização nunca semeada antes de atribuir viewer", async () => {
		const queue: SelectResult[] = [[], []];
		const fake = createFakeDb(queue);
		queue.push(...seedSelectQueue(fake.inserts));
		await expect(
			assignDefaultGuestRole(fake.db as never, "tenant-1", "user-2", "user-1"),
		).resolves.toBe("viewer");
		const viewerRole = seededRows(fake.inserts, tenantRole).find(
			(role) => role.key === "viewer",
		);
		const assignments = insertsFor(fake.inserts, tenantRoleAssignment);
		expect(assignments[0]?.values).toMatchObject({
			tenantId: "tenant-1",
			userId: "user-2",
			roleId: viewerRole?.id,
		});
	});
});
