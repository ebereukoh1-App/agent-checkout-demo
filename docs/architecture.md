# Architecture

## Principle: the agent works through the merchant, not around it

An agent is a new front door, not a new store. Product truth stays with the merchant's existing system of record. That includes:
- catalogue and stock;
- prices and delivery rules;
- who may pay how;
- when a person must step in.

Every channel calls one commerce core that enforces those rules.

```mermaid
flowchart TB
  subgraph Surfaces
    MCP[MCP tools<br/>src/mcp/tools.js]
    REST[REST API<br/>src/http/server.js]
    CONV[Conversation engine<br/>src/channels/conversation.js]
  end
  WA[WhatsApp adapter] --> CONV
  IG[Instagram adapter] --> CONV
  VO[Voice adapter] --> CONV
  MCP --> F
  REST --> F
  CONV --> F
  F[createCommerce facade<br/>src/core/index.js]
  F --> CAT[catalog.js]
  F --> CART[cart.js]
  F --> CO[checkout.js]
  CO --> CON[consent.js]
  CO --> PAY[payments/index.js]
  F --> STORE[(store.js<br/>in-memory maps + audit)]
```

## Checkout state machine

```mermaid
stateDiagram-v2
  [*] --> awaiting_confirmation: create_checkout<br/>(cap checked, summary built)
  awaiting_confirmation --> declined: buyer says anything but yes
  awaiting_confirmation --> awaiting_payment: explicit yes<br/>(bound to exact amount)
  awaiting_confirmation --> paid: yes + pay on delivery
  awaiting_payment --> paid: provider webhook success
  awaiting_payment --> payment_failed: failed / timeout
  payment_failed --> awaiting_payment: retry_payment (same cart)
  paid --> [*]: order placed, stock decremented
```

Orders then move through `confirmed → out_for_delivery → delivered` or `rescheduled` for bookings. A restaurant order stays open for a short window. Add-ons create a child checkout for the difference only. Once paid, the child is merged into the parent order.

## Payments

`src/core/payments/index.js` puts every provider behind `start(payment) → { status, nextAction }`. Settlement arrives by webhook through `settlePayment()`. Settlement is idempotent: replayed webhooks are ignored.

| Method id | What the buyer does | Why |
|---|---|---|
| `card` | Completes 3-D Secure on their own device | The agent never sees card data |
| `mobile_money:mpesa` / `:opay` / `:mtn` | Enters their PIN in a prompt on their phone | The default way to pay in East and West Africa; the human stays in control |
| `wallet:shop_pay` | Finishes in a saved wallet | One-tap for returning buyers; the agent gets the result only |
| `bank_transfer` | Pays a single-use virtual account | Common for larger orders in Nigeria |
| `pay_on_delivery` | Pays the rider | Still a large share of orders in many markets |

`nextAction` tells any surface what to show next. It can be a URL, a "check your phone" message, or nothing.

## Discovery

`GET /.well-known/agent-commerce.json` tells an agent that lands on a merchant domain:
- where the MCP endpoint is;
- which capabilities and payment types exist;
- that consent is required and bound to the exact amount;
- each merchant's agent policy.

It follows the same idea as the discovery profiles in emerging agentic commerce protocols. The field names here are this project's own.

## Platform adapters

`src/adapters/commerce-platform.js` defines three methods:
- `importCatalog`;
- `pushOrder`;
- `syncInventory`.

The mock maps Shopify Admin API product JSON into the core's shape and skips drafts. It tags pushed orders `agent-checkout` and `channel:<name>`, so the merchant sees agent orders in their normal admin and reports. A production adapter would use the Admin GraphQL API with the merchant's token.

## Why rule-based conversation

The conversation engine uses keyword rules so the demo runs with no keys. In production, a language model sits in front of it to understand free text in any language. The state machine remains the guardrail: **the model proposes, the state machine decides what money can move.**
