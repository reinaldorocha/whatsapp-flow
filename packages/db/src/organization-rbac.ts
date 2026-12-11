// Organization RBAC seeding lives in the db package (not api) so the auth
// package can seed a personal organization at sign-up without a circular
// dependency: api depends on auth, and both depend on db.
import { and, eq, sql } from "drizzle-orm";
import type { createDb } from "./index";
import {
	tenant,
	tenantMember,
	tenantPermission,
	tenantRole,
	tenantRoleAssignment,
	tenantRolePermission,
} from "./schema/tenant";

export const organizationPermissions = [
	{
		key: "organization.members.read",
		category: "Organization",
		description: "View organization members",
	},
	{
		key: "organization.members.manage",
		category: "Organization",
		description: "Manage organization members",
	},
	{
		key: "organization.roles.read",
		category: "Organization",
		description: "View organization roles",
	},
	{
		key: "organization.roles.assign",
		category: "Organization",
		description: "Assign organization roles",
	},
	{
		key: "organization.flows.read",
		category: "Flows",
		description: "View organization flows",
	},
	{
		key: "organization.flows.manage",
		category: "Flows",
		description: "Manage organization flows",
	},
	{
		key: "organization.flows.execute",
		category: "Flows",
		description: "Execute organization flows",
	},
	{
		key: "organization.devices.read",
		category: "Devices",
		description: "View organization devices",
	},
	{
		key: "organization.devices.manage",
		category: "Devices",
		description: "Manage organization devices",
	},
	{
		key: "organization.devices.connect",
		category: "Devices",
		description: "Connect organization devices",
	},
	{
		key: "organization.audit.read",
		category: "Audit",
		description: "View organization audit activity",
	},
] as const;

export type OrganizationPermissionKey =
	(typeof organizationPermissions)[number]["key"];

type OrganizationRoleDefinition = {
	key: string;
	name: string;
	description: string;
	permissions: readonly OrganizationPermissionKey[];
};

const allOrganizationPermissions = organizationPermissions.map(
	(item) => item.key,
);

export const organizationSystemRoles: readonly OrganizationRoleDefinition[] = [
	{
		key: "owner",
		name: "Owner",
		description: "Full organization administration",
		permissions: allOrganizationPermissions,
	},
	{
		key: "admin",
		name: "Admin",
		description: "Organization administration without ownership",
		permissions: [
			"organization.members.read",
			"organization.members.manage",
			"organization.roles.read",
			"organization.roles.assign",
			"organization.flows.read",
			"organization.flows.manage",
			"organization.flows.execute",
			"organization.devices.read",
			"organization.devices.manage",
			"organization.devices.connect",
			"organization.audit.read",
		],
	},
	{
		key: "operator",
		name: "Operator",
		description: "Operate organization flows and devices",
		permissions: [
			"organization.flows.read",
			"organization.flows.execute",
			"organization.devices.read",
			"organization.devices.connect",
		],
	},
	{
		key: "collaborator",
		name: "Collaborator",
		description: "Create and manage organization flows",
		permissions: [
			"organization.flows.read",
			"organization.flows.manage",
			"organization.flows.execute",
			"organization.devices.read",
		],
	},
	{
		key: "auditor",
		name: "Auditor",
		description: "Read-only organization audit access",
		permissions: [
			"organization.audit.read",
			"organization.flows.read",
			"organization.devices.read",
		],
	},
	{
		key: "viewer",
		name: "Viewer",
		description: "Read-only organization access",
		permissions: ["organization.flows.read", "organization.devices.read"],
	},
];

type Database = ReturnType<typeof createDb>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type OrganizationRbacDatabase = Database | Transaction;

export async function seedOrganizationRbac(
	db: OrganizationRbacDatabase,
	tenantId: string,
) {
	for (const permission of organizationPermissions) {
		await db
			.insert(tenantPermission)
			.values({
				id: crypto.randomUUID(),
				tenantId,
				...permission,
			})
			.onConflictDoUpdate({
				target: [tenantPermission.tenantId, tenantPermission.key],
				set: {
					description: permission.description,
					category: permission.category,
					updatedAt: new Date(),
				},
			});
	}

	for (const role of organizationSystemRoles) {
		await db
			.insert(tenantRole)
			.values({
				id: crypto.randomUUID(),
				tenantId,
				key: role.key,
				name: role.name,
				description: role.description,
				isSystem: true,
			})
			.onConflictDoUpdate({
				target: [tenantRole.tenantId, tenantRole.key],
				set: {
					name: role.name,
					description: role.description,
					isSystem: true,
					updatedAt: new Date(),
				},
			});
	}

	const [permissionRows, roleRows] = await Promise.all([
		db
			.select({ id: tenantPermission.id, key: tenantPermission.key })
			.from(tenantPermission)
			.where(eq(tenantPermission.tenantId, tenantId)),
		db
			.select({ id: tenantRole.id, key: tenantRole.key })
			.from(tenantRole)
			.where(eq(tenantRole.tenantId, tenantId)),
	]);
	const permissionIds = new Map(
		permissionRows.map((item) => [item.key, item.id]),
	);
	const roleIds = new Map(roleRows.map((item) => [item.key, item.id]));

	for (const role of organizationSystemRoles) {
		const roleId = roleIds.get(role.key);
		if (!roleId)
			throw new Error(`Organization role ${role.key} was not seeded`);
		await db
			.delete(tenantRolePermission)
			.where(
				and(
					eq(tenantRolePermission.tenantId, tenantId),
					eq(tenantRolePermission.roleId, roleId),
				),
			);
		if (role.permissions.length > 0) {
			await db.insert(tenantRolePermission).values(
				role.permissions.map((permissionKey) => {
					const permissionId = permissionIds.get(permissionKey);
					if (!permissionId) {
						throw new Error(
							`Organization permission ${permissionKey} was not seeded`,
						);
					}
					return { tenantId, roleId, permissionId };
				}),
			);
		}
	}

	return { permissionIds, roleIds };
}

/**
 * Seeds the system roles/permissions and assigns the owner role to
 * `ownerUserId`. Idempotent: safe to re-run for an already-seeded
 * organization (the assignment insert is on-conflict-do-nothing).
 */
export async function seedOrganizationRbacWithOwner(
	db: OrganizationRbacDatabase,
	tenantId: string,
	ownerUserId: string,
) {
	const { permissionIds, roleIds } = await seedOrganizationRbac(db, tenantId);
	const ownerRoleId = roleIds.get("owner");
	if (!ownerRoleId) throw new Error("Owner role was not seeded");
	await db
		.insert(tenantRoleAssignment)
		.values({
			tenantId,
			userId: ownerUserId,
			roleId: ownerRoleId,
			assignedByUserId: ownerUserId,
		})
		.onConflictDoNothing();
	return { permissionIds, roleIds };
}

/**
 * Repairs an organization that was provisioned before RBAC seeding existed
 * (sign-up created the tenant + owner membership but no tenant_role /
 * tenant_permission rows, so every organization.* route 403'd the owner).
 *
 * Deliberately narrow: it only acts when the organization has NO roles and
 * NO permissions at all, i.e. it was never seeded. An organization that was
 * seeded and later had assignments/permissions revoked keeps those rows, so
 * this can never resurrect deliberately revoked access. Only active legacy
 * owners (tenant_member.role = 'owner') receive the owner role; regular
 * members still need an explicit role assignment.
 *
 * Returns true when seeding happened.
 */
export async function healNeverSeededOrganizationRbac(
	db: Database,
	tenantId: string,
) {
	return db.transaction(async (tx) => {
		// Serialize concurrent first requests for the same organization so
		// the check-then-seed below cannot race itself.
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${tenantId}))`);
		const [existingRole] = await tx
			.select({ id: tenantRole.id })
			.from(tenantRole)
			.where(eq(tenantRole.tenantId, tenantId))
			.limit(1);
		if (existingRole) return false;
		const [existingPermission] = await tx
			.select({ id: tenantPermission.id })
			.from(tenantPermission)
			.where(eq(tenantPermission.tenantId, tenantId))
			.limit(1);
		if (existingPermission) return false;

		const { roleIds } = await seedOrganizationRbac(tx, tenantId);
		const ownerRoleId = roleIds.get("owner");
		if (!ownerRoleId) throw new Error("Owner role was not seeded");
		const owners = await tx
			.select({ userId: tenantMember.userId })
			.from(tenantMember)
			.where(
				and(
					eq(tenantMember.tenantId, tenantId),
					eq(tenantMember.role, "owner"),
					eq(tenantMember.status, "active"),
				),
			);
		if (owners.length > 0) {
			await tx
				.insert(tenantRoleAssignment)
				.values(
					owners.map((owner) => ({
						tenantId,
						userId: owner.userId,
						roleId: ownerRoleId,
						assignedByUserId: owner.userId,
					})),
				)
				.onConflictDoNothing();
		}
		return true;
	});
}

export async function backfillOrganizationRbac(db: Database) {
	const tenantIds = await db.select({ tenantId: tenant.id }).from(tenant);

	for (const { tenantId } of tenantIds) {
		const { roleIds } = await seedOrganizationRbac(db, tenantId);
		const members = await db
			.select({ userId: tenantMember.userId, legacyRole: tenantMember.role })
			.from(tenantMember)
			.where(
				and(
					eq(tenantMember.tenantId, tenantId),
					eq(tenantMember.status, "active"),
				),
			);

		const ownerRoleId = roleIds.get("owner");
		const collaboratorRoleId = roleIds.get("collaborator");
		if (!ownerRoleId || !collaboratorRoleId) {
			throw new Error("Organization backfill roles were not seeded");
		}
		if (members.length > 0) {
			await db
				.insert(tenantRoleAssignment)
				.values(
					members.map((member) => ({
						tenantId,
						userId: member.userId,
						roleId:
							member.legacyRole === "owner" ? ownerRoleId : collaboratorRoleId,
					})),
				)
				.onConflictDoNothing();
		}
	}
}

/** Papel padrão de quem entra por convite: leitura (viewer). */
export const defaultGuestRoleKey = "viewer";

/**
 * Atribui o papel padrão de convidado (`viewer`) a um membro que acabou
 * de aceitar convite. Sem isso o convidado nascia sem nenhuma atribuição
 * RBAC e recebia 403 nas rotas da organização.
 *
 * - Se o usuário já tem algum papel na organização, não mexe (não rebaixa
 *   quem já era membro e aceitou outro convite).
 * - Se a organização nunca foi semeada (sem papel viewer), semeia antes.
 * - Não ressemeia organização já semeada, para não desfazer permissões
 *   customizadas dos papéis do sistema.
 *
 * Retorna a chave do papel atribuído, ou null se já tinha papel.
 * Deve rodar na mesma transação que cria o tenant_member (a FK de
 * tenant_role_assignment exige o membro).
 */
export async function assignDefaultGuestRole(
	db: OrganizationRbacDatabase,
	tenantId: string,
	userId: string,
	assignedByUserId?: string | null,
): Promise<string | null> {
	const [existingAssignment] = await db
		.select({ roleId: tenantRoleAssignment.roleId })
		.from(tenantRoleAssignment)
		.where(
			and(
				eq(tenantRoleAssignment.tenantId, tenantId),
				eq(tenantRoleAssignment.userId, userId),
			),
		)
		.limit(1);
	if (existingAssignment) return null;

	let [guestRole] = await db
		.select({ id: tenantRole.id })
		.from(tenantRole)
		.where(
			and(
				eq(tenantRole.tenantId, tenantId),
				eq(tenantRole.key, defaultGuestRoleKey),
			),
		)
		.limit(1);
	if (!guestRole) {
		const { roleIds } = await seedOrganizationRbac(db, tenantId);
		const seededId = roleIds.get(defaultGuestRoleKey);
		if (!seededId) throw new Error("Guest role was not seeded");
		guestRole = { id: seededId };
	}

	await db
		.insert(tenantRoleAssignment)
		.values({
			tenantId,
			userId,
			roleId: guestRole.id,
			assignedByUserId: assignedByUserId ?? null,
		})
		.onConflictDoNothing();
	return defaultGuestRoleKey;
}
