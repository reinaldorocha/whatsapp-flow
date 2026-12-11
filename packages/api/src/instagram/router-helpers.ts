import { TRPCError } from "@trpc/server";
import { instagramAccount } from "@whatsapp-flow/db/schema/instagram";
import { and, eq } from "drizzle-orm";
import { requireTenantMembership } from "../authorization/tenant-access";
import { decryptInstagramToken } from "./service";

type Db = Parameters<typeof requireTenantMembership>[0];

/** Mesmo critério do router do Instagram: alterar é só do dono. */
export async function requireInstagramOwner(
	db: Db,
	tenantId: string,
	userId: string,
) {
	const membership = await requireTenantMembership(db, tenantId, userId);
	if (membership.role !== "owner") {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Só o dono da organização pode alterar o Instagram",
		});
	}
	return membership;
}

export async function requireInstagramAccount(
	db: Db,
	tenantId: string,
	accountId: string,
) {
	const [account] = await db
		.select()
		.from(instagramAccount)
		.where(
			and(
				eq(instagramAccount.id, accountId),
				eq(instagramAccount.tenantId, tenantId),
			),
		)
		.limit(1);
	if (!account) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Conta do Instagram não encontrada nesta organização",
		});
	}
	return account;
}

export function requireInstagramToken(account: {
	accessTokenEncrypted: string;
	isActive: boolean;
}): string {
	const token = account.isActive ? decryptInstagramToken(account) : null;
	if (!token) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"Conta do Instagram desconectada ou token indisponível; reconecte",
		});
	}
	return token;
}
