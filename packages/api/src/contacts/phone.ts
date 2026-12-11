/**
 * Normalização de telefone para o formato usado pelo sistema:
 * só dígitos, com código do país (ex.: "5586999990000"), que é o formato
 * de `contact.phoneNumber` e do JID `<telefone>@s.whatsapp.net`.
 *
 * Aceita os formatos comuns no Brasil e no Getfy/CSV:
 * - "5586999990000" (já normalizado, como o Getfy envia)
 * - "+55 (86) 99999-0000", "(86) 99999-0000", "86 99999-0000"
 * - "086999990000" (zero de tronco), "005586999990000" (prefixo 00)
 * - fixo com DDD: "(86) 3222-0000" → "558632220000"
 *
 * Retorna null quando não dá para confiar no número (curto demais,
 * sem DDD, vazio). Números internacionais fora do Brasil com código do
 * país (12 a 15 dígitos, sem começar com 55) são mantidos como estão.
 */
export function normalizePhone(value: unknown): string | null {
	if (typeof value !== "string" && typeof value !== "number") return null;
	let digits = String(value).replace(/\D/g, "");
	if (!digits) return null;

	// Prefixo internacional "00" (ex.: 0055...).
	if (digits.startsWith("00") && digits.length > 12) {
		digits = digits.slice(2);
	}
	// Zero de tronco nacional (ex.: 086 99999-0000).
	if (
		digits.startsWith("0") &&
		(digits.length === 11 || digits.length === 12)
	) {
		digits = digits.slice(1);
	}

	if (digits.length === 10 || digits.length === 11) {
		// DDD + número, sem código do país: assume Brasil.
		const ddd = Number(digits.slice(0, 2));
		if (ddd < 11) return null;
		return `55${digits}`;
	}

	if (digits.startsWith("55")) {
		// 55 + DDD + 8 ou 9 dígitos.
		if (digits.length !== 12 && digits.length !== 13) return null;
		const ddd = Number(digits.slice(2, 4));
		if (ddd < 11) return null;
		return digits;
	}

	// Outro país, já com código do país.
	if (digits.length >= 12 && digits.length <= 15) return digits;
	return null;
}

export function isValidEmail(value: unknown): value is string {
	return (
		typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
	);
}
