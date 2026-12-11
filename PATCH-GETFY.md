# Patch do Getfy — telefone no carrinho abandonado (item 11)

Alteração feita **localmente** em `~/workspace/getfy-analise` (sem push,
sem rodar install scripts). O coordenador deve aplicar em **branch nova**
do repositório do Getfy — **não** direto na main.

## Motivo

O evento `carrinho_abandonado` montava o `customer` com telefone `null`
fixo, mesmo quando a sessão do checkout tinha o telefone capturado
(`checkout_sessions.phone`, preenchido no `CheckoutController`). Sem o
telefone, nenhuma integração de WhatsApp (CRM/Zapier/etc.) consegue
recuperar o carrinho. O payload de exemplo (`sampleTestPayload`) já
incluía telefone — só o evento real não incluía.

Com o patch:

- `customer.phone` e `checkout_session.phone` passam a vir normalizados
  (só dígitos, com DDI 55) via `WebhookPiiHasher::plainCustomerFields`,
  que já omite telefone vazio/inválido — sessão sem telefone continua
  sem o campo, sem mudança de comportamento.
- Se os hashes de PII estiverem ligados
  (`getfy.webhooks.include_customer_hashes`), `phone_hash` também passa
  a ser calculado para o carrinho (consistente com os outros eventos).
- Nenhum outro evento muda. Nenhuma senha/documento novo é exposto.

## Diff exato

```diff
diff --git a/app/Support/WebhookPayloadBuilder.php b/app/Support/WebhookPayloadBuilder.php
index e81797b9..478fe589 100644
--- a/app/Support/WebhookPayloadBuilder.php
+++ b/app/Support/WebhookPayloadBuilder.php
@@ -135,9 +135,13 @@ public static function forCartAbandoned(CheckoutSession $session): array
             $session->checkout_slug ?? $product?->checkout_slug ?? '',
         );
         $tracking = self::trackingFromSession($session);
+        // Telefone da sessão (capturado no checkout quando o campo é
+        // exibido/preenchido): sem ele, integrações de WhatsApp não
+        // conseguem recuperar o carrinho abandonado. Sessões sem telefone
+        // continuam sem o campo (plainCustomerFields omite vazios).
         $customer = WebhookPiiHasher::integrationCustomerPayload(
             $session->email,
-            null,
+            $session->phone,
             null,
             $session->name,
         );
diff --git a/tests/Feature/WebhookPayloadBuilderTest.php b/tests/Feature/WebhookPayloadBuilderTest.php
index b3b0db64..a860b4b9 100644
--- a/tests/Feature/WebhookPayloadBuilderTest.php
+++ b/tests/Feature/WebhookPayloadBuilderTest.php
@@ -161,10 +161,14 @@ public function test_cart_abandoned_payload_tracks_selected_offer(): void
             'step' => CheckoutSession::STEP_FORM_STARTED,
             'email' => 'lead@test.com',
             'name' => 'Lead Teste',
+            'phone' => '(11) 98888-7777',
         ]);
 
         $payload = WebhookPayloadBuilder::forCartAbandoned($session);
 
+        // Telefone da sessão vai no payload p/ recuperação no WhatsApp.
+        $this->assertSame('5511988887777', $payload['customer']['phone']);
+        $this->assertSame('5511988887777', $payload['checkout_session']['phone']);
         $this->assertSame($offer->id, $payload['checkout_session']['product_offer_id']);
         $this->assertSame('AbandonOffer1', $payload['offer']['public_id']);
         $this->assertStringContainsString('offer=AbandonOffer1', $payload['checkoutUrl']);
```

## Arquivos

| Arquivo | Antes | Depois | Motivo |
|---|---|---|---|
| `app/Support/WebhookPayloadBuilder.php` (`forCartAbandoned`, ~linha 138) | `integrationCustomerPayload($session->email, null, null, $session->name)` | `integrationCustomerPayload($session->email, $session->phone, null, $session->name)` + comentário | Enviar o telefone da sessão no webhook de carrinho abandonado |
| `tests/Feature/WebhookPayloadBuilderTest.php` (`test_cart_abandoned_payload_tracks_selected_offer`) | Sessão sem telefone, sem assert de telefone | Sessão com `phone` e asserts de `customer.phone`/`checkout_session.phone` normalizados | Cobrir o novo comportamento |

## Validação feita

- **Sem PHP neste ambiente** (`php` não encontrado): não foi possível
  rodar `php -l` nem a suíte PHPUnit. A validação foi leitura cuidadosa:
  - `CheckoutSession` tem `phone` em `$fillable` e o checkout grava o
    telefone validado na sessão;
  - `integrationCustomerPayload(?string $email, ?string $phone, ...)`
    aceita o valor e `plainCustomerFields` normaliza/omite vazio;
  - o mesmo padrão já é usado em `forSubscriptionEvent`
    (`$subscription->user?->phone`).
- **Rodar antes do merge** (na máquina/VPS com PHP):
  `php artisan test --filter=WebhookPayloadBuilderTest`

## Lado do CRM (já implementado nesta frente)

- O adaptador lê `customer.phone` (fallback `checkout_session.phone`) e
  dispara o fluxo de WhatsApp normalmente.
- Sessão **sem** telefone: o fluxo dispara só por e-mail (blocos de
  WhatsApp para o cliente são ignorados; e-mail e tags funcionam),
  mesmo antes deste patch ser aplicado no Getfy.
