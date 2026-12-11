import { describe, expect, test } from "bun:test";
import { isGroupAdminParticipant, sameWhatsAppJid } from "./group-helpers";

describe("helpers de grupo", () => {
	test("sameWhatsAppJid ignora sufixo de dispositivo", () => {
		expect(
			sameWhatsAppJid(
				"5586999990000:3@s.whatsapp.net",
				"5586999990000@s.whatsapp.net",
			),
		).toBe(true);
		expect(sameWhatsAppJid("123@lid", "456@lid")).toBe(false);
		expect(sameWhatsAppJid(undefined, "123@lid")).toBe(false);
	});

	test("isGroupAdminParticipant reconhece admin/superadmin por JID ou LID", () => {
		const participants = [
			{
				id: "111@lid",
				phoneNumber: "5586111110000@s.whatsapp.net",
				admin: "admin" as const,
			},
			{ id: "5586222220000@s.whatsapp.net", admin: null },
			{ id: "333@lid", isSuperAdmin: true },
		];
		expect(
			isGroupAdminParticipant(participants, ["5586111110000@s.whatsapp.net"]),
		).toBe(true);
		expect(
			isGroupAdminParticipant(participants, ["5586222220000@s.whatsapp.net"]),
		).toBe(false);
		expect(isGroupAdminParticipant(participants, ["333@lid"])).toBe(true);
		expect(isGroupAdminParticipant(participants, ["999@lid"])).toBeUndefined();
		expect(isGroupAdminParticipant(undefined, ["333@lid"])).toBeUndefined();
	});
});
