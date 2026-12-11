# Instagram no CRM único

Módulo portado do UaiFlow (ManyChat de Instagram do Reinaldo) para dentro do
CRM único, **sem Supabase**: Drizzle/PostgreSQL puro, login e organizações do
better-auth que já existiam, e o mesmo editor de fluxos do WhatsApp.

## Como funciona (resumo)

- Cada conta do Instagram conectada vira um “device-sombra”
  (`device.provider = 'instagram'`). A automação é um **fluxo comum** com
  gatilho do Instagram, publicado nessa conta: logs de execução, sessões de
  espera, delay agendado, contatos e tags reaproveitam o motor existente.
- Gatilhos no bloco de gatilho do fluxo: **Comentário no Instagram**,
  **DM no Instagram** e **Resposta a story**, com palavra-chave (contém /
  texto exato / qualquer texto).
  - **Seletor de mídia/story** (comentário e story): “Todos” ou
    “Específicos”, listando posts/reels/stories ativos da conta conectada
    (Graph API, com miniatura e legenda; stories primeiro), com seleção
    múltipla — ou colando o ID da mídia manualmente. Sem conta conectada,
    o painel avisa e o ID manual continua funcionando.
  - **Gatilho por tag**: campo opcional com tags separadas por vírgula;
    com tags preenchidas, o fluxo só dispara para contato que já tenha
    pelo menos uma delas. (No UaiFlow esse item era só “preparar”.)
- Blocos no canvas, na categoria **Instagram** (paridade com o editor do
  UaiFlow — ver tabela comparativa abaixo):
  - **Enviar DM** — texto com botão de link ou resposta rápida. Em fluxo
    de comentário, a primeira DM sai como *resposta privada* ao comentário
    (é assim que a Meta abre a conversa); as seguintes vão como DM normal.
  - **Responder no privado** — mensagem privada (resposta privada ao
    comentário; se já usada ou sem comentário, DM normal).
  - **Responder comentário** — resposta pública, um texto.
  - **Resposta pública com rotação** — lista de textos, modo fixo
    (primeiro) ou rotação aleatória a cada comentário.
  - **Botão/link/payload** — até 3 botões: link (abre URL) e/ou payload
    (postback). Botão de payload **ramifica**: o fluxo aguarda o toque e
    segue pela saída daquela opção no canvas. Tem atalho “Usar botões
    Seguir Agora / Já Segui”.
  - **Respostas rápidas** — texto + até 13 respostas rápidas; aguarda o
    toque e ramifica pela saída da opção escolhida.
  - **Link** — texto + botão de link.
  - **Enviar mídia na DM** — imagem/GIF/áudio/vídeo por URL pública
    (GIF sai como imagem, como no executor do UaiFlow).
  - **Enviar reação** — emoji na última DM recebida. Em fluxo de
    comentário não há DM para reagir e o bloco registra erro. (No UaiFlow
    o bloco existia no editor, mas o executor nunca o executava.)
  - **Segue o perfil?** — condição sim/não. Com o **portão de seguidor**
    preenchido, quem não segue recebe a mensagem com os botões
    **🔗 Seguir Agora** (link do perfil da conta) e **✅ Já Segui**
    (postback); o fluxo aguarda o toque e confere de novo — se ainda não
    segue, reenvia o portão.
  - **Conectar automação** — pula para outro fluxo da mesma conta (mesmas
    variáveis, contato e tags) e encerra o fluxo atual. O destino precisa
    estar ativo e vinculado à mesma conta; há limite de 5 conexões
    encadeadas contra ciclo.
- **Ramificação conforme a resposta**: botão de payload, resposta rápida
  e o “Já Segui” usam a sessão de espera do motor (mesmo mecanismo dos
  blocos interativos do WhatsApp), com tempo limite e avisos configuráveis
  no painel do bloco. Resposta que não combina com nenhuma opção mantém a
  sessão aguardando; DM de quem está numa sessão retoma o fluxo em espera
  antes de testar palavra-chave.
- **Esperar/lembrete** = bloco **Aguardar (delay)** + **Enviar DM**. O
  Aguardar agora tem as opções do UaiFlow: tempo **fixo** ou **aleatório**
  (entre mínimo e máximo), em segundos, minutos ou horas — o “atraso
  inteligente” que no UaiFlow ficava dentro de cada bloco de resposta.
  Tags, condição por tag, condição genérica e enviar e-mail funcionam no
  fluxo do Instagram; blocos só de WhatsApp retornam erro claro nesse canal.
- Variáveis disponíveis nos textos: `{{username}}`, `{{nome}}`,
  `{{primeiro_nome}}`, `{{name}}`, `{{first_name}}`, `{{comentario}}`,
  `{{mensagem}}`, `{{profile_url}}`, `{{conta_username}}`,
  `{{perfil_conta_url}}`, `{{automation_name}}`, além das variáveis comuns
  do fluxo.
- Contato do Instagram (igsid) é vinculado ao contato unificado e pode ser
  vinculado a um contato de outro canal por e-mail/telefone na tela do
  Instagram — as tags dos dois lados são fundidas.
- Quem manda “parar” (ou stop/cancelar/sair) na DM entra em opt-out e para
  de receber automações; “começar”/“voltar” reativa.

## Tabela comparativa: UaiFlow → CRM único

| UaiFlow (antigo) | CRM único | Situação |
| --- | --- | --- |
| Gatilho Comentário/Post + escolher mídia | Gatilho Comentário + seletor de mídia (múltipla) | Novo seletor |
| Gatilho Palavra-chave | Palavra-chave no gatilho (contém/exata/qualquer) | Já existia |
| Gatilho por tag (“preparar”) | Campo “Gatilho por tag” no gatilho | Novo (não existia no antigo) |
| Responder comentário (`commentReply`) | Responder comentário | Já existia |
| Responder no privado (`privateReply`) | Responder no privado | Novo |
| Enviar mensagem (`dm`) | Enviar DM | Já existia |
| Botão/link/payload (`buttonMessage`) | Botão/link/payload, com ramificação por payload | Novo |
| Enviar mídia (`mediaMessage`) | Enviar mídia na DM (imagem/GIF/áudio/vídeo) | Já existia + GIF |
| Enviar reação (`reaction`, nunca executava) | Enviar reação na última DM | Novo |
| Resposta pública com rotação (`publicReply`) | Resposta pública com rotação (fixo/aleatório) | Novo |
| Link (`link`) | Link | Novo |
| Condição (`condition`, portão de seguidor) | Segue o perfil? + portão Seguir Agora/Já Segui com reconferência | Já existia + portão |
| Esperar (`reminder`, delay fixo/aleatório) | Aguardar (fixo/aleatório, s/min/h) + Enviar DM | Equivalente ampliado |
| Respostas rápidas (`quickReplies`, anexadas à DM) | Respostas rápidas com ramificação | Novo (antes não ramificava) |
| Adicionar etiqueta (`tagAction`) | Adicionar tag (Fase 1) | Equivalente já existente |
| Conectar automação (`automationLink`, follow-ups) | Conectar automação (pula para o outro fluxo) | Novo |
| Finalizar (`end`) | Fim | Equivalente já existente |

Diferenças de comportamento: no UaiFlow as respostas rápidas eram
anexadas à DM anterior e o fluxo seguia sem esperar; aqui o bloco envia o
próprio texto e aguarda a escolha para ramificar. O “conectar automação”
antigo enfileirava os follow-ups da outra automação; aqui executa o outro
fluxo inteiro a partir do gatilho dele, com as mesmas variáveis.

## Criar o app na Meta

1. A conta do Instagram precisa ser **profissional** (comercial ou criador).
2. Em [developers.facebook.com](https://developers.facebook.com), crie um app
   e adicione o produto **Instagram** com **login do Instagram**
   (Instagram API with Instagram Login).
3. Em *Instagram → Configuração da API com login do Instagram*, copie o
   **ID do app do Instagram** e a **chave secreta do app do Instagram**
   (são diferentes do ID/segredo do app do Facebook).
4. Cadastre a **URI de redirecionamento OAuth** (a tela do Instagram no CRM
   mostra a URL exata para copiar):
   `https://SEU-SERVIDOR/api/instagram/oauth/callback`
5. Configure o **webhook** do Instagram:
   - URL de callback: `https://SEU-SERVIDOR/api/instagram/webhook`
   - Token de verificação: o mesmo valor de `INSTAGRAM_WEBHOOK_VERIFY_TOKEN`
   - Campos assinados: `comments` e `messages`
6. Permissões pedidas no OAuth: `instagram_business_basic`,
   `instagram_business_manage_messages`,
   `instagram_business_manage_comments`,
   `instagram_business_content_publish` e
   `instagram_business_manage_insights` (as mesmas do UaiFlow).

> `SEU-SERVIDOR` é o domínio público do servidor do CRM (o mesmo de
> `AUTH_URL`), com HTTPS. A Meta não aceita localhost no webhook/redirect
> em produção; para testar local, use um túnel HTTPS e ajuste `AUTH_URL`
> ou `INSTAGRAM_REDIRECT_URI`.

## Variáveis de ambiente

No `.env` da raiz (ou no ambiente do servidor):

```bash
INSTAGRAM_APP_ID=            # ID do app do Instagram (login do Instagram)
INSTAGRAM_APP_SECRET=        # chave secreta do app do Instagram
INSTAGRAM_WEBHOOK_VERIFY_TOKEN=  # invente um valor; igual ao cadastrado na Meta
INSTAGRAM_REDIRECT_URI=      # opcional; padrão: AUTH_URL + /api/instagram/oauth/callback
INSTAGRAM_GRAPH_API_VERSION=v25.0
```

Sem `INSTAGRAM_APP_ID`/`INSTAGRAM_APP_SECRET` o módulo fica desligado: a
tela avisa e conectar retorna erro claro. O token de cada conta é guardado
**cifrado** (AES-256-GCM com `SETTINGS_ENCRYPTION_KEY`, o mesmo mecanismo
dos outros segredos do projeto) e renovado automaticamente quando está para
vencer (token de longa duração dura ~60 dias; a renovação roda na subida do
servidor e a cada 12h para tokens que vencem em até 10 dias, e também pelo
botão “Renovar token” na tela).

## Limitações importantes

- **Janela de 24h e teto de envio**: o sistema bloqueia DM fora da
  janela de 24h da última interação da pessoa e acima de 200 DMs/hora
  por conta (ver "Proteções de envio" abaixo). Resposta privada a
  comentário tem prazo próprio (7 dias) e é **uma por comentário**.
- **Revisão do app (App Review)**: sem aprovação da Meta, só contas com
  função no app (admin/desenvolvedor/testador) conseguem conectar e receber
  webhooks. Para usar com clientes, submeta as permissões
  `instagram_business_manage_messages` e
  `instagram_business_manage_comments` à revisão, com política de
  privacidade e URL de exclusão de dados públicas.
- Uma conta do Instagram pertence a **uma organização por vez** neste CRM
  (o webhook da Meta só traz o ID da conta; é assim que ele é roteado).
  Desconecte de uma organização antes de conectar em outra.
- Só o **dono da organização** conecta/desconecta a conta e vincula
  contatos.
- A assinatura `X-Hub-Signature-256` do webhook é validada quando
  `INSTAGRAM_APP_SECRET` está configurado (em produção, sempre). Eventos
  repetidos da Meta são deduplicados pelo ID do comentário/mensagem.

## Frente Instagram: operação do dia a dia

- **Fluxo padrão (boas-vindas)**: na tela do Instagram, por conta, escolha
  um fluxo ativo publicado na conta e ligue. DM ou toque em botão sem
  palavra-chave correspondente cai nele. O modelo "Boas-vindas" já vem
  pronto na galeria.
- **Opt-in/opt-out configuráveis**: palavras extras (ou só as suas, sem as
  padrão "parar/sair/começar/voltar"), confirmação enviada na DM e fluxo
  opcional ao parar/voltar (ex.: etiquetar). Pedir para parar funciona
  mesmo com pausa humana ativa. Atenção: blocos de DM dentro do fluxo de
  opt-out são bloqueados pela proteção de opt-out — use o texto de
  confirmação para a despedida.
- **Pausa humana por contato**: botão na tela de Contatos, na conversa do
  Direct do Instagram ou automática por 24h ao responder manualmente.
  Enquanto pausado, o motor não dispara fluxo, não retoma sessão e não
  envia continuação agendada (delay/follow-up) para aquele contato, em
  WhatsApp, Instagram, Getfy/webhook e agendamento.
- **Caixa de entrada do Instagram** ("Direct do Instagram" no menu):
  conversas, histórico (inclui comentários e envios bloqueados), painel
  do contato com tags/seguidor/opt-out/pausa e resposta manual de DM.
- **Modelos prontos**: galeria na tela do Instagram (comentário+seguidor,
  DM com menu, story, boas-vindas, follow-up na janela de 24h, lead com
  tag). Cria fluxo em rascunho na conta; ajuste e ative.
- **Proteções de envio**: janela de 24h da Meta (DM só sai se a pessoa
  interagiu — DM, story, toque em botão ou comentário — nas últimas 24h;
  resposta privada a comentário é isenta da janela) e teto de 200 DMs
  por hora por conta. Envio bloqueado fica registrado na conversa com o
  motivo e o bloco do fluxo registra erro.
- **Menu persistente e ice breakers**: monte na tela do Instagram e
  publique na Meta com um clique (máx. 5 itens de menu, 4 perguntas). O
  toque chega como DM com o payload configurado.
- **Diagnóstico**: botão "Testar conexão agora" confere configuração do
  servidor, validade do token, perfil, mídia, assinatura de webhook e
  menu/ice breakers publicados, em pt-BR.
- **Publicação de conteúdo**: feed, reel, story (imagem/vídeo) e
  carrossel por URL pública https, agora ou agendado (job da fila +
  varredura a cada 5 min). Vídeo pode levar minutos processando na Meta.
- **Exportar/importar fluxo**: JSON no formato do CRM, sem segredos
  (token de webhook e segredo do bloco Chamar webhook não viajam).
  Importado nasce em rascunho, sem dispositivo.
- **Páginas públicas**: `/privacidade/<organização>` e
  `/exclusao-de-dados/<organização>` (id ou slug), com nome/contato
  configuráveis na tela do Instagram — são as URLs para o App Review.

## O que continua de fora

- Importação do JSON de automação do UaiFlow/Supabase: os fluxos antigos
  precisam ser remontados no editor ou exportados/importados entre
  instalações deste CRM. Migração automática de dados do Supabase também
  não existe (contas reconectam).
- Upload de mídia para publicação: a publicação usa URL pública https
  (a Meta baixa o arquivo); não há envio de arquivo do computador.
