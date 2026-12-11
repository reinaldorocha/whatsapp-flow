/** Compara JIDs ignorando o sufixo de dispositivo (ex.: 5511:3@s.whatsapp.net). */
export function sameWhatsAppJid(a?: string | null, b?: string | null) {
	if (!a || !b) return false;
	const base = (jid: string) => {
		const [user, domain] = jid.split("@");
		return `${user?.split(":")[0]}@${domain ?? ""}`;
	};
	return base(a) === base(b);
}

/** Participante é admin/superadmin nos metadados do grupo? */
export function isGroupAdminParticipant(
	participants:
		| readonly {
				id?: string;
				lid?: string;
				phoneNumber?: string;
				admin?: string | null;
				isAdmin?: boolean;
				isSuperAdmin?: boolean;
		  }[]
		| undefined,
	jids: readonly (string | undefined)[],
) {
	if (!participants) return undefined;
	const found = participants.find((participant) =>
		[participant.id, participant.lid, participant.phoneNumber].some((id) =>
			jids.some((jid) => sameWhatsAppJid(id, jid)),
		),
	);
	if (!found) return undefined;
	return Boolean(
		found.isAdmin ||
			found.isSuperAdmin ||
			found.admin === "admin" ||
			found.admin === "superadmin",
	);
}
