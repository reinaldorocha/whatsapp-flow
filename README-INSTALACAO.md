# CRM único — guia de instalação na VPS

Guia passo a passo para colocar o CRM no ar na sua VPS: WhatsApp (QR e/ou
oficial), Instagram, e-mail, webhook do Getfy com recuperação de Pix e
importação de contatos por CSV. Tudo roda em Docker, com um PostgreSQL 17
**novo e separado** (container e volume próprios) — ele **não** usa nem mexe
no Postgres que já existe na sua VPS.

> ⚠️ **Risco do WhatsApp não oficial (QR/Baileys):** conectar por QR usa a
> biblioteca Baileys, que não é oficial da Meta. O número pode ser
> **restringido ou banido**, principalmente com disparo em massa para quem
> nunca falou com você. Comece com um **número de teste**, aqueça o número
> com conversas normais, evite spam e, para operação séria, migre para o
> **WhatsApp oficial (Meta Cloud API)** — o CRM suporta os dois.

## O que você precisa

- VPS com **2 vCPU e 2–4 GB de RAM** (4 GB é mais confortável para o build),
  Ubuntu/Debian recente, acesso SSH com `sudo`.
- **Docker + Docker Compose v2** instalados:
  ```bash
  curl -fsSL https://get.docker.com | sh
  docker --version && docker compose version
  ```
- Um **domínio ou subdomínio** (ex.: `crm.seudominio.com.br`) com registro
  DNS **A** apontando para o IP da VPS. HTTPS é obrigatório para webhooks
  (Getfy/Meta) e para o login funcionar direito.
- Portas **80 e 443** livres na VPS para o proxy reverso (Caddy/Nginx).
  As portas do CRM (3000/3001/5433) ficam só no `127.0.0.1`, atrás do proxy.

## 1. Baixar o código

```bash
git clone https://github.com/reinaldorocha/whatsapp-flow.git crm-unico
cd crm-unico
git checkout crm-unico   # OBRIGATÓRIO: o CRM único vive nesta branch;
                         # a branch principal é o projeto original, sem
                         # Instagram/Getfy/grupos/campanhas deste guia.
```

## 2. Configurar o `.env`

```bash
cp .env.example .env
nano .env
```

O `.env.example` está todo comentado em português. O mínimo para subir:

1. **Domínio** — troque `crm.seudominio.com.br` pelo seu subdomínio em
   `AUTH_URL`, `CORS_ORIGIN`, `PUBLIC_BASE_URL` e `VITE_SERVER_URL`
   (os quatro iguais, com `https://`).
2. **Segredos** — gere um valor novo para cada um e cole no lugar dos
   `troque-...`:
   ```bash
   openssl rand -hex 24     # POSTGRES_PASSWORD, METRICS_TOKEN, GETFY_WEBHOOK_TOKEN
   openssl rand -base64 32  # AUTH_SECRET e SETTINGS_ENCRYPTION_KEY (um para cada)
   openssl rand -hex 16     # META_WEBHOOK_VERIFY_TOKEN, INSTAGRAM_WEBHOOK_VERIFY_TOKEN
   ```
   > A `SETTINGS_ENCRYPTION_KEY` cifra os segredos guardados no banco
   > (token do Instagram etc.). Guarde uma cópia segura: se trocar depois,
   > o que já foi gravado não decifra mais.
3. **`ADMIN_EMAILS`** — seu e-mail (é com ele que você cria a conta admin).
4. **SMTP** (para o bloco Enviar e-mail e convites) — preencha `SMTP_HOST`,
   `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` e `SMTP_FROM` do seu provedor.
   Porta 587 → `SMTP_SECURE=false`; porta 465 → `SMTP_SECURE=true`.
   Sem SMTP o CRM sobe, mas nenhum e-mail sai.
5. Opcional agora, dá para preencher depois: `GETFY_WEBHOOK_TOKEN`
   (passo 7), `INSTAGRAM_*` (passo 8) e `META_*` (WhatsApp oficial).

Nunca commite o `.env` (ele já está no `.gitignore`) nem compartilhe os
segredos.

## 3. Subir tudo com um comando

```bash
docker compose up -d --build
docker compose ps
```

Isso sobe 4 serviços:

| Serviço    | O que é                                             | Porta na VPS (só localhost) |
|------------|-----------------------------------------------------|-----------------------------|
| `postgres` | PostgreSQL 17 novo e separado, volume `postgres_data` | `127.0.0.1:5433`          |
| `migrate`  | Aplica as migrações do banco e **sai** (normal ele aparecer como `Exited (0)`) | — |
| `server`   | API: WhatsApp, fluxos, webhooks Getfy/Instagram     | `127.0.0.1:3000`            |
| `web`      | Painel do CRM                                       | `127.0.0.1:3001`            |

A migração roda sozinha antes do servidor subir — não precisa rodar nada à
mão. Para rodar manualmente um dia (ex.: depois de atualizar):
`docker compose run --rm migrate`.

Teste rápido na própria VPS:

```bash
curl -I http://127.0.0.1:3001   # painel
curl -I http://127.0.0.1:3000   # API
docker compose logs -f server   # acompanhar logs (Ctrl+C sai)
```

## 4. HTTPS com proxy reverso

Painel e API ficam no **mesmo domínio**: o proxy manda `/api/*`, `/trpc/*`
e as páginas públicas `/privacidade/*` e `/exclusao-de-dados/*` (exigidas
pela Meta para o app do Instagram, servidas pelo servidor) para o servidor
(3000) e o resto para o painel (3001). O descadastro de campanhas de
e-mail (`/api/campanhas/descadastrar`) já cai no `/api/*`.

### Opção A — Caddy (recomendado: HTTPS automático)

Instale o Caddy e coloque no `/etc/caddy/Caddyfile`:

```caddyfile
crm.seudominio.com.br {
	@api path /api/* /trpc/* /privacidade/* /exclusao-de-dados/*
	handle @api {
		reverse_proxy 127.0.0.1:3000
	}
	handle {
		reverse_proxy 127.0.0.1:3001
	}
}
```

```bash
sudo systemctl reload caddy
```

### Opção B — Nginx + Certbot

```nginx
server {
    listen 80;
    server_name crm.seudominio.com.br;

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Eventos em tempo real (SSE) do painel:
        proxy_buffering off;
        proxy_read_timeout 3600s;
    }
    location ~ ^/(privacidade|exclusao-de-dados)/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location /trpc/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Depois: `sudo certbot --nginx -d crm.seudominio.com.br` (instala o HTTPS e
redireciona o HTTP). Com Traefik, a ideia é a mesma: um router para
`PathPrefix(/api) || PathPrefix(/trpc) || PathPrefix(/privacidade) || PathPrefix(/exclusao-de-dados)` → porta 3000 e outro para o resto →
porta 3001, com o certificado Let's Encrypt do Traefik.

Abra `https://crm.seudominio.com.br` — a tela de login deve aparecer.

## 5. Criar a conta admin e a organização

1. Na tela inicial, crie a conta (botão **Cadastrar**, na tela de login) com o e-mail que você colocou
   em `ADMIN_EMAILS`.
2. Crie a **organização** (ex.: o nome da sua operação). É dentro dela que
   ficam dispositivos, fluxos, contatos e a integração com o Getfy.
3. (Opcional) Convide outras pessoas em **Usuários** — o convite vai por
   e-mail se o SMTP estiver configurado.

A tela inicial da organização (**Visão geral**) mostra indicadores reais
(contatos, fluxos ativos, mensagens por canal, Pix gerados/pagos/pendentes,
campanhas ativas e status dos canais). O tema **claro/escuro** troca no
rodapé do menu lateral e fica salvo no navegador. Em **Caixa de entrada**
você lê e responde as conversas do WhatsApp manualmente — responder pelo
painel pausa a automação daquele contato por 24h, e cada mensagem mostra a
origem (recebida, automação ou manual).

## 6. Conectar o WhatsApp e testar o e-mail

### WhatsApp por QR (comece com número de teste!)

1. Menu **Dispositivos → Novo dispositivo** (WhatsApp via QR/Baileys).
2. No celular do número de teste: WhatsApp → **Aparelhos conectados →
   Conectar um aparelho** e leia o QR code da tela.
3. Aguarde o status ficar conectado e mande uma mensagem de teste para
   outro número seu. Confira se ela aparece na **Caixa de entrada**.

> Reforçando o aviso do topo: número de teste primeiro, nada de disparo em
> massa para desconhecidos, e planeje migrar para o número **oficial da
> Meta** (preencha as variáveis `META_*` do `.env` e conecte o dispositivo
> oficial pela tela de Dispositivos) quando for operar pra valer.

### E-mail (SMTP)

1. Se ainda não preencheu o SMTP no `.env`, preencha e recrie o servidor:
   `docker compose up -d server` (ou configure direto em
   **Configurações → E-mail / SMTP**, que sobrescreve o `.env`).
2. Em **Configurações → E-mail / SMTP**, informe um e-mail seu em
   *Destinatário de teste* e envie o teste. Chegou? O bloco **Enviar e-mail** dos
   fluxos já funciona.

## 7. Getfy: webhook + fluxos de recuperação de Pix

Detalhes da integração: [docs/INTEGRACAO-GETFY-E-CSV.md](docs/INTEGRACAO-GETFY-E-CSV.md).

### 7.1 Cadastrar o webhook

1. No CRM, menu **Webhooks → seção “Integração Getfy (checkout)”**: copie a
   URL pronta, no formato
   `https://crm.seudominio.com.br/api/integracoes/getfy/<tenantId>/webhook`
   (o `<tenantId>` é o id da sua organização — já vem preenchido).
2. No painel do Getfy (**Integrações → Webhooks**), crie um webhook com essa
   URL e marque pelo menos **Pix gerado** e **Pedido pago**.
3. No campo de token do webhook do Getfy, cole o mesmo valor de
   `GETFY_WEBHOOK_TOKEN` do seu `.env` (o Getfy envia como
   `Authorization: Bearer <token>`; sem `GETFY_WEBHOOK_TOKEN` definido o
   endpoint recusa todos os eventos com 401 — é de propósito, para
   ninguém forjar evento de compra).

### 7.2 Fluxo 1 — “Recuperação Pix” (evento Pix gerado)

Menu **Fluxos → Novo fluxo**, dispositivo = seu WhatsApp conectado, gatilho
do tipo **Webhook** (quem dispara é o mapeamento do Getfy, não a URL do
gatilho). Monte nesta ordem e **publique/ative** o fluxo:

1. **Adicionar tag** → `pagamento-pendente`
2. **Adicionar tag** → `pagamento-pendente-{{pedido_id}}`
   (a tag com o número do pedido evita misturar dois Pix do mesmo cliente)
3. **Aguardar (delay)** → `1800` segundos (30 minutos)
4. **Condição por tag** → `pagamento-pendente-{{pedido_id}}`
   - Saída **Sim** (ainda não pagou) → blocos 5 e 6
   - Saída **Não** (já pagou) → nada (fim do fluxo)
5. **Texto** (WhatsApp) com o lembrete, por exemplo:
   > Oi {{nome}}! Vi que seu Pix de {{valor_formatado}} do {{produto}}
   > ainda está pendente. Para garantir o seu acesso, é só pagar por aqui:
   > {{pix_copia_e_cola}}
   >
   > Se já pagou, pode ignorar esta mensagem. Qualquer dúvida, me chama!
6. **Enviar e-mail** → Para: (vazio, usa o e-mail do contato) ·
   Assunto: `Seu Pix do {{produto}} está pendente` · Corpo:
   > Oi {{nome}}, seu pedido {{pedido_id}} de {{valor_formatado}} está
   > aguardando o pagamento do Pix. Código Pix copia e cola:
   > {{pix_copia_e_cola}} — ou finalize pelo link: {{checkout_url}}

Variáveis disponíveis: `{{nome}}`, `{{email}}`, `{{telefone}}`,
`{{pedido_id}}`, `{{produto}}`, `{{valor_formatado}}`,
`{{pix_copia_e_cola}}`, `{{checkout_url}}` e outras (lista completa no doc
da integração).

### 7.3 Fluxo 2 — “Pedido pago” (evento Pedido pago)

Novo fluxo, mesmo dispositivo, gatilho **Webhook**, publique/ative:

1. **Remover tag** → `pagamento-pendente`
2. **Remover tag** → `pagamento-pendente-{{pedido_id}}`
3. **Adicionar tag** → `compra-aprovada`
4. (Opcional) **Texto** de boas-vindas/confirmação:
   > Pagamento confirmado, {{nome}}! 🎉 Seu acesso ao {{produto}} já está
   > liberado. Qualquer dúvida, é só chamar por aqui.

É a remoção da tag no passo 2 que faz a condição do Fluxo 1 responder “Não”
e **nenhum lembrete sair** para quem pagou dentro dos 30 minutos.

### 7.4 Ligar os eventos aos fluxos

De volta em **Webhooks → Integração Getfy**, escolha:

- **Pix gerado** → fluxo “Recuperação Pix”
- **Pedido pago** → fluxo “Pedido pago”

Além do mapeamento simples (um fluxo por evento), a mesma tela tem
**Regras por produto/oferta**: vários fluxos por evento, com filtro por
produto/oferta (ID ou trecho do nome) e prioridade — todas as regras que
casam disparam. O carrinho abandonado dispara no WhatsApp quando o Getfy
manda o telefone da sessão (patch na branch `crm-unico-carrinho-telefone`
do Getfy); sem telefone, o fluxo roda só por e-mail (blocos de WhatsApp
para o cliente são ignorados). Variáveis novas nos fluxos:
`{{link_acesso}}` (evento de envio de acesso, sem senha), `{{produto_id}}`
e `{{oferta_id}}`. Detalhes em
[docs/INTEGRACAO-GETFY-E-CSV.md](docs/INTEGRACAO-GETFY-E-CSV.md).

Teste de verdade: faça uma compra de teste no seu checkout gerando um Pix
(sem pagar) e confira em **Webhooks** os últimos eventos recebidos, o
contato criado em **Contatos** com as tags, e o lembrete chegando depois da
espera (para testar rápido, baixe o delay para 60 segundos num fluxo de
teste). Depois pague um Pix de teste e confirme que **não** chega lembrete.
Webhook repetido do mesmo pedido não dispara duas vezes (idempotência).

## 8. Instagram

Resumo: crie o app na Meta com **login do Instagram**, cadastre a URI de
redirecionamento `https://crm.seudominio.com.br/api/instagram/oauth/callback`
e o webhook `https://crm.seudominio.com.br/api/instagram/webhook`, preencha
`INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` e
`INSTAGRAM_WEBHOOK_VERIFY_TOKEN` no `.env`, recrie o servidor
(`docker compose up -d server`) e conecte a conta no menu **Instagram**.
Passo a passo completo, permissões, janela de 24h e revisão do app:
[docs/INSTAGRAM.md](docs/INSTAGRAM.md).

Na tela do Instagram também ficam: fluxo padrão e palavras de
parar/voltar configuráveis, caixa de entrada do Direct (menu **Direct do
Instagram**, com pausa humana da automação por contato), modelos prontos,
menu persistente/ice breakers, diagnóstico da conexão em um clique,
publicação de conteúdo (feed/reel/story/carrossel por URL pública, com
agendamento), exportar/importar fluxo em JSON e as URLs públicas de
privacidade/exclusão de dados para o App Review
(`https://crm.seudominio.com.br/privacidade/<organização>` e
`.../exclusao-de-dados/<organização>` — lembre do proxy na seção 4).

## 9. Importar contatos por CSV

Menu **Contatos → Importar CSV**: escolha o dispositivo, envie o arquivo ou
cole o conteúdo, veja a prévia e importe. Formato (cabeçalho obrigatório):

```csv
nome;telefone;email;tags
Maria Silva;(86) 99999-0000;maria@email.com;cliente-vip, pix-pendente
João;5511988887777;joao@email.com;lead
```

Quem já existe (mesmo telefone) é atualizado, nunca duplicado. Detalhes no
[doc da integração](docs/INTEGRACAO-GETFY-E-CSV.md).

> Importar contato não é permissão para spam: dispare só para quem tem
> relação com você, senão o número cai (ver aviso de banimento no topo).

## 9.1 Campanhas (WhatsApp e e-mail)

Menu **Campanhas**: disparo para lista, tag ou segmento (incluindo
produto comprado via Getfy), com agendamento, progresso e relatório por
destinatário. As proteções são obrigatórias e não dá para desligar o
essencial: intervalo aleatório entre mensagens, teto diário que cresce
aos poucos, opt-out nos dois canais (quem responde **PARAR** no WhatsApp
sai das próximas; e-mail leva link de descadastro) e, por padrão, só
contatos com relação prévia. Campanha de e-mail pede um provedor/subdomínio
separado (configurado na própria tela de Campanhas) para não queimar a
reputação do e-mail transacional. Guia completo e avisos de risco de
banimento: [docs/CAMPANHAS.md](docs/CAMPANHAS.md). Comece com número de
teste e lista pequena.

## 9.2 Grupos, comunidades e canais do WhatsApp

Só funciona com número por QR (Baileys); a API oficial da Meta não tem
grupos nem comunidades — dispositivo oficial mostra o aviso na tela e as
ações são recusadas. A tela **Grupos** tem abas **Grupos** (lista, conversa
do grupo, gerenciar nome/foto/configurações/convite/participantes, disparo
manual para vários grupos ou tags com intervalo aleatório e relatório),
**Comunidades** (subgrupos e grupo de avisos), **Agendamentos** (mensagem
avulsa ou recorrente diária/semanal/mensal, fuso `America/Fortaleza` por
padrão) e **Campanhas** (campanha com público "grupos", teto de grupos/dia
separado). A tela **Canais** lista e sincroniza os canais que o número
segue/administra (não publica em canal). Guia completo, limites e avisos
de banimento: [docs/GRUPOS.md](docs/GRUPOS.md).

Nos fluxos, além disso: No editor de fluxos, o bloco de gatilho ganhou **Mensagem em
grupo do WhatsApp** (palavra-chave contém/exata/qualquer mensagem, grupo
específico ou qualquer grupo, quem pode disparar: qualquer participante,
só admins ou números específicos), **Novo participante em grupo** e
**Saída de participante de grupo**. Variáveis: `{{grupo_nome}}`,
`{{participante_nome}}`, `{{participante_telefone}}` e `{{mensagem}}`.
Nos blocos de envio, o destinatário **grupo do gatilho** responde no
grupo que disparou o fluxo. Mensagem do próprio número não redispara.

Na tela **Grupos**, cada grupo tem **Boas-vindas e moderação**:
mensagem de boas-vindas no grupo e/ou privada ao novo participante e
moderação básica (apagar mensagem com link e/ou palavras proibidas,
avisar no grupo e, se você ligar, remover quem repetir). Apagar e
remover só funcionam se o número conectado for **admin do grupo**; sem
admin, a ação fica registrada no histórico do grupo e o aviso é
enviado, mas a mensagem não é apagada. Admins do grupo não são
moderados.

## 10. Backup, atualização e operação

**Backup do banco** (rode com frequência e guarde fora da VPS):

```bash
docker compose exec postgres pg_dump -U crm crm_unico | gzip > backup-crm-$(date +%F).sql.gz
```

Se você mudou `POSTGRES_USER`/`POSTGRES_DB` no `.env`, use esses valores
no lugar de `crm`/`crm_unico` (nos dois comandos). Guarde junto do backup
uma cópia do **`.env`** (sem a `SETTINGS_ENCRYPTION_KEY` dele, os segredos
cifrados no banco — token do Instagram etc. — não decifram) e dos arquivos
de mídia do volume `uploads_data`:

```bash
docker run --rm -v crm-unico_uploads_data:/dados -v "$PWD":/backup alpine \
  tar czf /backup/uploads-crm-$(date +%F).tar.gz -C /dados .
```

**Restaurar** (banco + uploads + `.env` da mesma data; faça com o CRM
parado e só num banco vazio/recém-criado — restaurar por cima de um banco
com dados mistura os dois):

```bash
docker compose stop server web
gunzip -c backup-crm-AAAA-MM-DD.sql.gz | docker compose exec -T postgres psql -U crm crm_unico
docker compose up -d
```

Os arquivos de mídia ficam no volume `uploads_data`; o banco, no volume
`postgres_data`. **Nunca** rode `docker compose down -v` em produção: o
`-v` apaga os volumes (banco e uploads).

**Atualizar o CRM** (backup do banco e do `.env` **antes**, sempre):

```bash
git rev-parse --short HEAD     # anote: é o ponto de retorno (rollback)
git pull
docker compose up -d --build   # rebuild + migração automática na subida
docker compose ps && docker compose logs -f server
```

**Rollback** (voltar para a versão anterior se a atualização quebrar):
as migrações de banco **não são reversíveis** automaticamente. Se a versão
nova só mudou código, basta voltar o código; se ela aplicou migração nova
e a versão antiga não entende o banco novo, restaure também o backup feito
antes da atualização (procedimento acima, com o CRM parado):

```bash
git checkout <commit-anotado-antes>
docker compose up -d --build
docker compose ps && docker compose logs -f server
# depois de confirmar que voltou, retome a branch:
# git checkout crm-unico
```

**Comandos do dia a dia:**

```bash
docker compose ps                 # status dos serviços
docker compose logs -f server     # logs da API/WhatsApp/webhooks
docker compose restart server     # reiniciar só a API
docker compose down               # parar tudo (sem apagar dados)
```

## 11. Problemas comuns

- **O painel abre mas o login falha / volta para a tela de login** —
  confira se `AUTH_URL`, `CORS_ORIGIN`, `PUBLIC_BASE_URL` e
  `VITE_SERVER_URL` estão todos com o domínio HTTPS certo e
  `AUTH_USE_SECURE_COOKIES=true`. Mudou `VITE_SERVER_URL`? Precisa de
  `docker compose up -d --build` (ele é embutido no build do painel).
- **Webhook do Getfy não chega** — veja **Webhooks → últimos eventos** no
  CRM e `docker compose logs -f server`. Causas comuns: URL com domínio ou
  `<tenantId>` errado, token diferente do `GETFY_WEBHOOK_TOKEN`, fluxo não
  mapeado/pausado/sem dispositivo (o evento é registrado e respondido com
  200 mesmo assim, para não quebrar o checkout), ou o proxy não mandando
  `/api/*` para a porta 3000.
- **QR code cai / WhatsApp desconecta** — celular sem internet ou aparelho
  desconectado no app (Aparelhos conectados). Reconecte em **Dispositivos**
  lendo um QR novo. Se o número foi restringido/banido, não insista no
  mesmo número: use outro e reveja o volume/tipo de disparo — ou migre para
  o oficial da Meta.
- **E-mail não sai** — teste em **Configurações → E-mail / SMTP** e leia o
  erro. Geralmente é host/porta/`SMTP_SECURE` trocados (587 = `false`,
  465 = `true`), senha de app exigida pelo provedor, ou `SMTP_FROM` de um
  domínio que o provedor não autoriza. Lembre que o SMTP salvo na tela
  sobrescreve o do `.env`.
- **Token do Instagram expira / conta desconecta** — o token de longa
  duração dura ~60 dias e o CRM renova sozinho quando está para vencer;
  se mesmo assim cair, use o botão **Renovar token** na tela do Instagram
  ou reconecte a conta. Confira também se `INSTAGRAM_APP_SECRET` e o
  verify token batem com o app na Meta.
- **Porta ocupada na subida** (`address already in use`) — outro serviço da
  VPS usa 3000/3001/5433. Troque `SERVER_PORT`/`WEB_PORT`/`POSTGRES_PORT`
  no `.env` (e ajuste o proxy para as novas portas de painel/API).
- **Mudei `POSTGRES_PASSWORD`/`POSTGRES_USER` no `.env` e o servidor não
  conecta mais no banco** — o Postgres só usa essas variáveis na **primeira**
  criação do volume `postgres_data`; depois, a senha/usuário reais são os do
  banco já criado. Volte o `.env` aos valores originais (ou troque a senha
  dentro do banco com `ALTER USER` e só então ajuste o `.env`).
- **Servidor não sobe reclamando de variável** — falta segredo no `.env`
  (`POSTGRES_PASSWORD`, `AUTH_SECRET` com 32+ caracteres,
  `SETTINGS_ENCRYPTION_KEY` em base64 de 32 bytes). O erro no
  `docker compose logs server` diz qual é.

## 12. Checklist final de instalação e teste real

Use esta lista na primeira subida (e, resumida, a cada atualização).
Nada aqui usa número/conta de produção: tudo com **número e conta de
teste** primeiro.

**Antes de subir**

- [ ] VPS com Docker + Compose v2 (`docker compose version`), portas
      80/443 livres e DNS A do subdomínio apontando para a VPS.
- [ ] Código na branch certa: `git branch --show-current` → `crm-unico`.
- [ ] `.env` preenchido: domínio HTTPS igual nos 4 campos
      (`AUTH_URL`/`CORS_ORIGIN`/`PUBLIC_BASE_URL`/`VITE_SERVER_URL`),
      segredos novos gerados (nenhum `troque-...` sobrando:
      `grep troque .env` não pode achar nada), `ADMIN_EMAILS` com seu
      e-mail e cópia segura da `SETTINGS_ENCRYPTION_KEY` fora da VPS.

**Subida**

- [ ] `docker compose up -d --build` e `docker compose ps`: `postgres`,
      `server` e `web` como `healthy`/`running`; `migrate` como
      `Exited (0)` (é o esperado).
- [ ] Na VPS: `curl -I http://127.0.0.1:3001` e `curl http://127.0.0.1:3000`
      respondem; de fora, `https://crm.seudominio.com.br` abre o login
      com cadeado válido.
- [ ] Criou a conta admin (e-mail de `ADMIN_EMAILS`) e a organização;
      o menu lateral mostra Dispositivos, Fluxos, Grupos, Campanhas etc.

**Teste real, nesta ordem**

- [ ] **E-mail**: teste em Configurações → E-mail / SMTP chegou na caixa
      de entrada (confira spam). Sem isso, recuperação de Pix por e-mail
      e convites não funcionam.
- [ ] **WhatsApp de teste**: conectou por QR, status conectado, mensagem
      de teste enviada e recebida aparece na Caixa de entrada; responder
      pelo painel chega no celular e pausa a automação por 24h.
- [ ] **Fluxo simples**: fluxo de palavra-chave publicado responde no
      número de teste; registro aparece em Registros/execuções.
- [ ] **Getfy** (se for usar): webhook cadastrado com token, compra de
      teste gera Pix sem pagar → evento aparece em Webhooks, contato e
      tags criados; com delay curto de teste (60s), o lembrete chega no
      WhatsApp e no e-mail. Pagando um Pix de teste, **não** chega
      lembrete. Reenviar o mesmo webhook não duplica o lembrete.
- [ ] **Instagram** (se for usar): conta de teste conectada, diagnóstico
      sem erro, comentário com a palavra-chave recebe a DM; webhook e
      redirect cadastrados na Meta com o domínio HTTPS final.
- [ ] **Grupos/campanhas** (se for usar): só com o número de teste, num
      grupo seu — sincronizou, conversa aparece, disparo/agendamento de
      teste para **um** grupo chega e o relatório mostra o resultado.
      Campanha de teste para 1–2 contatos seus, conferindo o opt-out
      (responder PARAR tira das próximas).

**Sinais de erro (pare e investigue antes de usar pra valer)**

- [ ] `docker compose logs server` sem erro repetindo (variável faltando,
      falha de conexão com o banco, QR caindo toda hora).
- [ ] Login não volta para a tela de login depois de entrar (se voltar:
      domínio/`AUTH_USE_SECURE_COOKIES`/proxy — seção 11).
- [ ] Webhook de teste não aparece em Webhooks → últimos eventos (URL,
      `<tenantId>`, token ou proxy `/api/*` — seção 11).

**Backup e retorno**

- [ ] Backup do banco + uploads + `.env` feito e guardado **fora** da VPS
      (seção 10), e você sabe onde ele está.
- [ ] Commit atual anotado (`git rev-parse --short HEAD`) para rollback
      (seção 10) antes de qualquer atualização.

**Patch do carrinho abandonado no Getfy (se for aplicar)**

- [ ] Rodar `php artisan test --filter=WebhookPayloadBuilderTest` no Getfy
      antes do merge (sem PHP no ambiente de desenvolvimento do CRM, o
      patch foi conferido por leitura — ver `PATCH-GETFY.md`).
- [ ] Privacidade: com o patch, o telefone da sessão vai no webhook de
      carrinho abandonado para **todos** os assinantes daquele webhook no
      Getfy — confira quem assina esse evento antes de ligar.
