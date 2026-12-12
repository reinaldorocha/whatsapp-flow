# Integração Getfy + importação de contatos CSV

## Webhook do Getfy

O checkout Getfy envia webhooks de saída no formato
`{ "event": "pix_gerado", "event_label": "Pix gerado", "payload": { ... }, "timestamp": "..." }`,
com `Authorization: Bearer <token>` quando o webhook tem token cadastrado
(o Getfy não assina o corpo com HMAC).

### URL do endpoint

```
POST https://<dominio-do-servidor>/api/integracoes/getfy/<tenantId>/webhook
```

O `<tenantId>` é o id da organização (aparece pronto na tela
**Webhooks → Integração Getfy (checkout)**, com botão de copiar).

### Como cadastrar

1. No CRM, abra **Webhooks** e copie a URL da seção "Integração Getfy".
2. No painel do Getfy (Integrações → Webhooks), crie um webhook com essa
   URL e marque os eventos desejados — no mínimo **Pix gerado** e
   **Pedido pago**.
3. Token (obrigatório): defina `GETFY_WEBHOOK_TOKEN` no ambiente do
   servidor e cole o mesmo valor no campo de token do webhook no Getfy.
   Sem a variável, o endpoint recusa todos os eventos (401) — sem token, qualquer pessoa poderia forjar eventos de compra.
4. De volta ao CRM, na mesma seção, escolha qual fluxo cada evento
   dispara. O fluxo precisa estar **ativo** e ter um dispositivo.

### Comportamento

- O contato é criado/atualizado no dispositivo do fluxo (nome, telefone
  normalizado com DDI 55 e e-mail), com origem `getfy`.
- **Idempotência:** o mesmo pedido + evento recebido de novo não dispara
  o fluxo outra vez (tabela `getfy_received_event`, chave única por
  organização). Se o processamento falhar do nosso lado, respondemos 500
  e o reenvio do Getfy reprocessa.
- Evento sem fluxo mapeado (ou fluxo pausado/sem dispositivo) é
  registrado e respondido com **200** — nunca quebra o checkout.
- `carrinho_abandonado`: com o patch do Getfy (ver `PATCH-GETFY.md` na
  raiz), o telefone capturado na sessão do checkout vai no payload e a
  recuperação no WhatsApp funciona. Sessão sem telefone: o fluxo dispara
  **só por e-mail** (blocos de WhatsApp para o cliente são ignorados;
  e-mail e tags funcionam). Sem telefone e sem e-mail, o evento é
  registrado como `sem_telefone`.
- **Vários fluxos por evento:** além do fluxo geral de cada evento, dá
  para adicionar regras com filtro por produto/oferta (nome "contém" ou
  ID exato) e prioridade, na mesma seção da tela de Webhooks. Todas as
  regras que casarem disparam, da maior prioridade para a menor.
- Variáveis disponíveis nos blocos do fluxo: `{{orderId}}` /
  `{{pedido_id}}`, `{{nome}}`, `{{email}}`, `{{telefone}}`,
  `{{produto}}`, `{{oferta}}`, `{{valor}}`, `{{valor_formatado}}`,
  `{{evento}}`, `{{metodo_pagamento}}`, `{{status_pedido}}`,
  `{{checkout_url}}`, `{{pix_copia_e_cola}}`, `{{boleto_codigo}}`,
  `{{boleto_url}}`, `{{produto_id}}`, `{{oferta_id}}` e
  `{{link_acesso}}` (link da área de membros no evento `envio_acesso` —
  só o link, **sem senha**: o Getfy não manda senha no webhook e o CRM
  não expõe senha em variável). Com `{{pedido_id}}` + bloco **Condição por tag** dá
  para tratar o caso dos dois Pix do mesmo cliente (ex.: tag
  `pix-pago-<pedido>` aplicada no fluxo de pedido pago).

Eventos mapeáveis: `pix_gerado`, `pedido_pago`, `pedido_pendente`,
`boleto_gerado`, `carrinho_abandonado`, `pagamento_recusado`, `reembolso`,
`pedido_cancelado`, `envio_acesso`, `assinatura_criada`,
`assinatura_renovada`, `assinatura_cancelada`, `assinatura_em_atraso`.

## Importação de contatos por CSV

Na tela **Contatos → Importar CSV**: escolha o dispositivo, envie o
arquivo ou cole o conteúdo, veja a prévia e importe. O relatório mostra
importados, atualizados, duplicados no arquivo e ignorados com o motivo.

Formato (cabeçalho obrigatório, ordem livre; separador `;` ou `,`):

```csv
nome;telefone;email;tags
Maria Silva;(86) 99999-0000;maria@email.com;cliente-vip, pix-pendente
João;5511988887777;joao@email.com;lead
```

- Telefone formatado ou não, com ou sem DDI 55 (sem DDD a linha é
  ignorada). A deduplicação é pelo telefone normalizado: quem já existe
  no dispositivo é atualizado (nome/e-mail preenchidos, tags somadas),
  nunca duplicado. Repetido dentro do arquivo, as linhas são mescladas.
- Tags separadas por vírgula, ponto-e-vírgula ou `|`; são criadas se não
  existirem. Se o arquivo usa vírgula como separador de colunas, coloque
  as tags entre aspas.
- Colunas aceitas: `nome`, `telefone` (ou `celular`/`whatsapp`), `email`,
  `tags` (ou `etiquetas`).


## Blocos e ferramentas (frente ZapRei)

- **Botões copiar/link** (`send-cta-buttons`): botão "copiar código"
  (ex.: Pix) e botão de link (ex.: `{{link_acesso}}`). Na API oficial da
  Meta o botão de link é nativo (cta_url) e o código de copiar vai em
  mensagem separada (não existe botão copiar em mensagem comum); no
  número por QR (Baileys) tudo vira texto, com o código em mensagem
  separada para copiar com toque longo.
- **Figurinha, cartão de contato e link com prévia**: blocos próprios na
  paleta (Mídia/Mensagens).
- **Destinatário grupo/número fixo**: nos blocos de texto, botões,
  figurinha, contato e link dá para enviar para um grupo do WhatsApp
  (seleção dos grupos sincronizados do dispositivo; só QR/Baileys — a
  API oficial não envia para grupos) ou para um número fixo (aviso
  interno), em vez do cliente.
- **Modelos prontos**: na lista de fluxos, "Modelos prontos" cria fluxos
  de recuperação de Pix, carrinho abandonado, entrega de acesso,
  pós-venda e aviso de venda já montados.
- **Simulador**: no editor, "Simular" percorre o fluxo com dados
  fictícios sem enviar nada. Nos registros de execução, "Reexecutar"
  roda a execução de novo com o mesmo contato e variáveis (envia de
  verdade).
