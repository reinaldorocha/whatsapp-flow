import { describe, expect, mock, test } from "bun:test";
import {
	applyAddTag,
	applyRemoveTag,
	evaluateTagCondition,
	executeSendEmailNode,
	type FlowContactRef,
	resolveEmailRecipient,
	type TagStore,
} from "./flow-node-actions";

/**
 * Fake em memória do TagStore com a mesma semântica da implementação
 * Drizzle: tag por (dono, nome sem diferenciar maiúsculas), contato por
 * (deviceId, contactKey) e vínculo contato↔tag único.
 */
function createFakeTagStore() {
	const owners = new Map<string, string>([["device-1", "user-1"]]);
	const contacts = new Map<string, { id: string; ref: FlowContactRef }>();
	const tags = new Map<string, { id: string; userId: string; name: string }>();
	const links = new Set<string>();
	let seq = 0;
	const contactKey = (ref: FlowContactRef) =>
		`${ref.deviceId}:${ref.contactKey}`;
	const tagKey = (userId: string, name: string) =>
		`${userId}:${name.toLowerCase()}`;

	const store: TagStore = {
		async resolveOwnerUserId(deviceId) {
			return owners.get(deviceId) ?? null;
		},
		async findContactId(ref) {
			return contacts.get(contactKey(ref))?.id ?? null;
		},
		async ensureContact(ref) {
			const existing = contacts.get(contactKey(ref));
			if (existing) return existing.id;
			const id = `contact-${++seq}`;
			contacts.set(contactKey(ref), { id, ref });
			return id;
		},
		async findOrCreateTag(userId, name) {
			const existing = tags.get(tagKey(userId, name));
			if (existing) return { id: existing.id, name: existing.name };
			const created = { id: `tag-${++seq}`, userId, name };
			tags.set(tagKey(userId, name), created);
			return { id: created.id, name: created.name };
		},
		async addContactTag(contactId, tagId) {
			links.add(`${contactId}:${tagId}`);
		},
		async removeContactTagByName(contactId, userId, name) {
			const found = tags.get(tagKey(userId, name));
			if (!found) return false;
			return links.delete(`${contactId}:${found.id}`);
		},
		async contactHasTag(contactId, userId, name) {
			const found = tags.get(tagKey(userId, name));
			return found ? links.has(`${contactId}:${found.id}`) : false;
		},
	};
	return { store, contacts, tags, links };
}

const ref: FlowContactRef = {
	deviceId: "device-1",
	contactKey: "phone:5511999999999",
	contactNumber: "5511999999999",
	replyJid: "5511999999999@s.whatsapp.net",
};

describe("add-tag", () => {
	test("cria contato e tag inexistentes e vincula", async () => {
		const { store, contacts, tags, links } = createFakeTagStore();
		const result = await applyAddTag(store, ref, "  cliente-vip ");
		expect(result).toEqual({ ok: true, output: "tag-adicionada:cliente-vip" });
		expect(contacts.size).toBe(1);
		expect([...tags.values()]).toEqual([
			expect.objectContaining({ userId: "user-1", name: "cliente-vip" }),
		]);
		expect(links.size).toBe(1);
	});

	test("reutiliza tag existente sem diferenciar maiúsculas e é idempotente", async () => {
		const { store, tags, links } = createFakeTagStore();
		await applyAddTag(store, ref, "Cliente-VIP");
		const result = await applyAddTag(store, ref, "cliente-vip");
		expect(result.ok).toBe(true);
		expect(tags.size).toBe(1);
		expect(links.size).toBe(1);
	});

	test("nome vazio ou longo demais retorna erro sem criar nada", async () => {
		const { store, contacts, tags } = createFakeTagStore();
		expect(await applyAddTag(store, ref, "  ")).toEqual({
			ok: false,
			error: "Informe o nome da tag",
		});
		const long = await applyAddTag(store, ref, "x".repeat(65));
		expect(long.ok).toBe(false);
		expect(contacts.size).toBe(0);
		expect(tags.size).toBe(0);
	});

	test("conversa de grupo retorna erro no bloco", async () => {
		const { store } = createFakeTagStore();
		const result = await applyAddTag(
			store,
			{ ...ref, replyJid: "123@g.us" },
			"vip",
		);
		expect(result.ok).toBe(false);
		expect(result.error).toContain("conversa privada");
	});
});

describe("remove-tag", () => {
	test("remove o vínculo existente", async () => {
		const { store, links } = createFakeTagStore();
		await applyAddTag(store, ref, "aguardando-pagamento");
		const result = await applyRemoveTag(store, ref, "AGUARDANDO-PAGAMENTO");
		expect(result).toEqual({
			ok: true,
			output: "tag-removida:AGUARDANDO-PAGAMENTO",
		});
		expect(links.size).toBe(0);
	});

	test("contato inexistente é no-op de sucesso e não cria contato nem tag", async () => {
		const { store, contacts, tags } = createFakeTagStore();
		const result = await applyRemoveTag(store, ref, "vip");
		expect(result).toEqual({ ok: true, output: "tag-nao-aplicada:vip" });
		expect(contacts.size).toBe(0);
		expect(tags.size).toBe(0);
	});

	test("tag não aplicada é no-op de sucesso", async () => {
		const { store } = createFakeTagStore();
		await applyAddTag(store, ref, "outra");
		const result = await applyRemoveTag(store, ref, "vip");
		expect(result).toEqual({ ok: true, output: "tag-nao-aplicada:vip" });
	});
});

describe("tag-condition", () => {
	test("true quando o contato tem a tag, false depois de remover", async () => {
		const { store } = createFakeTagStore();
		expect(await evaluateTagCondition(store, ref, "comprou")).toBe(false);
		await applyAddTag(store, ref, "comprou");
		expect(await evaluateTagCondition(store, ref, "COMPROU")).toBe(true);
		await applyRemoveTag(store, ref, "comprou");
		expect(await evaluateTagCondition(store, ref, "comprou")).toBe(false);
	});

	test("contato ou tag inexistentes retornam false sem criar nada", async () => {
		const { store, contacts, tags } = createFakeTagStore();
		expect(await evaluateTagCondition(store, ref, "vip")).toBe(false);
		expect(contacts.size).toBe(0);
		expect(tags.size).toBe(0);
	});

	test("grupo e nome vazio retornam false", async () => {
		const { store } = createFakeTagStore();
		await applyAddTag(store, ref, "vip");
		expect(
			await evaluateTagCondition(store, { ...ref, replyJid: "1@g.us" }, "vip"),
		).toBe(false);
		expect(await evaluateTagCondition(store, ref, "")).toBe(false);
	});
});

describe("send-email", () => {
	const render = (variables: Record<string, string>) => (text: string) =>
		text.replace(/\{\{([\w.]+)\}\}/g, (_, key: string) => {
			const name = key.startsWith("variables.")
				? key.slice("variables.".length)
				: key;
			return variables[name] ?? `{{${key}}}`;
		});

	test("envia para o e-mail do contato (variável email) com template resolvido", async () => {
		const send = mock(async () => ({ sent: true }));
		const variables = { email: "cliente@exemplo.com", nome: "Ana" };
		const result = await executeSendEmailNode({
			data: {
				emailTo: "",
				emailSubject: "Olá, {{nome}}",
				emailBody: "Seu pedido {{variables.pedido}} foi aprovado.",
			},
			variables: { ...variables, pedido: "123" },
			render: render({ ...variables, pedido: "123" }),
			send,
		});
		expect(result).toEqual({
			ok: true,
			output: "email-enviado:cliente@exemplo.com",
		});
		expect(send).toHaveBeenCalledWith({
			to: "cliente@exemplo.com",
			subject: "Olá, Ana",
			text: "Seu pedido 123 foi aprovado.",
		});
	});

	test("campo Para configurável (com variável) tem prioridade", async () => {
		const send = mock(async () => ({ sent: true }));
		const variables = {
			email: "contato@exemplo.com",
			dono: "loja@exemplo.com",
		};
		const result = await executeSendEmailNode({
			data: { emailTo: "{{dono}}", emailSubject: "Aviso", emailBody: "Oi" },
			variables,
			render: render(variables),
			send,
		});
		expect(result.ok).toBe(true);
		expect(send).toHaveBeenCalledWith(
			expect.objectContaining({ to: "loja@exemplo.com" }),
		);
	});

	test("sem destinatário retorna erro e não envia", async () => {
		const send = mock(async () => ({ sent: true }));
		const result = await executeSendEmailNode({
			data: { emailTo: "{{email}}", emailSubject: "Aviso", emailBody: "Oi" },
			variables: {},
			render: render({}),
			send,
		});
		expect(result.ok).toBe(false);
		expect(result.error).toContain("Sem destinatário");
		expect(send).not.toHaveBeenCalled();
	});

	test("destinatário inválido e assunto/corpo vazios retornam erro", async () => {
		const send = mock(async () => ({ sent: true }));
		const invalid = await executeSendEmailNode({
			data: { emailTo: "nao-e-email", emailSubject: "A", emailBody: "B" },
			variables: {},
			render: render({}),
			send,
		});
		expect(invalid.ok).toBe(false);
		expect(invalid.error).toContain("inválido");
		const noSubject = await executeSendEmailNode({
			data: { emailTo: "a@b.com", emailSubject: " ", emailBody: "B" },
			variables: {},
			render: render({}),
			send,
		});
		expect(noSubject.error).toContain("assunto");
		expect(send).not.toHaveBeenCalled();
	});

	test("falha do SMTP vira erro do bloco, sem lançar", async () => {
		const send = mock(async () => ({
			sent: false,
			error: "SMTP is not configured",
		}));
		const result = await executeSendEmailNode({
			data: { emailTo: "a@b.com", emailSubject: "A", emailBody: "B" },
			variables: {},
			render: render({}),
			send,
		});
		expect(result).toEqual({
			ok: false,
			error: "Falha ao enviar e-mail: SMTP is not configured",
		});
	});

	test("resolveEmailRecipient ignora template não resolvido", () => {
		expect(
			resolveEmailRecipient({
				configuredTo: "{{email}}",
				variables: { contact_email: "c@exemplo.com" },
			}),
		).toBe("c@exemplo.com");
		expect(
			resolveEmailRecipient({ configuredTo: "", variables: {} }),
		).toBeNull();
	});
});
