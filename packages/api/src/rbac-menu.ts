import type { PermissionKey } from "./rbac";

const ALL_PERMISSION_KEYS: PermissionKey[] = [
	"users.read",
	"users.manage",
	"users.suspend",
	"users.revoke_sessions",
	"roles.read",
	"roles.manage",
	"roles.assign",
	"audit.read",
	"audit.export",
	"audit.verify",
	"devices.read",
	"devices.manage",
	"devices.connect",
	"devices.delete",
	"flows.read",
	"flows.manage",
	"flows.execute",
	"webhooks.read",
	"webhooks.manage",
	"inbox.read",
	"inbox.send",
	"inbox.manage",
	"settings.read",
	"metrics.read",
	"jobs.read",
	"jobs.manage",
];

/**
 * Permissões que o menu lateral usa para mostrar/esconder itens.
 *
 * O menu filtrava só pelo RBAC global (user_role_assignment): o dono da
 * organização, que tem papel "owner" na organização mas pode não ter
 * atribuição global nenhuma, não via Dispositivos/Fluxos/Caixa de
 * entrada/Webhooks/Usuários/Papéis/Auditoria/Configurações. Agora:
 * - dono da organização (tenant_member.role = "owner") vê todos os itens;
 * - membro vê o item se tiver a permissão equivalente na organização
 *   (organization.*) ou a permissão global correspondente;
 * - membro sem permissão nenhuma continua sem ver os itens.
 */
export const menuReadPermissionKeys: PermissionKey[] = [
	"devices.read",
	"flows.read",
	"inbox.read",
	"webhooks.read",
	"users.read",
	"roles.read",
	"audit.read",
	"settings.read",
];

const organizationToMenuPermission: Record<string, PermissionKey> = {
	"organization.devices.read": "devices.read",
	"organization.flows.read": "flows.read",
	"organization.members.read": "users.read",
	"organization.roles.read": "roles.read",
	"organization.audit.read": "audit.read",
};

export function menuPermissions(input: {
	globalPermissions: Iterable<string>;
	organizationPermissions?: Iterable<string>;
	isOrganizationOwner?: boolean;
}): PermissionKey[] {
	const result = new Set<PermissionKey>();
	for (const key of input.globalPermissions) {
		if ((ALL_PERMISSION_KEYS as string[]).includes(key)) {
			result.add(key as PermissionKey);
		}
	}
	for (const key of input.organizationPermissions ?? []) {
		const mapped = organizationToMenuPermission[key];
		if (mapped) result.add(mapped);
	}
	if (input.isOrganizationOwner) {
		for (const key of menuReadPermissionKeys) result.add(key);
	}
	return [...result].sort();
}
