# agent-checkout-demo

**One commerce core and four ways to buy: an AI assistant, WhatsApp, Instagram DMs and a phone call. Each one ends in a confirmed, paid order. The buyer approves every payment.**

This is a working reference for agentic checkout in markets where shopping happens in chat and money moves by mobile money. An AI agent (Claude, ChatGPT or any MCP client) can find products, build a cart, take payment and track the order. So can a shop's WhatsApp line, its Instagram inbox and its phone number. It all runs on the merchant's own prices, stock and rules.

```
npm install
npm run demo     # every buyer and merchant journey, end to end, no API keys
npm test         # 26 tests: consent, caps, stock, payments, channels, MCP, HTTP
```

> All merchants, products, phone numbers and payments are sample data. No real money moves and no real provider APIs are called. This is not affiliated with Shopify, Meta, OpenAI, Anthropic, Safaricom or any payment provider.

---

## Why this exists

Two things are happening at the same time.

1. **Agents are becoming a sales channel.** Buyers now ask Claude or ChatGPT to find a product and buy it. A merchant needs to be callable: discoverable, with a real cart, real stock and a checkout an agent can complete safely. Open protocols are forming around this. **MCP** handles tools. **UCP** and **ACP** are emerging standards for agentic checkout and payment handoff.
2. **In much of the world, commerce was already conversational.** In Nairobi, Lagos and Kigali a shop's storefront is often a WhatsApp number and an Instagram page. Payment is an M-Pesa or OPay prompt on the buyer's phone. Restaurant orders come in by phone call.

Most agentic commerce demos assume a card and a web checkout. This one starts from the other end:
- **Mobile money is a first-class payment method.** The buyer approves on their own phone with a PIN.
- **Every channel** runs the same rules.
- **A buyer can always reach a person.**

## The journeys (`npm run demo`)

| # | Journey | What it shows |
|---|---|---|
| 1 | **AI assistant over MCP** (London, groceries) | Search, cart, exact summary, buyer says yes, wallet handoff, receipt card |
| 1b | **"Same as last time"** | Standing mandate: the agent reorders on its own only within a cap the buyer set, and only if the merchant opted in |
| 1c | **Over the cap** | The agent tries a £290 order, the merchant caps agents at £250, and it is handed to a human instead |
| 2 | **WhatsApp + M-Pesa** (Nairobi, outdoor gear) | Swahili greeting, sold-out size explained, in-store pickup, STK-style prompt, tracking |
| 3 | **Instagram story reply** | "Price of the vest?" from a story. The M-Pesa prompt times out and the buyer switches to card without losing the cart |
| 4 | **Phone call to a restaurant** | Voice order in Swahili and English, cash on delivery, ETA, then "add a passion juice to my order" merged into the same order |
| 5 | **Salon booking** (Lagos) | 30% deposit by OPay, balance on the day, rescheduled by text with no new charge |
| 6 | **Merchant onboarding** | Import from Shopify (drafts skipped), push orders back tagged `agent-checkout`, readiness goes from 12/14 to 14/14 |
| 7 | **Evidence** | Every consent, payment and order step is in the audit log |

Sample run: [docs/demo-output.txt](docs/demo-output.txt). Full walkthroughs: [customer journey](docs/customer-journey.md) and [merchant journey](docs/merchant-journey.md).

## Architecture

```mermaid
flowchart LR
  subgraph Buyers
    A[Claude / ChatGPT / any MCP client]
    W[WhatsApp]
    I[Instagram DM]
    V[Phone call]
  end
  A -- MCP stdio / Streamable HTTP --> M[MCP tools]
  W -- webhook --> CV[Conversation engine]
  I -- webhook --> CV
  V -- speech to text --> CV
  M --> CORE
  CV --> CORE
  subgraph CORE[Commerce core]
    CAT[Catalogue] --> CART[Cart] --> CO[Checkout] --> CON[Consent] --> PAY[Payments] --> ORD[Orders]
    AUD[(Audit log)]
  end
  PAY <-- webhooks --> P[Card / M-Pesa / OPay / wallet / cash]
  CORE <--> SA[Platform adapter: Shopify]
  D[/.well-known/agent-commerce.json/] -.-> A
```

There is one core. The MCP server, the REST API and every messaging channel call the same object. A price, a stock check, a delivery fee or a consent rule therefore cannot differ between channels. More in [docs/architecture.md](docs/architecture.md).

## Use it from Claude or ChatGPT

**Claude Desktop / Claude Code (stdio):**
```json
{ "mcpServers": { "agent-checkout": { "command": "node", "args": ["/absolute/path/agent-checkout-demo/src/mcp/server.js"] } } }
```
Then ask: *"Find me trail shoes in size 42 at Kilele and check out with M-Pesa."*

**Remote MCP clients (ChatGPT apps, plugin and app directories, other hosts):**
```
npm run start:http        # http://localhost:3000/mcp  (Streamable HTTP)
                           # http://localhost:3000/.well-known/agent-commerce.json
```
Put it behind HTTPS (for example a tunnel) to connect a hosted client.

### MCP tools

`list_merchants` · `search_products` · `get_product` · `create_cart` · `add_to_cart` · `update_cart` · `set_fulfilment` · `create_checkout` · `confirm_with_buyer` · `payment_status` · `retry_payment` · `get_order` · `add_to_open_order` · `reschedule_booking` · `reorder` · `talk_to_human`, plus a `policy://merchants` resource.

Every tool returns two things:
- a short text reply;
- a `structuredContent.card`: a product list, cart, confirmation, payment or receipt.

A client can show the card the task needs instead of another paragraph.

## HTTP endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/.well-known/agent-commerce.json` | Discovery: capabilities, MCP URL, payment types, consent rules, merchant policies |
| POST | `/mcp` | MCP over Streamable HTTP |
| GET/POST | `/api/...` | REST mirror for web widgets and partners |
| POST | `/webhooks/whatsapp/:merchant` | WhatsApp Cloud API inbound |
| POST | `/webhooks/instagram/:merchant` | Instagram messaging inbound |
| POST | `/webhooks/voice/:merchant` | Telephony speech result in, speech XML out |
| POST | `/webhooks/payments` | Payment provider callback; idempotent |
| GET | `/merchants/:id/readiness` | Go-live checklist |

## Project layout

```
src/core/          catalogue, cart, checkout, consent, payments, orders, audit
src/mcp/           MCP tools (shared) + stdio entry
src/http/          HTTP server: discovery, MCP over HTTP, REST, webhooks
src/channels/      conversation engine + WhatsApp, Instagram, voice adapters
src/adapters/      commerce platform adapter (Shopify mock)
src/merchant/      onboarding readiness
data/              sample merchants, catalogue, Shopify-shaped fixture
scripts/demo.js    all journeys
test/              node:test suites
docs/              architecture, journeys, channels, safety, roadmap
```

## What is real and what is simulated

| Real in this repo | Simulated (swap for production) |
|---|---|
| MCP server (stdio and Streamable HTTP), tool schemas, structured results | Payment providers (card 3-D Secure, M-Pesa STK, OPay, wallet) |
| Consent, spend caps, mandates, stock, fees, deposits, add-ons, rescheduling | Sending WhatsApp and Instagram messages (payloads are built, not posted) |
| WhatsApp, Instagram and voice payload parsing and formatting | Speech to text and text to speech |
| Shopify product mapping and order tagging | Shopify Admin API calls (fixture in, array out) |
| Audit log, readiness checklist, discovery manifest | Persistence (in memory) and auth |

See [docs/roadmap.md](docs/roadmap.md) for the path to production.

## Docs

- [Architecture](docs/architecture.md)
- [Customer journey](docs/customer-journey.md), from discovery to after-sale, on every channel
- [Merchant journey](docs/merchant-journey.md), from connecting a store to running with agents
- [Channels](docs/channels.md): MCP, WhatsApp, Instagram, voice
- [Safety and trust](docs/safety-and-trust.md): consent, caps, mandates, handoff, evidence
- [Roadmap](docs/roadmap.md)

## Author

Built by **Ebere Ukoh** as a personal reference project on agent-ready commerce and local payments. MIT licensed.
