# Frente Instagram — entrega

Cópia de trabalho: `~/workspace/crm-unico-ig` (base 248 pass/0 fail).
Sem push, sem conta real da Meta. Interface e mensagens em pt-BR.

## Item a item

1. **Fluxo padrão + opt-in/opt-out configuráveis — feito.**
   Por conta (`instagram_account_settings`): fluxo padrão ligado/desligado
   para DM/toque em botão sem palavra-chave correspondente (precisa estar
   ativo e publicado na conta); palavras extras de parar/voltar ou só as
   próprias (desligando as padrão); confirmação de opt-out/opt-in enviada
   na DM; fluxo opcional ao parar/voltar. Tela na página do Instagram.
   Limitação: blocos de DM dentro do fluxo de opt-out são bloqueados pela
   proteção de opt-out (item 5) — a despedida vai pelo texto de
   confirmação. Story sem match não cai no fluxo padrão (só DM/postback,
   como pedido).
2. **Pausa humana por contato — feito.**
   Tabela `contact_automation_pause` no contato unificado, com prazo
   (ou sem prazo) e motivo. O motor respeita em: início de fluxo
   (`executeFlow`, todos os canais — WhatsApp, Instagram, Getfy/webhook,
   agendamento), retomada de sessão (`resumeWaitingSession` e
   `resumeWaitingSessionById`, sem consumir a sessão), continuação após
   delay (`continueFlowExecution`, encerra a execução) e aviso de espera
   (`flow-jobs`). UI: botão na tela de Contatos, na conversa do Direct e
   automática por 24h na resposta manual. Opt-out continua funcionando
   durante a pausa. Limitação: mesmo cliente em dois dispositivos/canais
   sem vínculo tem dois contatos; a pausa vale para o registro pausado.
3. **Caixa de entrada do Instagram — feito.**
   Rota `/dashboard/<org>/instagram-inbox` ("Direct do Instagram" no
   menu): conversas do device-sombra reaproveitando
   `inbox_thread`/`inbox_message`, histórico (DM, story, postback,
   comentário, envios da automação/manual e bloqueios com motivo),
   painel do contato (tags, seguidor, opt-out, e-mail/telefone, pausa,
   janela de 24h e DMs na última hora) e resposta manual de DM pausando
   a automação por 24h. Limitação: conversas anteriores a esta frente
   não têm histórico (só eventos novos são registrados); mídia recebida
   sem texto aparece como "(sem texto)".
4. **Modelos prontos — feito.** Galeria com 6 fluxos montados no padrão
   do UaiFlow (comentário+seguidor+link, DM com menu, story+link,
   boas-vindas p/ fluxo padrão, follow-up 1h/20h, comentário→lead com
   tag). O UaiFlow não tinha galeria; os modelos foram montados dos
   padrões dele. Criar gera fluxo em rascunho já na conta, validado pelo
   `validateFlowGraph` (teste cobre todos).
5. **Proteções de envio IG — feito.**
   Cliente protegido (`guard.ts`) em todos os envios de DM: automação
   (executor), aviso de espera, resposta manual e confirmação de opt.
   Janela de 24h ancorada na última interação registrada (DM, story,
   toque em botão ou comentário); resposta privada a comentário isenta
   da janela. Teto de 200 DMs/hora por conta contando enviadas/enviando
   na caixa de entrada, com linha reservada antes do envio. Opt-out
   bloqueia automação (manual/sistema isentos dessa regra, não da
   janela/teto). Bloqueio vira erro no bloco + registro na conversa.
   Limitações: a contagem do teto não é trava atômica (corrida residual
   entre envios simultâneos, mitigada pela reserva); DMs enviadas fora
   do CRM (app do Instagram) não contam nem ancoram a janela.
6. **Menu persistente + ice breakers — feito.**
   Editor por conta (máx. 5 itens, 4 perguntas), salvar rascunho,
   publicar/remover na Meta via `messenger_profile` (cliente Graph com
   fetch mockado nos testes) e data de publicação registrada.
7. **Diagnóstico da conexão — feito.** Um clique testa configuração do
   servidor, validade do token, perfil, mídia, assinatura de webhook e
   menu/ice breakers publicados; resultado legível em pt-BR com
   ok/aviso/erro e resumo.
8. **Publicação de conteúdo — feito.**
   Feed, reel, story imagem/vídeo e carrossel (2–10) por URL pública
   https: contêiner → aguarda FINISHED (poll) → publica → permalink.
   Agendamento pela fila existente: job novo `instagram.publication`
   enfileirado com `runAt` + varredura de vencidas a cada 5 min no
   servidor. Cancelar agendada e tentar de novo após erro pela tela.
   Limitação: sem upload de arquivo (só URL); vídeo longo pode passar
   do poll (30×5s) e cair em erro com orientação de tentar de novo.
9. **Exportar/importar fluxo em JSON — feito.**
   Formato `crm-unico-fluxo` v1, sem segredos (token de webhook e
   segredo do Chamar webhook removidos; importação avisa para
   recadastrar). Validação de formato/versão/tamanho/blocos conhecidos/
   ligações/grafo. Importado nasce em rascunho, sem dispositivo.
   Limitação: bloco Conectar automação mantém o id da origem (aviso na
   importação); JSON do UaiFlow não é aceito.
10. **Páginas públicas — feito.**
    `GET /privacidade/:org` e `GET /exclusao-de-dados/:org` (id ou slug
    da organização), pt-BR, com nome/contato/texto extra configuráveis
    na tela do Instagram e URLs prontas para copiar para o App Review.
    Limitação: servidas pelo servidor da API (mesmo domínio via proxy
    reverso do guia de instalação); sem organização, 404.

## Arquivos novos

- Schema/migração: `packages/db/src/schema/instagram-extras.ts`,
  `packages/db/src/migrations/0008_instagram_extras.sql` (+ snapshot).
  **Migração 0008** — a integração pode renumerar; se renumerar, ajustar
  a tag em `packages/db/scripts/migrate.ts` (`0008_instagram_extras`).
- API: `packages/api/src/instagram/settings.ts`, `pause.ts`, `guard.ts`,
  `templates.ts`, `diagnostics.ts`, `publishing.ts`, `flow-transfer.ts`,
  `public-pages.ts`, `router-helpers.ts`;
  `packages/api/src/routers/instagram-extras.ts`,
  `instagram-inbox.ts`, `contact-pause.ts`.
- Testes: `packages/api/src/instagram/extras.test.ts`,
  `templates-transfer.test.ts`, `publishing-diagnostics.test.ts`,
  `service-extras.test.ts` (30 testes novos).
- Web: `apps/web/src/components/instagram-extras.tsx`,
  `instagram-inbox.tsx`, `pausa-automacao.tsx`,
  `apps/web/src/routes/dashboard.$organizationSlug.instagram-inbox.tsx`.

## Arquivos compartilhados alterados (menor alteração possível)

- `packages/db/src/schema/index.ts` — 1 linha (export do schema novo).
- `packages/db/scripts/migrate.ts` — tabelas novas no preflight + índice
  da migração 0008.
- `packages/db/src/migrations/meta/_journal.json` — entrada 0008
  (gerada pelo drizzle-kit; formatação em tabs restaurada).
- `packages/api/src/routers/index.ts` — registra `instagramExtras`,
  `instagramInbox`, `contactPause`.
- `packages/api/src/engine/flow-executor.ts` — pausa em
  executeFlow/resume/continue + cliente IG protegido no bloco IG.
- `packages/api/src/engine/flow-jobs.ts` — aviso de espera com pausa +
  cliente protegido.
- `packages/api/src/engine/job-types.ts` — job `instagram.publication`.
- `apps/server/src/index.ts` — rotas públicas, registro de conversa e
  confirmação de opt no job de eventos IG, handler + varredura de
  publicações.
- `apps/web/src/components/sidebar.tsx` — item "Direct do Instagram".
- `apps/web/src/routes/dashboard.$organizationSlug.instagram.tsx` —
  seções novas por conta/organização, rótulo do status `pausado`, link
  para o Direct.
- `apps/web/src/routes/dashboard.$organizationSlug.contacts.tsx` —
  botão de pausa na linha do contato.
- `apps/web/src/routeTree.gen.ts` — regenerado pelo build (rota nova).
- Arquivos do módulo IG (não compartilhados com outras frentes, mas
  existentes): `packages/api/src/instagram/client.ts` (métodos de
  menu/ice/diagnóstico/publicação), `service.ts` (fluxo padrão, opt
  configurável, pausa, registro de conversa),
  `service.test.ts` (cast no mock do cliente),
  `docs/INSTAGRAM.md` (seções novas; removido o "ficou de fora").

## Validação (resultados reais)

- `bun install` na cópia; suíte `packages/api`: **278 pass / 0 fail**
  (base 248; +30 novos). Cliente Meta mockado (fetch e cliente
  injetáveis); nenhuma conta real.
- Typecheck: `apps/web` ok, `apps/server` ok, `packages/db` ok;
  `packages/api` mantém exatamente os **25 erros pré-existentes** em
  testes não tocados.
- Build do web (`vite build`) ok, com a rota nova na árvore.
- Biome limpo nos arquivos alterados/criados.
- **Não validado**: migração contra Postgres real (sem Postgres/Docker
  neste ambiente; SQL gerado pelo drizzle-kit só com tabelas novas),
  Graph API real (menu/ice/publicação/diagnóstico/webhook), telas no
  navegador. Primeira validação real: VPS + conta IG de teste.
