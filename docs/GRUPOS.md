# Grupos e comunidades do WhatsApp

Guia completo da aba **Grupos** do CRM único. Tudo nesta página funciona
**só no WhatsApp por QR Code (Baileys)**. A API oficial da Meta (Meta Cloud)
**não tem grupos nem comunidades** — dispositivo Meta oficial mostra o aviso
na tela e as ações são recusadas com mensagem clara.

> **Aviso de banimento:** enviar para vários grupos pelo canal não oficial
> pode banir o número, principalmente com mensagens iguais em sequência,
> denúncias de spam ou remoção por administradores. Use intervalo aleatório
> entre grupos, teto diário baixo, só grupos em que você é administrador ou
> membro legítimo e onde esse tipo de mensagem é bem-vindo. Se o volume for
> alto, use um número separado para isso.

A tela fica em **Grupos** no menu lateral e é organizada em abas (a aba vai
na URL, ex.: `?aba=comunidades`):

- **Grupos** — lista, busca, filtros por dispositivo e tag, conversa,
  disparo manual, gestão e boas-vindas/moderação por grupo.
- **Comunidades** — comunidades, subgrupos e grupo de avisos.
- **Agendamentos** — mensagens programadas avulsas e recorrentes.
- **Campanhas** — atalho para campanha com público "grupos" já selecionado
  e lista das campanhas de grupo.

## 1. Gestão de grupos

Na aba **Grupos**:

- **Criar grupo**: nome, descrição opcional e participantes escolhidos dos
  contatos do dispositivo ou digitados por número (com DDI+DDD).
- **Gerenciar** (por grupo): editar nome, descrição e foto (endereço
  `https://` ou arquivo de imagem até 5 MB; dá para remover a foto),
  configurações (quem pode enviar: todos/só admins; quem pode editar os
  dados; membros podem adicionar participantes; aprovação de entrada pelo
  link), link de convite (ver, copiar e redefinir), pedidos de entrada pelo
  link (aprovar/rejeitar), enviar mensagem de texto e **sair do grupo**.
- **Sincronizar**: por grupo ("Atualizar pelo WhatsApp" no menu `...`),
  completa por dispositivo ("Sincronizar grupos e comunidades" — traz
  grupos, comunidades e subgrupos e marca como "saiu" o que sumiu do
  WhatsApp, sem apagar histórico nem tags) e automática ao conectar o
  dispositivo por QR.
- **Tags de grupo**: servem para filtrar a lista e como público de disparo,
  agendamento e campanha.

Limites da biblioteca (Baileys): não existe transferir a posse (dono) do
grupo nem apagar o grupo para todos — só sair. Várias ações exigem que o
número conectado seja administrador; quando o WhatsApp recusa, a mensagem
de erro é mostrada em português.

## 2. Participantes

Dentro de **Gerenciar**, a lista de participantes mostra o papel de cada um
(dono, admin principal, admin ou membro) e nome/telefone quando conhecidos
pelos contatos do dispositivo. Dá para **adicionar** (contatos ou número),
**remover**, **promover a admin** e **rebaixar**. O resultado é por pessoa:
se o WhatsApp recusar alguém (ex.: privacidade de quem pode adicionar),
a tela mostra o motivo e sugere usar o link de convite.

## 3. Conversa do grupo

Botão **Conversa** em cada grupo: histórico gravado das mensagens do grupo
com quem escreveu (nome e telefone quando o WhatsApp informa), origem
rotulada (**Recebida / Automação / Manual**) e compositor para responder
manualmente: texto, imagem, vídeo, áudio, documento, figurinha, link com
prévia e menções (todos ou participantes selecionados). A lista de grupos
mostra a última mensagem e quantas estão não lidas; abrir a conversa marca
como lida.

O histórico começa a ser gravado a partir da ativação deste recurso —
mensagens antigas do WhatsApp não são importadas, e mensagens enviadas
pelo próprio celular continuam não sendo gravadas.

## 4. Disparo manual para grupos

Botão **Disparar para grupos**: selecione grupos um a um e/ou por tag de
grupo, veja a prévia de quem recebe e quem fica fora (e por quê), monte a
mensagem (mesmos tipos da conversa, com menção a todos ou a selecionados),
configure o **intervalo aleatório entre grupos** (mínimo 2s, padrão
5–15s) e confirme na etapa de revisão — nada é enviado sem a confirmação.
O envio roda em segundo plano, um grupo por vez (teto de 200 grupos por
disparo), cada envio entra no histórico do grupo e o **relatório por
grupo** (enviado/erro) aparece no próprio diálogo e na seção "Disparos
manuais recentes". "Enviado" significa aceito pelo WhatsApp, sem
confirmação de leitura. Não há botão de cancelar disparo.

## 5. Programar mensagem (agendamentos)

Aba **Agendamentos**: mensagem **avulsa** (data/hora) ou **recorrente**
(diária, semanal com dias da semana, mensal com dia do mês — meses curtos
usam o último dia), com data de fim opcional. Alvo: grupos específicos,
tags de grupo, misto ou todos os grupos do dispositivo; o alvo é resolvido
na hora da execução (grupo/tag novo entra; grupo de onde o número saiu vira
"ignorado" no histórico). Tipos: texto, imagem por URL pública `https://`
com legenda e link com prévia. A variável `{{grupo}}` vira o nome de cada
grupo.

O **fuso é explícito por agendamento** (padrão `America/Fortaleza`,
selecionável entre fusos brasileiros e UTC): o horário configurado é o
horário local nesse fuso. A lista mostra regra, próxima execução no fuso
escolhido e última execução; dá para **pausar, retomar, cancelar e
editar**, e o histórico mostra sucesso/erro/ignorado por grupo. Entre
grupos da mesma execução há intervalo aleatório (padrão 10–30s, mínimo
5s). Se o servidor ficar fora do ar no horário, a execução roda uma vez ao
voltar e segue a grade — execuções perdidas não se acumulam nem duplicam.

## 6. Campanha por grupo

Na aba **Campanhas** da tela de Grupos (ou em **Campanhas** escolhendo o
público **Grupos do WhatsApp**): todos os grupos do dispositivo, por tag
de grupo e/ou seleção manual, com prévia do público e da mensagem. Vale o
motor de campanhas existente: intervalo aleatório entre grupos, **teto de
grupos por dia separado** do teto de contatos, agendamento,
pausar/retomar/cancelar e relatório por grupo (enviado/erro/ignorado).
Mensagem de texto, imagem ou link, com a variável `{{grupo}}`.

Em grupo **não há opt-out PARAR nem filtro de relação prévia** (isso é de
contato): o controle é só enviar para grupos legítimos, com teto e
intervalo conservadores. Veja também `docs/CAMPANHAS.md`.

## 7. Fluxos, boas-vindas e moderação

### Gatilhos de grupo nos fluxos

No bloco de gatilho do editor de fluxos:

- **Mensagem em grupo**: palavra-chave (contém / texto exato / qualquer
  mensagem), grupo específico ou qualquer grupo do dispositivo, e filtro
  de quem enviou (qualquer participante, só admins ou números específicos
  com DDI+DDD).
- **Participante entrou** / **Participante saiu**: por grupo específico ou
  qualquer grupo. O WhatsApp não distingue "saiu por vontade própria" de
  "foi removido" — os dois chegam como saída.

Variáveis disponíveis no fluxo: `{{grupo_nome}}`, `{{grupo_jid}}`,
`{{participante_nome}}`, `{{participante_telefone}}`,
`{{participante_jid}}`, `{{mensagem}}`, `{{evento_grupo}}` (e os aliases
`{{nome}}`/`{{telefone}}`). Nos blocos de envio, o destinatário **grupo do
gatilho** responde no grupo que disparou o fluxo; em entrada/saída,
"cliente da conversa" manda DM ao participante. Mensagem do próprio número
nunca redispara fluxo (anti-loop).

### Boas-vindas e moderação por grupo

Menu `...` do grupo → **Boas-vindas e moderação**:

- **Boas-vindas**: mensagem no grupo e/ou DM ao novo participante, com as
  variáveis acima. Se houver também um fluxo de "participante entrou"
  ativo, os dois disparam.
- **Moderação**: apagar mensagem com **link** e/ou **palavras proibidas**
  (casamento como palavra, sem acento/caixa), **avisar no grupo** com texto
  configurável e, opcionalmente, **remover reincidente** após um limiar de
  infrações (desligado por padrão). Admins do grupo não são moderados e
  mensagem apagada não dispara fluxo.
- Apagar/remover **só funciona se o número conectado for admin** do grupo.
  Sem admin, nada é fingido: a ação fica registrada como "sem admin", o
  aviso no grupo sai se configurado, e o registro de moderação (no mesmo
  diálogo) mostra cada ação, motivo e participante.

## 8. Comunidades

Aba **Comunidades**: lista das comunidades da conta com subgrupos e grupo
de avisos identificados. Dá para **criar comunidade**, **criar subgrupo**
(com participantes), **vincular** grupo existente do mesmo dispositivo,
**desvincular** subgrupo, **enviar mensagem no grupo de avisos**,
administrar participantes (adicionar/remover/promover/rebaixar), editar
nome/descrição/foto, configurações, convite (ver/copiar/redefinir), sair
da comunidade e sincronizar. A sincronização completa (manual ou ao
conectar) traz comunidades e subgrupos automaticamente.

Se o grupo de avisos não puder ser identificado com certeza, o envio de
avisos retorna erro explícito — nada é enviado para o lugar errado.
Transferir a posse da comunidade também não existe na biblioteca.

## Baileys (QR) × Meta oficial

| Recurso | WhatsApp por QR (Baileys) | API oficial da Meta |
| --- | --- | --- |
| Grupos e comunidades | Sim | Não existe |
| Conversa/disparo/agendamento/campanha por grupo | Sim | Não |
| Gatilhos e moderação de grupo | Sim | Não |
| Risco de banimento por volume | Alto (canal não oficial) | Baixo (regras da Meta) |

Use o número por QR para grupos sabendo do risco: comece devagar, com
intervalos e tetos baixos, e prefira um número separado do atendimento
principal se for enviar para muitos grupos.
