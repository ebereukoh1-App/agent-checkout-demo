# Merchant journey

The goal is to start with one useful workflow on one channel, prove it, then expand. A merchant should never have to rebuild their store to sell through agents.

```mermaid
flowchart LR
  A[1. Connect store] --> B[2. Configure rules] --> C[3. Switch on channels] --> D[4. Sandbox test] --> E[5. Go live] --> F[6. Operate and grow]
  F -->|new workflow or channel| C
```

## 1. Connect

The merchant links their commerce platform. `MockShopifyAdapter.importCatalog()` maps products and variants into the core.
- **Active products only.** Drafts and archived items never reach agents.
- **Stock comes across too.** Agents only offer what is in stock.
- **Descriptions matter.** The readiness check flags thin descriptions, because agents guess when the copy is thin.

## 2. Configure

Set the rules an agent must follow, in `data/merchants.json`:

| Setting | Example | Why |
|---|---|---|
| `paymentMethods` | `mobile_money:mpesa`, `card`, `pay_on_delivery` | Offer what local buyers actually use |
| `fulfilment` | Delivery fee KES 350, free over KES 15,000; pickup at two stores | Agents quote what checkout charges, never an estimate |
| `agentPolicy.maxOrderValue` | KES 60,000 | Hard ceiling on what an agent may charge |
| `agentPolicy.requireBuyerConfirmation` | `true` | No payment without an explicit yes |
| `agentPolicy.allowAutonomousReorder` | `true` for groceries, `false` for gear | Opt in to standing mandates |
| `humanHandoff` | WhatsApp number + hours | A buyer can always reach a person |
| `openOrderWindowMinutes` | 10 (restaurants) | Add items without a second checkout |
| `depositPercent` | 30 (services) | Secure bookings and reduce no-shows |
| `voice.languages` | `en`, `sw` | Greet callers in their language |

## 3. Switch on channels

| Channel | What the merchant provides |
|---|---|
| MCP (Claude, ChatGPT, others) | Nothing extra. The endpoint and manifest are published at go-live. Optional listing in app and plugin directories |
| WhatsApp | A WhatsApp Business number, connected to `/webhooks/whatsapp/:merchant` |
| Instagram | A professional account, connected to `/webhooks/instagram/:merchant` |
| Voice | A phone number from a telephony provider, pointed at `/webhooks/voice/:merchant` |

## 4. Sandbox test

Run one order end to end on each channel switched on. The readiness check will not pass until each channel has a working test order. The demo shows this going from **12/14 to 14/14**.

## 5. Go live

`GET /merchants/:id/readiness` must return `ready: true`. The checks are:
- catalogue with prices, stock synced, readable descriptions;
- a local payment method where buyers expect one (mobile money, pay on delivery or bank transfer in KE, NG, GH, UG, TZ, RW);
- delivery or pickup rules;
- an agent spend cap; buyer confirmation required; human handoff with hours;
- at least one channel on, with a passed sandbox order per channel.

Then the MCP endpoint and `/.well-known/agent-commerce.json` are published.

## 6. Operate and grow

- **Orders land in the normal admin.** Agent orders are pushed back to Shopify tagged `agent-checkout` and `channel:whatsapp` (or the relevant channel). Fulfilment, reporting and accounting are unchanged.
- **The audit log is the evidence trail.** It records every consent, mandate, payment, handoff and status change. Use it for disputes, support and seeing which channel converts.
- **Grow one workflow at a time.** Start with WhatsApp ordering, then add the MCP channel, then voice. Add restaurant add-ons or service rescheduling when they matter.

## What the merchant sees, day to day

1. A new order notification in their existing tools, tagged with the channel.
2. Handoffs arriving on their WhatsApp line with the cart attached.
3. Bookings that moved, shown in the order timeline (`rescheduled`, from, to).
4. A readiness page that tells them exactly what to fix before turning on a new channel.
