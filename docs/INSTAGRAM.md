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
  texto exato / qualquer texto) e, no comentário, post específico opcional
  (ID da mídia; vazio = qualquer post).
- Blocos novos no canvas, na categoria **Instagram**:
  - **Enviar DM (Instagram)** — texto com botão de link ou resposta rápida.
    Em fluxo de comentário, a primeira DM sai como *resposta privada* ao
    comentário (é assim que a Meta abre a conversa); as seguintes vão como
    DM normal.
  - **Responder comentário (Instagram)** — resposta pública no comentário.
  - **Enviar mídia na DM (Instagram)** — imagem/vídeo/áudio por URL pública.
  - **Segue o perfil? (Instagram)** — condição sim/não (gate de seguidor).
- Follow-up/lembrete = bloco **Aguardar (delay)** + **Enviar DM**, que já
  existiam. Tags, condição por tag e enviar e-mail (Fase 1) funcionam no
  fluxo do Instagram; blocos só de WhatsApp retornam erro claro nesse canal.
- Variáveis disponíveis nos textos: `{{username}}`, `{{nome}}`,
  `{{primeiro_nome}}`, `{{comentario}}`, `{{mensagem}}`, `{{profile_url}}`,
  além das variáveis comuns do fluxo.
- Contato do Instagram (igsid) é vinculado ao contato unificado e pode ser
  vinculado a um contato de outro canal por e-mail/telefone na tela do
  Instagram — as tags dos dois lados são fundidas.
- Quem manda “parar” (ou stop/cancelar/sair) na DM entra em opt-out e para
  de receber automações; “começar”/“voltar” reativa.
- DM de quem está numa sessão aguardando resposta retoma o fluxo em espera
  antes de testar palavra-chave.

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

- **Janela de 24h**: a Meta só permite responder DM dentro de 24h da última
  mensagem da pessoa (fora isso, só com tags de mensagem aprovadas, que não
  usamos). Resposta privada a comentário tem prazo próprio (7 dias) e é
  **uma por comentário**. Fluxos com delay longo podem falhar no envio —
  o erro fica registrado no log de execução do fluxo.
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

## O que ficou de fora desta fase (do UaiFlow)

- Publicação de conteúdo (feed, reels, stories, carrossel) e tela de
  conteúdo — o escopo já é pedido no OAuth para não precisar reconectar
  depois.
- Menu persistente e ice breakers do Messenger Profile.
- Caixa de entrada própria do Instagram e resposta manual pela tela
  (a conversa continua no app do Instagram; execuções ficam nos logs do
  fluxo e nos eventos recentes da tela do Instagram).
- Automação padrão/opt-in/opt-out configuráveis por perfil e pausa humana
  por contato (o opt-out por palavra-chave já funciona).
- Importação/exportação de automação em JSON do UaiFlow: os fluxos antigos
  precisam ser remontados no editor (gatilho + blocos equivalentes existem).
