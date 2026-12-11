# Frente CAMPANHAS — itens 17–19

Cópia de trabalho: `~/workspace/crm-unico-camp` (sem push, sem número/conta
real, nenhuma campanha real enviada). Interface e docs em pt-BR.
Guia de uso: `docs/CAMPANHAS.md`.

## Item 17 — Módulo de campanhas WhatsApp + e-mail ✅

- Página nova **Campanhas** (`/dashboard/<org>/campaigns`, item no menu):
  criar (rascunho/agendar/iniciar agora), prévia do público, lista com
  progresso e contagem por status, pausar/retomar/cancelar, relatório por
  destinatário com filtro de status, provedor de e-mail de campanhas e
  lista de opt-outs.
- Público: **lista** (contatos escolhidos), **tag** ou **segmento**
  (tags + origem do contato + **produto comprado** via eventos
  `pedido_pago` do getfy, casando telefone/e-mail; sugestões de produtos já
  vistos). WhatsApp usa os contatos do próprio dispositivo que envia
  (Baileys ou Meta, via `sendDeviceMessage` existente).
- Agendamento (`scheduledAt`), progresso (% + por status, atualização a
  cada 5s na tela), pausar/cancelar/retomar, relatório por destinatário:
  pendente/enviando/enviado/entregue/erro/opt-out/cancelado, com destino,
  horário e detalhe do erro.
- Motor: um job `campaign.dispatch` na fila de jobs do Postgres envia **uma**
  mensagem e agenda a próxima com intervalo aleatório. Reserva atômica do
  destinatário (pendente→enviando) evita envio duplicado com jobs
  simultâneos; “enviando” travado >15 min volta para pendente.
- Variáveis `{{nome}}`, `{{primeiro_nome}}`, `{{telefone}}`, `{{email}}`.
- Público materializado ao agendar/iniciar (opt-outs já entram como
  `opt_out` no relatório).

## Item 18 — Proteções obrigatórias ✅

- **Intervalo aleatório** sorteado entre mín/máx (padrão WA 30–90s, e-mail
  5–20s), com limites duros na API (WA mín. 10s; teto WA máx. 1000/dia,
  e-mail 10000/dia).
- **Teto diário configurável e crescente** (padrão WA 50 +10/dia; e-mail
  200 +50/dia), somando todas as campanhas do canal da organização no dia
  (calendário local do servidor); ao bater, agenda para o dia seguinte e a
  tela mostra “Teto diário atingido (x/y)”.
- **Opt-out nos dois canais**:
  - WhatsApp: palavra-chave na mensagem inteira (PARAR/sair/cancelar/não
    quero receber…; VOLTAR desfaz) via listener próprio em
    `device:message`, sem tocar no dispatcher de fluxos. Instrução
    “Responda PARAR” acrescentada ao texto se ausente.
  - E-mail: link de descadastro no rodapé + página pública de confirmação
    `GET/POST /api/campanhas/descadastrar` (token HMAC sem expiração; GET
    não descadastra, POST confirma, inclusive one-click RFC 8058).
  - Conferido na montagem do público e de novo na hora do envio; pendentes
    do destino viram `opt_out` ao registrar. Opt-out manual na tela;
    remoção só pelo dono.
- **Só relação prévia por padrão** (já conversou / origem message|getfy /
  evento getfy com mesmo telefone/e-mail; CSV/agenda/manual fora), com
  aviso claro e confirmação explícita para desligar (API recusa sem ela).
- **Avisos de risco de banimento** na tela (reforço para QR/Baileys) e na
  prévia do público.
- **E-mail com provedor/subdomínio separado**: tabela
  `campaign_email_setting` por organização (host/porta/usuário/senha
  cifrada/remetente), só dono altera. SMTP transacional de recuperação só
  com opção marcada **e** confirmação explícita de risco; sem provedor e
  sem autorização, a campanha de e-mail não inicia e o envio falha com
  aviso. Cabeçalhos `List-Unsubscribe` + `List-Unsubscribe-Post` em todo
  e-mail de campanha.

## Item 19 — Convidado sem RBAC (403) ✅

- `assignDefaultGuestRole` em `packages/db/src/organization-rbac.ts`:
  atribui o papel padrão de convidado **`viewer`** (leitura de fluxos e
  dispositivos) a quem aceita convite, na mesma transação que cria o
  `tenant_member` em `tenant.acceptInvite` (com `assignedByUserId` = quem
  convidou; auditoria registra `guestRole`).
- Não mexe em quem já tem papel; semeia a organização se ela nunca foi
  semeada, sem ressemeiar organização já semeada (não desfaz permissões
  customizadas).

## Migração

- **`0008_campanhas`** (gerada com drizzle-kit; integração pode renumerar):
  tabelas `campaign`, `campaign_recipient`, `campaign_opt_out`,
  `campaign_email_setting` + índices/FKs; snapshot `0008_snapshot.json` e
  entrada no journal (formatação original em tabs preservada).

## Arquivos novos

- `packages/db/src/schema/campaign.ts`
- `packages/db/src/migrations/0008_campanhas.sql`,
  `packages/db/src/migrations/meta/0008_snapshot.json`
- `packages/api/src/campaigns/protections.ts` (ritmo/teto/opt-out/token/
  List-Unsubscribe/avisos), `service.ts` (motor), `store.ts` (Drizzle,
  público, remetentes), `email.ts` (provedor separado x transacional),
  `jobs.ts` (fila + listener PARAR), `unsubscribe.ts` (página pública),
  `campaigns.test.ts`
- `packages/api/src/routers/campaign.ts` (router tRPC próprio)
- `apps/web/src/routes/dashboard.$organizationSlug.campaigns.tsx`
- `docs/CAMPANHAS.md`, `FRENTE-CAMP.md` (este arquivo)

## Arquivos compartilhados alterados (menor alteração possível)

1. `packages/db/src/schema/index.ts` — export do schema novo (1 linha).
2. `packages/db/src/migrations/meta/_journal.json` — entrada da migração.
3. `packages/db/scripts/migrate.ts` — tabelas novas no preflight de
   migração (lista + índice da migração 0008).
4. `packages/db/src/organization-rbac.ts` — **item 19**: função nova
   `assignDefaultGuestRole` no fim do arquivo (nada existente alterado).
5. `packages/api/src/engine/job-types.ts` — tipo/payload/chave do job
   `campaign.dispatch`.
6. `packages/api/src/email.ts` — `headers`/`fromName` opcionais em
   `EmailMessage`/transporte e `sendEmailWithConfig` (config SMTP
   explícita) reutilizando o envio existente; comportamento atual
   inalterado sem esses campos.
7. `packages/api/src/routers/index.ts` — registro do router `campaign`.
8. `packages/api/src/routers/tenant.ts` — **item 19**: aceite de convite
   atribui papel de convidado (select ganha `invitedByUserId`).
9. `packages/api/src/organization-rbac.test.ts` e
   `packages/api/src/routers/tenant.test.ts` — testes do item 19.
10. `apps/server/src/index.ts` — rotas públicas de descadastro, handler do
    job `campaign.dispatch` e início do listener de opt-out.
11. `apps/web/src/components/sidebar.tsx` — item “Campanhas” no menu.
12. `apps/web/src/routeTree.gen.ts` — regenerado pelo build (rota nova).

Não tocados: dispatcher/executor de fluxos, contatos/tags, importação CSV,
Instagram, getfy, `~/workspace/crm-unico` e demais cópias.

## Testes e validação (resultados reais)

- `bun install` na cópia (node_modules não veio copiado).
- Base conferida antes: `packages/api` **248 pass / 0 fail**.
- Novos: **22 testes** — `campaigns.test.ts` (18: intervalo aleatório,
  teto crescente/dia, limites de ritmo, palavra-chave opt-out/opt-in,
  template/PARAR, token de descadastro, provedor x transacional com SMTP
  mockado + List-Unsubscribe/rodapé, motor com WhatsApp mockado: um por
  job + próximo agendado, conclusão, agendamento futuro, pausada/cancelada
  não envia, opt-out na hora do envio, teto atingido → dia seguinte, teto
  maior no dia seguinte, erro segue para o próximo, pausar/retomar/
  cancelar), `organization-rbac.test.ts` (+3: viewer sem ressemeiar, já
  tem papel não mexe, semeia se nunca semeada), `tenant.test.ts` (+1:
  aceite de convite cria membro **e** atribuição viewer).
- Suíte completa `packages/api`: **270 pass / 0 fail** (248 + 22, sem
  regressão). `packages/db/scripts/migrate.test.ts`: 11 pass / 0 fail.
- Typecheck: `apps/web` ok, `apps/server` ok, `packages/db` ok,
  `packages/env` ok; `packages/api` mantém exatamente os **25 erros
  pré-existentes** em testes não tocados (job-queue/device-resource-sync),
  nenhum nos arquivos desta frente.
- Build do web (`vite build`) ok, incluindo a rota de campanhas.
- Biome limpo nos arquivos novos/tocados desta frente.

## Limitações honestas

- **Sem teste contra Postgres/WhatsApp/SMTP reais** (sem banco neste
  ambiente; nenhum número/conta real conectado, nenhuma campanha real
  enviada). Público/segmento, claim atômico, listener PARAR e página de
  descadastro foram validados por tipos/testes unitários com mocks; a
  primeira validação real é na VPS com número de teste e lista pequena.
- **“Entregue”** só quando o provedor confirma na hora do envio; WhatsApp
  por QR e SMTP retornam “enviado” (recibos de entrega/leitura ainda não
  ligados ao relatório).
- Crash no meio do envio: destinatário volta de “enviando” para “pendente”
  após 15 min; se a mensagem tinha saído, pode duplicar para essa pessoa.
- Erro de envio não tem reenvio automático (decisão anti-duplicação).
- Filtro por produto depende de eventos `pedido_pago` do getfy já
  recebidos e casa por trecho do nome do produto (o resumo gravado não tem
  ID do produto).
- Teto diário usa o calendário local do servidor; intervalo é por campanha
  (o teto, esse sim, soma o canal inteiro).
- Rascunho não pode ser editado/ativado pela tela nesta entrega (criar
  outro); a API também não expõe edição de campanha.
