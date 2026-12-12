# Paridade — UaiFlow e ZapRei → CRM único

Auditoria de 11–12/12/2026 (quatro frentes + integração), antes da instalação
na VPS. Fontes conferidas no código: UaiFlow em `insta-auto` (Next.js +
Supabase), ZapRei em `plugins/zaprei` do Getfy (Evolution GO) e este CRM
(WhatsApp QR/Meta + Instagram + Getfy + e-mail, Postgres puro).

Status: **Portada** (equivalente funcionando no CRM), **Parcial** (existe
com limite documentado), **Não portada** (não existe), **Fora de escopo**
(decisão do dono ou substituída por desenho melhor).

Relatórios de vendas (diário/semanal/mensal/anual do ZapRei) estão **fora
de escopo por decisão do dono** e não foram implementados.

## UaiFlow (Instagram)

| Item | Status | Observação |
| --- | --- | --- |
| Cadastro/login/recuperar senha | Parcial | Cadastro e login próprios (better-auth + organizações/RBAC); recuperação de senha por e-mail não tem tela própria |
| Login admin por senha única | Fora de escopo | Substituído por conta + papéis (RBAC) |
| Workspaces/perfis múltiplos | Portada | Organizações com membros, papéis e convites |
| Conectar conta IG (OAuth Instagram Login) | Portada | Token longo cifrado, renovação manual e automática |
| Conta principal (default) | Portada | `is_default` por conta, uma por organização, switch na tela (auditoria) |
| Canal ligado/desligado por conta | Portada | `channel_active`: desligado registra na caixa e respeita opt-out, mas não dispara automação (auditoria) |
| Copiar configuração de outra conta | Portada | Copia settings e, opcional, clona automações |
| Diagnóstico da conexão | Portada | Um clique: config, token, perfil, mídia, webhook, menu |
| Menu persistente + ice breakers | Portada | Editor, publicar/remover e buscar o atual da Meta |
| Fluxo padrão (boas-vindas) | Portada | Por conta, para DM/postback sem palavra-chave |
| Opt-in/opt-out configuráveis | Portada | Palavras próprias, confirmação e fluxo opcional |
| Pausa humana por contato | Portada | Manual, pela caixa e automática 24h na resposta manual |
| Gatilho comentário + seletor de mídia | Portada | Seleção múltipla via Graph API ou ID manual |
| Gatilho DM/palavra-chave | Portada | Contém/exata/qualquer texto |
| Gatilho resposta a story | Portada | Com seletor de story ativo |
| Gatilho por tag | Portada | No antigo era só "preparar"; aqui funciona |
| Múltiplos gatilhos no motor | Portada | Motor aceita vários gatilhos por fluxo (auditoria) |
| Editor de múltiplos gatilhos | Parcial | Motor suporta; editor visual ainda edita um gatilho por vez (arquivo compartilhado, risco evitado) |
| Bloco responder comentário | Portada | Público, um texto |
| Bloco resposta pública com rotação | Portada | Fixo ou aleatório |
| Bloco responder no privado | Portada | Resposta privada ao comentário |
| Bloco enviar DM | Portada | Com botão de link ou resposta rápida |
| Bloco botão/link/payload | Portada | Até 3 botões, payload ramifica; payload `automation:<id>` e URL tratados |
| Bloco respostas rápidas | Portada | Até 13, ramifica pela escolha (no antigo não ramificava) |
| Bloco link | Portada | Texto + botão de link; payload URL vai como texto (parcial de formato) |
| Bloco enviar mídia | Portada | Imagem/GIF/áudio/vídeo por URL; capa de vídeo na UI |
| Bloco enviar reação | Portada | No antigo existia no editor mas nunca executava; aqui executa |
| Condição segue o perfil / portão de seguidor | Portada | Seguir Agora/Já Segui com reconferência; `{{is_follower}}` |
| Esperar/lembrete (delay fixo/aleatório) | Portada | Bloco Aguardar + Enviar DM |
| Adicionar/remover tag, condição por tag | Portada | Mesma tag nos dois canais |
| Conectar automação | Portada | Pula para outro fluxo da conta, limite anti-ciclo |
| Re-disparo do último fluxo | Portada | Payload/fluxo anterior retomado (auditoria) |
| Saudações aleatórias | Parcial | Usa a primeira saudação da lista |
| Caixa de entrada do Direct | Portada | Histórico, painel do contato, resposta manual, busca/filtros/tags |
| Contatos IG + tags + vínculo | Portada | Contato unificado, vínculo por e-mail/telefone fundindo tags |
| Publicação feed/reel/story/carrossel | Portada | Por URL https, imediata ou agendada; busca/permalink |
| Upload de arquivo para publicação | Não portada | Só URL pública (a Meta baixa o arquivo) |
| Modelos prontos de automação | Portada | Galeria com 6 modelos |
| Exportar/importar fluxo JSON (CRM) | Portada | Sem segredos; importado nasce rascunho |
| Importar JSON do UaiFlow | Portada | Formato clássico e grafo (auditoria) |
| Migração automática de dados do Supabase | Não portada | Contas reconectam; automações remontam/importam |
| Páginas públicas privacidade/exclusão | Portada | Por organização, configuráveis, p/ App Review |
| Métricas dedicadas do Instagram | Parcial | Painel geral tem indicadores; sem tela de métricas IG própria |
| Manifest PWA | Parcial | Sem manifest instalável dedicado |
| Menção ao story | Fora de escopo | Era código morto no antigo |
| Fila/worker de eventos | Portada | Fila em Postgres com claim atômico e dedupe |
| Proteções janela 24h/teto 200 DMs/h | Portada | Teto atômico após auditoria; bloqueio registrado |

## ZapRei (WhatsApp via Getfy)

| Item | Status | Observação |
| --- | --- | --- |
| Eventos do Getfy (13) | Portada | Via webhook com token fail-closed (sem token, 401) |
| Vários fluxos por evento + filtro produto/oferta | Portada | Prioridade, regra clássica compatível |
| Carrinho abandonado no WhatsApp | Parcial | Patch do Getfy documentado (`PATCH-GETFY.md`), conferido por leitura; falta rodar phpunit e aplicar em branch do Getfy. Privacidade: telefone vai a todos os assinantes do webhook |
| Carrinho sem telefone só por e-mail | Portada | Blocos de WhatsApp ignorados, e-mail/tags funcionam |
| Link de acesso `{{link_acesso}}` | Portada | Sem senha, por segurança |
| Senha de acesso em variável | Fora de escopo | Não portar: senha nunca exposta |
| Variáveis nome/primeiro nome/e-mail/telefone | Portada | Primeiro nome incluído na auditoria |
| Variáveis produto/oferta/IDs | Portada | `{{produto_id}}`, `{{oferta_id}}` |
| Variável valor/valor formatado | Portada | Moeda do pedido |
| Valor pago com juros | Portada | `{{valor_pago_formatado}}` (auditoria) |
| Rótulo do método de pagamento | Portada | `{{rotulo_pagamento}}` (auditoria) |
| Pix copia e cola / QR Pix | Portada | `{{pix_copia_e_cola}}`, `{{pix_qrcode}}` |
| Boleto código/link | Portada | Linha digitável e PDF |
| Order bumps (seção/lista/nomes/total) | Portada | `{{bumps_*}}`, `{{tem_bumps}}` (auditoria) |
| Lista de itens principal + bumps | Portada | `{{itens_lista}}` (auditoria) |
| Link do checkout | Portada | `{{checkout_url}}` |
| Editor visual de fluxos | Portada | Canvas com paleta por canal, duplicar fluxo |
| Bloco enviar mensagem texto | Portada | Com variáveis e destinatário |
| Modos imagem/vídeo/áudio/documento | Portada | Blocos próprios nos dois provedores |
| Figurinha/cartão de contato/link com prévia | Portada | Nativo ou degradado documentado por provedor |
| Botões resposta/link/ligar/copiar/Pix | Parcial | Copiar não é nativo em Meta (só template) nem Baileys: código vai em mensagem separada; link nativo na Meta |
| Lista/enquete/localização | Portada | Blocos send-list/send-poll/send-location |
| Aguardar (delay) | Portada | Fixo/aleatório, segundos a horas |
| Condição genérica | Portada | Campo/operador/valor, incl. não-vazio |
| Presets de condição Getfy | Portada | Método, evento, status registrado, tem telefone, tem bumps (auditoria). Pedido pago ao vivo continua via tag |
| Aguardar resposta com ramificação | Portada | Sessão de espera com timeout |
| Destinatário cliente/número fixo/grupo | Portada | Grupo só via QR/Baileys |
| Grupos: gestão/participantes/conversa | Portada | Aba Grupos completa + comunidades (além do ZapRei) |
| Disparo/agendamento/campanha por grupo | Portada | Intervalo aleatório, teto, relatório por grupo |
| Modelos prontos (Pix/carrinho/acesso/pós-venda) | Portada | Sem senha no modelo de acesso |
| Simulador de fluxo | Portada | Sem enviar nem gravar |
| Teste real para número informado | Portada | Com confirmação e dados fictícios, separado do simulador (auditoria) |
| Histórico de execuções + reexecutar | Portada | Mesmas variáveis gravadas; envia de verdade |
| Contatos + importação CSV | Portada | Prévia, dedupe, tags; coluna produtos vira tag `produto:<nome>` (auditoria) |
| Campanhas agendadas + relatório | Portada | WhatsApp e e-mail, progresso, por destinatário |
| Públicos toda base/compradores/importados | Portada | Presets compradores (Getfy) e importados (CSV) + segmento produto (auditoria) |
| Tipos de mensagem de campanha | Portada | Texto/imagem/link/vídeo/áudio/documento/figurinha por URL (auditoria) |
| Proteções anti-ban de campanha | Portada | Intervalo aleatório, teto diário crescente, opt-out PARAR/descadastro, relação prévia |
| Catálogo de produtos do Getfy | Parcial | Sem fonte segura no webhook; produto entra por evento/segmento, sem catálogo navegável |
| Painel do produto (product panel) | Não portada | Sem equivalente dentro do Getfy; operação é no CRM |
| Conexão Evolution GO | Fora de escopo | Não portar: CRM usa QR/Baileys e API oficial Meta |
| Relatórios de vendas | Fora de escopo | Decisão do dono: não implementar |
| Permissões por capacidade | Portada | RBAC por organização; viewer não escreve nem envia (auditoria) |

## Erros corrigidos na auditoria (backend/segurança)

1. Webhooks Getfy e Instagram aceitavam sem token/secret → fail-closed (401).
   Vale esta regra onde qualquer doc antiga disser o contrário.
2. Papel viewer conseguia escrever/enviar → somente leitura.
3. SSRF em mídia por URL → validação de destino.
4. Delay em loop travava a execução → proteção no motor.
5. Dedupe do Getfy descartava renovação de assinatura e Pix regenerado.
6. Teto de 200 DMs/hora do Instagram não era atômico; claim de evento.
7. Teto diário de campanha no fuso America/Fortaleza.
8. Rate limit e sessão do OAuth reforçados.
9. Campanha travada: varredura de recuperação + transação.

## Conhecidos não corrigidos (documentados)

- Viewer ainda lê dados da organização (leitura ampla por desenho atual).
- Escopo `device.userId` em parte das consultas (dono do dispositivo).
- SSRF residual em redirecionamentos exóticos de mídia.
- Falha parcial em multi-fluxo do Getfy pode deixar parte disparada.
- Editor de múltiplos gatilhos IG, métricas IG dedicadas e PWA: parciais acima.
- Botão copiar Pix não nativo nos provedores atuais (degradação documentada).
- Nada validado com conta/número real nem subida Docker neste ambiente:
  primeira validação real é na VPS com número/conta de teste (checklist
  na seção 12 do `README-INSTALACAO.md`).
