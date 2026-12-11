# Campanhas (WhatsApp + e-mail)

Módulo de campanhas em **Campanhas** no menu lateral. Dispara para **lista**
(contatos escolhidos), **tag** ou **segmento** (tags + origem do contato +
produto comprado via getfy), com agendamento, progresso, pausar/cancelar e
relatório por destinatário (pendente/enviando/enviado/entregue/erro/opt-out/
cancelado).

## Proteções obrigatórias (não dá para desligar)

- **Intervalo aleatório** entre mensagens, sorteado entre o mínimo e o máximo
  configurados. Padrão WhatsApp: 30–90s (mínimo duro de 10s); e-mail: 5–20s.
  Um job da fila envia uma mensagem e agenda a próxima — o ritmo vale mesmo
  com várias campanhas.
- **Teto diário crescente**: padrão WhatsApp 50 no 1º dia, +10/dia; e-mail
  200, +50/dia. O teto soma **todas** as campanhas do canal no dia (por
  organização). Ao bater o teto, a campanha continua no dia seguinte e a tela
  mostra “Teto diário atingido”.
- **Opt-out nos dois canais**:
  - WhatsApp: quem responde **PARAR** (mensagem inteira; também “sair”,
    “cancelar”, “não quero receber”…) sai de todas as campanhas de WhatsApp
    da organização. **VOLTAR** desfaz. A instrução “Responda PARAR” é
    acrescentada ao texto se já não estiver lá.
  - E-mail: link de descadastro no rodapé + cabeçalhos `List-Unsubscribe` e
    `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058). O link
    abre uma página pública de confirmação (`/api/campanhas/descadastrar`);
    só o POST confirma, para pré-visualização de link não descadastrar
    ninguém. E-mails transacionais (recuperação de Pix, convites) **não** são
    afetados pelo opt-out de campanhas.
  - O opt-out é conferido na montagem do público **e de novo na hora do
    envio**.
- **Só relação prévia por padrão**: já conversou (mensagem recebida), origem
  “message”/“getfy” ou evento do getfy com o mesmo telefone/e-mail.
  Importados por CSV, sincronizados da agenda e manuais ficam de fora.
  Desligar exige confirmação explícita do risco na tela (e a API recusa sem
  essa confirmação).
- **Avisos de risco de banimento** na tela, reforçados para dispositivo por
  QR (Baileys, não oficial). Para volume, prefira a API oficial da Meta e/ou
  um número separado só para campanhas.

## E-mail: subdomínio separado

Campanhas **não** usam o SMTP transacional de recuperação por padrão.
Configure em **Campanhas → Provedor de e-mail de campanhas** um provedor
transacional (SES, Resend, Mailgun etc.) com remetente em subdomínio
separado, ex.: `noticias@envios.seudominio.com`, com **SPF, DKIM e DMARC**
publicados para esse subdomínio no DNS. Assim, reclamação de spam de
campanha não queima a reputação dos e-mails de recuperação.

Usar o SMTP transacional só é possível marcando a opção na campanha **e**
confirmando o risco explicitamente.

## Público e produto comprado

- **Lista**: contatos escolhidos um a um.
- **Tag**: quem tem alguma das tags selecionadas.
- **Segmento**: combina tags, origem do contato e **produto comprado**
  (eventos `pedido_pago` do getfy, casando telefone/e-mail do contato; o
  filtro é um trecho do nome do produto, com sugestões dos produtos já
  vistos). Sem eventos do getfy, esse filtro não encontra ninguém.
- WhatsApp: o público é dos contatos do próprio dispositivo que envia.
- O público é materializado (fotografado) ao agendar/iniciar; contatos novos
  depois disso não entram. Quem já estava em opt-out entra no relatório como
  `opt_out`. Use **Ver prévia do público** antes de iniciar.
- Variáveis no texto/assunto: `{{nome}}`, `{{primeiro_nome}}`, `{{telefone}}`,
  `{{email}}`.

## Limites honestos

- **“Entregue”** só aparece quando o provedor confirma a entrega na hora do
  envio. No WhatsApp por QR e no SMTP o retorno é “enviado”; recibos de
  entrega/leitura do WhatsApp ainda não são ligados ao relatório.
- Se o servidor cair no meio de um envio, o destinatário fica “enviando” e
  volta para “pendente” após 15 minutos no próximo disparo — se a mensagem
  tinha saído, pode duplicar para essa pessoa.
- Erro de envio marca o destinatário como “erro” e a campanha segue; não há
  reenvio automático (para não duplicar nem insistir em número inválido).
- O teto diário usa o calendário local do servidor.

## Campanha para grupos do WhatsApp

No passo **Público**, escolha **Grupos do WhatsApp (só QR/Baileys)**:
todos os grupos do dispositivo, por **tag de grupo** e/ou **seleção
manual**. A API oficial da Meta não envia para grupos — dispositivo
Meta recebe aviso claro e a API recusa. Mensagem de texto, imagem
(URL pública https + legenda) ou link com prévia, com prévia no
celular e variável `{{grupo}}`. O ritmo é o mesmo motor: intervalo
aleatório entre grupos, **teto de grupos por dia** (separado do teto
de contatos), agendamento, progresso, pausar/retomar/cancelar e
relatório por grupo (enviado/erro/ignorado). Grupo em que o número
não é mais membro entra como ignorado. Em grupo não há opt-out por
PARAR nem filtro de relação prévia: o controle é enviar só para
grupos em que você é administrador ou membro legítimo — o risco de
banimento do número (QR/Baileys) é avisado na tela.

## Mensagens programadas para grupos (agendamento recorrente)

Na tela **Grupos**, seção **Mensagens programadas para grupos**:
agendamento avulso (data/hora) ou recorrente — diário, semanal (dias
da semana + horário) ou mensal (dia do mês; meses curtos usam o
último dia) — para um ou vários grupos e/ou tags de grupo, texto,
imagem (URL) ou link. O **fuso horário é explícito** por agendamento
(padrão **America/Fortaleza**); a tela mostra a descrição da regra e
as próximas execuções nesse fuso. Lista com próxima execução,
pausar/retomar/cancelar/editar e histórico com resultado por grupo
em cada execução. A execução roda pela fila de jobs
(`group_schedule.dispatch`, com varredura de segurança a cada
minuto); se o servidor ficar fora do ar, roda uma vez ao voltar e
segue a grade (execuções perdidas não se acumulam). Intervalo
aleatório entre grupos da mesma execução (padrão 10–30s). Só
Baileys/QR; dispositivo Meta oficial recebe aviso claro.
