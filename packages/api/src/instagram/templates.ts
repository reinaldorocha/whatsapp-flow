/**
 * Modelos prontos de automação do Instagram (frente Instagram, item 4).
 *
 * O UaiFlow não tinha galeria de modelos; estes são os fluxos montados
 * mais comuns dele (comentário+seguidor, palavra-chave na DM, story,
 * boas-vindas, follow-up e captação de lead), já no formato de nós/
 * arestas do canvas deste CRM, com textos de exemplo em pt-BR para a
 * pessoa só trocar palavra-chave, textos e links. Criar a partir do
 * modelo gera um fluxo em rascunho publicado na conta escolhida —
 * nada é ativado sem revisão.
 */

export type TemplateNode = {
	id: string;
	type: string;
	position: { x: number; y: number };
	deletable?: boolean;
	data: Record<string, unknown>;
};

export type TemplateEdge = {
	id: string;
	source: string;
	target: string;
	sourceHandle?: string | null;
};

export type InstagramTemplate = {
	id: string;
	nome: string;
	descricao: string;
	categoria: string;
	gatilho: string;
	build: () => {
		nome: string;
		descricao: string;
		nodes: TemplateNode[];
		edges: TemplateEdge[];
		triggerConfig: Record<string, unknown>;
	};
};

const LABELS: Record<string, string> = {
	trigger: "Gatilho",
	"ig-send-dm": "Enviar DM (Instagram)",
	"ig-private-reply": "Responder no privado (Instagram)",
	"ig-public-reply": "Resposta pública (Instagram)",
	"ig-quick-replies": "Respostas rápidas (Instagram)",
	"ig-button-message": "Botão/link/payload (Instagram)",
	"ig-link": "Link (Instagram)",
	"ig-follower-condition": "Segue o perfil? (Instagram)",
	"add-tag": "Adicionar tag",
	delay: "Aguardar (delay)",
	end: "Fim",
};

function node(
	id: string,
	type: string,
	x: number,
	y: number,
	data: Record<string, unknown> = {},
): TemplateNode {
	const category =
		type === "trigger"
			? "trigger"
			: type === "delay" || type === "ig-follower-condition"
				? "logic"
				: "action";
	return {
		id,
		type,
		position: { x, y },
		...(type === "trigger" ? { deletable: false } : {}),
		data: {
			id,
			nodeType: type,
			label: LABELS[type] ?? type,
			category,
			...data,
		},
	};
}

function edge(
	source: string,
	target: string,
	sourceHandle?: string,
): TemplateEdge {
	return {
		id: `e-${source}-${sourceHandle ?? "out"}-${target}`,
		source,
		target,
		...(sourceHandle ? { sourceHandle } : {}),
	};
}

function triggerNode(
	triggerKind: "instagram_comment" | "instagram_dm" | "instagram_story",
	keywords: string[],
	matchType: "contains" | "exact" | "any" = "contains",
): TemplateNode {
	return node("trigger", "trigger", 40, 160, {
		triggerKind,
		keyword: keywords[0] ?? "",
		keywords,
		matchType,
		postId: "",
		postIds: [],
		tagNames: [],
	});
}

function triggerConfigOf(trigger: TemplateNode): Record<string, unknown> {
	const data = trigger.data;
	return {
		triggerKind: data.triggerKind,
		keywords: data.keywords,
		matchType: data.matchType,
		postId: null,
		postIds: [],
		tagNames: [],
	};
}

export const INSTAGRAM_TEMPLATES: InstagramTemplate[] = [
	{
		id: "comentario-seguidor-link",
		nome: "Comentário → seguidor → link na DM",
		descricao:
			"Quem comenta a palavra-chave recebe resposta pública, o portão de seguidor (Seguir Agora / Já Segui) e, seguindo o perfil, o link na DM. O clássico do UaiFlow para entregar isca digital.",
		categoria: "Comentários",
		gatilho: "Comentário com palavra-chave",
		build() {
			const trigger = triggerNode("instagram_comment", ["eu quero"]);
			const nodes = [
				trigger,
				node("publica", "ig-public-reply", 320, 160, {
					igPublicReplies: [
						"Te chamei na DM, {{primeiro_nome}}! 💌",
						"Olha sua DM, {{primeiro_nome}} 👀",
						"Pronto! Te mandei no privado ✨",
					],
					igPublicReplyMode: "random",
				}),
				node("seguidor", "ig-follower-condition", 600, 160, {
					igGateText:
						"Oi, {{primeiro_nome}}! Para liberar seu material, siga o perfil e toque em Já Segui 👇",
					igGateFollowLabel: "🔗 Seguir Agora",
					igGateConfirmLabel: "✅ Já Segui",
					igGateFollowUrl: "",
				}),
				node("entrega", "ig-link", 900, 60, {
					igText: "Perfeito! Aqui está o seu material 🎁",
					igButtonLabel: "Acessar agora",
					igButtonUrl: "https://exemplo.com/material",
				}),
				node("tag-lead", "add-tag", 1180, 60, { tagName: "lead-instagram" }),
				node("nao-segue", "ig-send-dm", 900, 300, {
					igText:
						"Quando seguir o perfil, comenta de novo que eu te mando o link 😉",
				}),
			];
			const edges = [
				edge("trigger", "publica"),
				edge("publica", "seguidor"),
				edge("seguidor", "entrega", "true"),
				edge("seguidor", "nao-segue", "false"),
				edge("entrega", "tag-lead"),
			];
			return {
				nome: "Comentário → seguidor → link na DM",
				descricao:
					"Modelo: comentário com 'eu quero', resposta pública, portão de seguidor e link na DM. Troque a palavra-chave, os textos e o link.",
				nodes,
				edges,
				triggerConfig: triggerConfigOf(trigger),
			};
		},
	},
	{
		id: "dm-palavra-chave-menu",
		nome: "DM com palavra-chave → menu de opções",
		descricao:
			"Quem chama na DM com a palavra-chave (ex.: preço) recebe um menu de respostas rápidas e cada toque segue para uma resposta diferente.",
		categoria: "Direct",
		gatilho: "DM com palavra-chave",
		build() {
			const trigger = triggerNode("instagram_dm", ["preço", "preco", "valor"]);
			const nodes = [
				trigger,
				node("menu", "ig-quick-replies", 320, 160, {
					igText: "Oi, {{primeiro_nome}}! O que você quer saber?",
					igQuickReplies: [
						{ id: "qr_precos", title: "Ver preços", payload: "menu_precos" },
						{
							id: "qr_comprar",
							title: "Quero comprar",
							payload: "menu_comprar",
						},
						{
							id: "qr_atendente",
							title: "Falar com atendente",
							payload: "menu_atendente",
						},
					],
					timeoutMinutes: 1440,
					replyWarnings: [],
				}),
				node("precos", "ig-send-dm", 640, 40, {
					igText:
						"Nossos preços começam em R$ 00,00. Troque este texto pela sua tabela 😉",
				}),
				node("comprar", "ig-link", 640, 200, {
					igText: "Boa! É só tocar no botão para finalizar 👇",
					igButtonLabel: "Comprar agora",
					igButtonUrl: "https://exemplo.com/comprar",
				}),
				node("atendente", "ig-send-dm", 640, 360, {
					igText:
						"Já te passo para um atendente, {{primeiro_nome}}. Um instante!",
				}),
				node("tag-atendimento", "add-tag", 920, 360, {
					tagName: "quer-atendimento",
				}),
			];
			const edges = [
				edge("trigger", "menu"),
				edge("menu", "precos", "option:menu_precos"),
				edge("menu", "comprar", "option:menu_comprar"),
				edge("menu", "atendente", "option:menu_atendente"),
				edge("atendente", "tag-atendimento"),
			];
			return {
				nome: "DM com palavra-chave → menu de opções",
				descricao:
					"Modelo: DM com 'preço' abre menu de respostas rápidas com ramificação. Troque palavra-chave, textos e link.",
				nodes,
				edges,
				triggerConfig: triggerConfigOf(trigger),
			};
		},
	},
	{
		id: "story-palavra-chave",
		nome: "Resposta a story → DM com link",
		descricao:
			"Quem responde ao story com a palavra-chave recebe o link na DM e ganha uma tag para você acompanhar quem veio do story.",
		categoria: "Stories",
		gatilho: "Resposta a story com palavra-chave",
		build() {
			const trigger = triggerNode("instagram_story", ["link"]);
			const nodes = [
				trigger,
				node("dm", "ig-link", 320, 160, {
					igText: "Aqui está o link que você pediu, {{primeiro_nome}} 👇",
					igButtonLabel: "Abrir link",
					igButtonUrl: "https://exemplo.com/story",
				}),
				node("tag-story", "add-tag", 600, 160, { tagName: "veio-do-story" }),
			];
			const edges = [edge("trigger", "dm"), edge("dm", "tag-story")];
			return {
				nome: "Resposta a story → DM com link",
				descricao:
					"Modelo: resposta a story com 'link' recebe DM com botão e tag. Selecione o story no gatilho se quiser restringir.",
				nodes,
				edges,
				triggerConfig: triggerConfigOf(trigger),
			};
		},
	},
	{
		id: "boas-vindas-padrao",
		nome: "Boas-vindas (fluxo padrão da DM)",
		descricao:
			"Para usar como fluxo padrão: qualquer DM sem palavra-chave recebe boas-vindas com menu. Depois de criar, selecione este fluxo em Instagram → Fluxo padrão.",
		categoria: "Direct",
		gatilho: "DM (qualquer texto)",
		build() {
			const trigger = triggerNode("instagram_dm", [], "any");
			const nodes = [
				trigger,
				node("menu", "ig-quick-replies", 320, 160, {
					igText:
						"Oi, {{primeiro_nome}}! 👋 Como posso te ajudar? Toque em uma opção:",
					igQuickReplies: [
						{
							id: "qr_catalogo",
							title: "Ver catálogo",
							payload: "boas_catalogo",
						},
						{ id: "qr_pedido", title: "Meu pedido", payload: "boas_pedido" },
						{
							id: "qr_humano",
							title: "Falar com humano",
							payload: "boas_humano",
						},
					],
					timeoutMinutes: 1440,
					replyWarnings: [],
				}),
				node("catalogo", "ig-link", 640, 40, {
					igText: "Nosso catálogo completo está aqui 👇",
					igButtonLabel: "Ver catálogo",
					igButtonUrl: "https://exemplo.com/catalogo",
				}),
				node("pedido", "ig-send-dm", 640, 200, {
					igText:
						"Me manda o número do pedido ou o e-mail da compra que eu verifico para você.",
				}),
				node("humano", "ig-send-dm", 640, 360, {
					igText: "Certo! Um atendente já continua por aqui 🙋",
				}),
				node("tag-humano", "add-tag", 920, 360, {
					tagName: "quer-atendimento",
				}),
			];
			const edges = [
				edge("trigger", "menu"),
				edge("menu", "catalogo", "option:boas_catalogo"),
				edge("menu", "pedido", "option:boas_pedido"),
				edge("menu", "humano", "option:boas_humano"),
				edge("humano", "tag-humano"),
			];
			return {
				nome: "Boas-vindas (fluxo padrão da DM)",
				descricao:
					"Modelo de fluxo padrão: DM sem palavra-chave recebe menu de boas-vindas. Selecione em Instagram → Fluxo padrão.",
				nodes,
				edges,
				triggerConfig: triggerConfigOf(trigger),
			};
		},
	},
	{
		id: "follow-up-lembrete",
		nome: "Follow-up: oferta + lembretes na janela de 24h",
		descricao:
			"DM com palavra-chave recebe a oferta, um lembrete 1h depois e outro 20h depois — tudo dentro da janela de 24h da Meta.",
		categoria: "Direct",
		gatilho: "DM com palavra-chave",
		build() {
			const trigger = triggerNode("instagram_dm", [
				"oferta",
				"promoção",
				"promocao",
			]);
			const nodes = [
				trigger,
				node("oferta", "ig-link", 320, 160, {
					igText:
						"{{primeiro_nome}}, sua oferta está reservada por 24h 🎁 Toque para garantir:",
					igButtonLabel: "Garantir oferta",
					igButtonUrl: "https://exemplo.com/oferta",
				}),
				node("espera-1h", "delay", 600, 160, {
					delayMode: "fixed",
					delayValue: 1,
					delayUnit: "hours",
				}),
				node("lembrete-1", "ig-send-dm", 860, 160, {
					igText: "Passando para lembrar da sua oferta, {{primeiro_nome}} 😉",
				}),
				node("espera-19h", "delay", 1140, 160, {
					delayMode: "fixed",
					delayValue: 19,
					delayUnit: "hours",
				}),
				node("lembrete-2", "ig-link", 1400, 160, {
					igText: "Últimas horas da oferta, {{primeiro_nome}}! ⏰",
					igButtonLabel: "Aproveitar",
					igButtonUrl: "https://exemplo.com/oferta",
				}),
			];
			const edges = [
				edge("trigger", "oferta"),
				edge("oferta", "espera-1h"),
				edge("espera-1h", "lembrete-1"),
				edge("lembrete-1", "espera-19h"),
				edge("espera-19h", "lembrete-2"),
			];
			return {
				nome: "Follow-up: oferta + lembretes na janela de 24h",
				descricao:
					"Modelo: oferta na DM + lembretes em 1h e 20h (janela de 24h da Meta). Troque palavra-chave, textos e link.",
				nodes,
				edges,
				triggerConfig: triggerConfigOf(trigger),
			};
		},
	},
	{
		id: "comentario-lead-tag",
		nome: "Comentário → DM privada → etiqueta de lead",
		descricao:
			"Quem comenta a palavra-chave recebe resposta privada pedindo o toque de confirmação e ganha a tag de lead para campanhas futuras.",
		categoria: "Comentários",
		gatilho: "Comentário com palavra-chave",
		build() {
			const trigger = triggerNode("instagram_comment", ["quero"]);
			const nodes = [
				trigger,
				node("privada", "ig-private-reply", 320, 160, {
					igText:
						"Oi, {{primeiro_nome}}! Vi seu comentário 👀 Toque em uma opção para continuar:",
				}),
				node("confirma", "ig-quick-replies", 600, 160, {
					igText: "Você quer receber as novidades por aqui?",
					igQuickReplies: [
						{ id: "qr_sim", title: "Quero sim", payload: "lead_sim" },
						{ id: "qr_nao", title: "Agora não", payload: "lead_nao" },
					],
					timeoutMinutes: 1440,
					replyWarnings: [],
				}),
				node("tag-lead", "add-tag", 880, 60, { tagName: "lead-instagram" }),
				node("obrigado", "ig-send-dm", 1140, 60, {
					igText: "Pronto, {{primeiro_nome}}! Você entrou para a lista 🎉",
				}),
				node("sem-problema", "ig-send-dm", 880, 300, {
					igText: "Sem problema! Se mudar de ideia, é só chamar 😉",
				}),
			];
			const edges = [
				edge("trigger", "privada"),
				edge("privada", "confirma"),
				edge("confirma", "tag-lead", "option:lead_sim"),
				edge("confirma", "sem-problema", "option:lead_nao"),
				edge("tag-lead", "obrigado"),
			];
			return {
				nome: "Comentário → DM privada → etiqueta de lead",
				descricao:
					"Modelo: comentário com 'quero' → resposta privada → confirmação → tag lead-instagram.",
				nodes,
				edges,
				triggerConfig: triggerConfigOf(trigger),
			};
		},
	},
];

export function listInstagramTemplates() {
	return INSTAGRAM_TEMPLATES.map(
		({ id, nome, descricao, categoria, gatilho }) => ({
			id,
			nome,
			descricao,
			categoria,
			gatilho,
		}),
	);
}

export function buildInstagramTemplate(templateId: string) {
	const template = INSTAGRAM_TEMPLATES.find((item) => item.id === templateId);
	if (!template) return null;
	return template.build();
}
