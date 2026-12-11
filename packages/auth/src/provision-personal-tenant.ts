import type { createDb } from "@whatsapp-flow/db";
import { seedOrganizationRbacWithOwner } from "@whatsapp-flow/db/organization-rbac";
import { tenant, tenantMember } from "@whatsapp-flow/db/schema/tenant";

/**
 * Provisions the personal organization for a newly created user: tenant,
 * owner membership, and the organization RBAC seed with the owner role
 * assigned. Without the RBAC seed every organization.* route rejects the
 * owner with "Organization permission required", because permission checks
 * read tenant_role_assignment / tenant_role_permission.
 *
 * Runs in one transaction and is idempotent, so a repeated hook invocation
 * for the same user does not duplicate rows (system role/permission rows are
 * upserted and their mappings re-synced to the canonical definitions, the
 * same semantics seedOrganizationRbac has everywhere else).
 */
export async function provisionPersonalTenant(
	db: ReturnType<typeof createDb>,
	user: { id: string; name: string },
) {
	await db.transaction(async (tx) => {
		await tx
			.insert(tenant)
			.values({
				id: user.id,
				name: `${user.name}'s workspace`,
				createdByUserId: user.id,
			})
			.onConflictDoNothing();
		await tx
			.insert(tenantMember)
			.values({ tenantId: user.id, userId: user.id, role: "owner" })
			.onConflictDoNothing();
		await seedOrganizationRbacWithOwner(tx, user.id, user.id);
	});
}
