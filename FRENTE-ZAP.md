# Frente ZAPREI/GETFY (itens 11–16) — relatório

Cópia de trabalho: `~/workspace/crm-unico-zap`. Referência:
`plugins/zaprei` do getfy-analise. Sem relatórios de vendas, sem
número/conta real conectado. Interface nova em pt-BR.

## Item a item

### 11. Carrinho abandonado no WhatsApp
- **Getfy:** patch local mínimo em `~/workspace/getfy-analise`
  (`WebhookPayloadBuilder::forCartAbandoned`: `null` → `$session->phone`)
  + assert no teste existente. **Sem push na main** — diff exato, motivo
  e validação em `PATCH-GETFY.md` (raiz desta cópia) para o coordenador
  aplicar em branch nova. Sem PHP no ambiente: validação por leitura
  cuidadosa (fillable, normalização/omissão de vazio no hasher, mesmo
  padrão do evento de assinatura); rodar
  `php artisan test --filter=WebhookPayloadBuilderTest` antes do merge.
- **CRM:** adaptador lê `customer.phone` (fallback
  `checkout_session.phone`). Sem telefone mas com e-mail, o fluxo
  **dispara só por e-mail**: contato só-e-mail criado
  (identidade `email:<e-mail>`, tags funcionam), executor ignora blocos
  de WhatsApp para o cliente (`ignorado:sem_telefone`, fluxo segue),
  inclusive após delay (`_sem_whatsapp` nas variáveis da continuação).
  Blocos com destinatário grupo/número (aviso) continuam enviando.
  Sem telefone e sem e-mail: `sem_telefone`, como antes.

### 12. Link de acesso nos fluxos
- `{{link_acesso}}` (alias `{{access_link}}`) a partir de `access.link`
  do evento `envio_acesso`. O Getfy já sanitiza (`type/link/product_type`,
  sem senha) e o CRM **não expõe senha** em variável (teste garante que
  mesmo um `password` hipotético no payload não vaza). Também novas:
  `{{produto_id}}`, `{{oferta_id}}`. Variáveis do Getfy entraram no
  autocomplete do editor.

### 13. Vários fluxos por evento + filtro produto/oferta
- `getfy_event_flow` ganhou `product_id`, `offer_id`,
  `product_name_contains`, `offer_name_contains`, `priority`; caiu o
  único (tenant, evento) e entrou índice único de regra idêntica
  (expressão com COALESCE/lower, na migração).
- Processamento: todas as regras ativas que casam disparam, maior
  prioridade primeiro; resultado `fluxos_disparados` com `flowIds`.
  Regra sem filtro = mapeamento clássico de 1 fluxo (**compatível**:
  `listMappings`/`setMapping` e a tela continuam iguais para a regra
  geral). Novas procedures `getfy.listRules/addRule/removeRule` (só dono
  altera) e seção "Regras por produto/oferta" na tela de Webhooks.

### 14. Botão "copiar código Pix" e botão de link
- Novo bloco **Botões copiar/link** (`send-cta-buttons`, até 3 botões
  copiar/link, valores com `{{variavel}}`).
- **Capacidade real (evidência no código):**
  - **Meta oficial:** botão de link nativo (`interactive cta_url`, um
    botão); **botão copiar não existe em mensagem de sessão** (só
    COPY_CODE em template aprovado/pagamentos) → código vai em mensagem
    de texto separada. Links extras viram texto.
  - **Baileys (QR):** `AnyMessageContent` da lib não tem mensagem
    interativa de botões (só respostas); capabilities já marcavam
    `interactiveMessages: "text_fallback"` nos dois provedores → tudo
    vira texto, código em mensagem separada (toque longo p/ copiar).
  - O ZapRei tinha botão copiar porque usa Evolution GO (outro gateway).
  - O resultado do bloco registra o modo (`botoes:nativo_link:...` ou
    `botoes:texto:...`) e a tela do bloco explica a degradação.

### 15. Envio para grupo de WhatsApp
- Destinatário nos blocos texto/botões/figurinha/contato/link:
  **cliente** (padrão), **grupo** (seleção dos grupos sincronizados do
  dispositivo do fluxo, via `group.list`) ou **número fixo** (aviso).
  Validação de JID `@g.us`/número no salvamento e na execução.
  Limite honesto: grupo só no Baileys/QR — a API oficial da Meta não
  envia para grupos (avisado na tela). Envio p/ grupo/número não é
  registrado na caixa de entrada do cliente.

### 16. Menores do ZapRei
- **Figurinha** (`send-sticker`, URL .webp): Baileys nativo; Meta
  `type: sticker` (URL https pública).
- **Cartão de contato** (`send-contact-card`): vCard 3.0 no Baileys;
  `type: contacts` na Meta.
- **Link com prévia** (`send-link-preview`): Baileys texto+`linkPreview`
  (título/descrição configurados ou busca de metadados só em https
  público, com fallback p/ texto); Meta `preview_url: true`.
- **Modelos prontos** (lista de fluxos → "Modelos prontos"):
  recuperação de Pix (tag+delay+condição+botão copiar+e-mail), carrinho
  abandonado, entrega de acesso (**sem senha**, diferente do template
  do ZapRei), pós-venda 24h e aviso de venda p/ grupo. Criam rascunho
  montado; mapear o evento continua manual na integração Getfy.
- **Simulador** (editor → "Simular"): percorre o fluxo com variáveis/
  tags/resposta/telefone fictícios, sem enviar nem gravar; descreve
  cada bloco (inclusive degradação de botão e ignorado sem telefone).
  Procedure `fluxoFerramentas.simular`.
- **Reexecutar execução passada** (registros → detalhe → "Reexecutar",
  com confirmação): mesmo fluxo (versão atual), contato e variáveis
  iniciais gravadas no log (nova coluna `flow_execution_log.variables`;
  execuções antigas sem variáveis reexecutam só com contato).
  `triggerSource: "reexecucao"`, permissão `organization.flows.manage`.

## Migração

- **`0008_zaprei_getfy_varios_fluxos`** (gerada com drizzle-kit +
  índice único de regra acrescentado à mão no SQL): colunas de filtro/
  prioridade em `getfy_event_flow`, troca do índice único
  (tenant,evento) por índice comum + único de regra idêntica, coluna
  `variables` em `flow_execution_log`. Integração pode renumerar.
  `packages/db/scripts/migrate.ts` não precisou mudar (sem tabela nova).

## Arquivos novos

- `PATCH-GETFY.md`, `FRENTE-ZAP.md` (raiz)
- `packages/api/src/engine/whatsapp-node-actions.ts` (+ `.test.ts`) —
  destinatário, botões CTA, figurinha/contato/link, simulador (puro)
- `packages/api/src/routers/fluxo-ferramentas.ts` — simular/reexecutar
- `apps/web/src/components/node-config-zap.tsx` — config dos blocos novos
- `apps/web/src/components/modelos-fluxo-zap.tsx` — modelos prontos
- `apps/web/src/components/simulador-fluxo-zap.tsx` — simulador
- `packages/db/src/migrations/0008_zaprei_getfy_varios_fluxos.sql` +
  `meta/0008_snapshot.json`

## Arquivos compartilhados alterados (integração: atenção)

Backend:
- `packages/api/src/integrations/getfy.ts` (adaptador — desta frente)
- `packages/api/src/engine/flow-executor.ts` — novos cases, modo
  só-e-mail, variáveis no log, triggerSource `reexecucao`
- `packages/api/src/routers/getfy.ts` — regras (listRules/addRule/removeRule)
- `packages/api/src/routers/flow.ts` — validação dos blocos novos
- `packages/api/src/routers/index.ts` — registra `fluxoFerramentas`
- `apps/server/src/index.ts` — runFlow do Getfy sem telefone
- `packages/db/src/schema/getfy.ts`, `packages/db/src/schema/device.ts`
  (coluna `variables`), `packages/db/src/migrations/meta/_journal.json`
- `packages/whatsapp/src/message-sender.ts` (OutgoingMessage + Baileys),
  `providers/meta/client.ts` (payloads Meta + CTA),
  `providers/meta/transport.ts` e `device-sender.ts` (`ctaMode`),
  `providers/types.ts` (`SendResult.ctaMode`)
- Testes existentes ajustados: `integrations/getfy.test.ts`,
  `integrations/fluxo-recuperacao-simulado.test.ts` (fake
  `findMappings`/`upsertEmailContact`), `routers/flow.test.ts`,
  `whatsapp/message-sender.test.ts`, `whatsapp/providers/meta/client.test.ts`

Web:
- `apps/web/src/components/flow-nodes.tsx` — tipos, nós, paleta, factory
- `apps/web/src/components/node-config-panel.tsx` — hooks p/ blocos novos
  + variáveis do Getfy no autocomplete
- `apps/web/src/components/integracao-getfy.tsx` — regras por produto/oferta
- `apps/web/src/components/flow-logs-view.tsx` — botão Reexecutar
- `apps/web/src/routes/dashboard.$organizationSlug.flows.$flowId.tsx` —
  botão Simular
- `apps/web/src/routes/dashboard.$organizationSlug.flows.index.tsx` —
  botão Modelos prontos
- `docs/INTEGRACAO-GETFY-E-CSV.md` — comportamento atualizado

## Testes e validação (resultados reais)

- `packages/api`: **267 pass / 0 fail** (base 248; +19 novos: blocos/
  simulador 12, getfy itens 11–13 +5 líquidos, validação 2). WhatsApp/
  SMTP mockados; nenhum serviço real.
- `packages/whatsapp`: 37 pass / **11 fail pré-existentes** (base sem
  esta frente: 33 pass / 11 fail, confirmado via `git stash`; +4 testes
  novos de figurinha/contato/link/CTA nos dois provedores).
- Typecheck: `apps/web` limpo, `apps/server` limpo, `packages/whatsapp`
  limpo; `packages/api` com exatamente os **25 erros pré-existentes**
  em testes não tocados (job-queue/device-resource-sync), nenhum novo.
- Build do web (`vite build`) ok. Biome limpo nos arquivos alterados.
- Getfy (PHP): sem PHP no ambiente — leitura cuidadosa apenas (ver
  `PATCH-GETFY.md`); não rodou PHPUnit nem install scripts.
- Não testado contra Postgres/Meta/Baileys/Getfy reais (sem conta real,
  por regra da tarefa). Migração não executada contra banco.

## Limitações honestas

- Botão copiar Pix **não é nativo** em nenhum dos dois provedores do CRM
  (Meta só em template; Baileys sem interativo) — degrada para código em
  mensagem separada, documentado na tela e no resultado do bloco.
- Grupo só via QR/Baileys; Meta oficial não suporta.
- Simulador mostra um caminho (primeira saída em blocos com várias
  saídas sem ramificação, com aviso); condição/tag usam dados fictícios
  informados; blocos de Instagram aparecem sem descrição específica.
- Reexecutar usa a versão atual do fluxo e envia de verdade; variáveis
  incluem o código Pix da execução original (já constava dos resultados
  dos blocos) — tratar o log como dado sensível, como já era.
- Prévia de link no Baileys sem título configurado busca metadados da
  URL (só https público, sem IP privado/localhost); falha cai p/ texto.
