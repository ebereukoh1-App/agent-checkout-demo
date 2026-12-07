# Safety and trust

An agent that can spend money needs harder rules than a chatbot. Here is each rule and where it is enforced.

| Rule | Where | Test |
|---|---|---|
| No payment without an explicit yes in the buyer's own words | `consent.js recordConfirmation`, `checkout.js confirmCheckout` | `nothing is charged without an explicit yes` |
| Consent is bound to the exact amount; a changed cart voids it | `consent.js` (`consent_stale`) | `consent is bound to the exact amount` |
| Merchant caps what an agent may charge | `requestConfirmation` (`over_agent_limit`) | `agent orders above the merchant cap are refused` |
| Standing mandates need both merchant opt-in and a buyer-set cap for that merchant | `checkout.js reorder` | `standing mandates only work within the cap...` |
| Only methods the merchant offers | `createCheckout` (`method_not_offered`) | `payment methods must be ones the merchant offers` |
| The agent never handles card data or PINs | Payment `nextAction`: buyer acts on their own device | `mobile money needs a phone...` |
| Phone numbers are masked in agent-visible text | `payments/index.js mask` | same |
| Webhooks are idempotent; stock is only decremented once | `settlePayment` | same |
| Never sell what is out of stock | `cart.js` | `stock and single-merchant rules hold in the cart` |
| A buyer can always reach a person | `talk_to_human`, conversation "person/human" | `asking for a person hands off and keeps the cart` |
| Every money step is evidenced | `store.js audit` | `every money step is in the audit log` |

## The model proposes, the rules decide

A language model in front of this can misread a message or be manipulated by text in a product description or a DM. That is why these rules sit in the core, not in a prompt:
- **Product data cannot raise a price or a cap.** Prices and caps come from the merchant config.
- **Consent needs the buyer's own reply.** The MCP tool description tells the agent to pass the buyer's reply verbatim. A paraphrased "they said yes" is still just text checked against the rules.
- **Approval happens on the buyer's device.** Mobile money PINs and card 3-D Secure never pass through the agent.

## Before production

1. **Authentication:** OAuth for MCP clients, buyer identity per channel, signed webhooks (Meta, payment providers).
2. **Rate limits and fraud checks:** velocity per buyer and phone, and per-agent spend caps across merchants.
3. **Data:** retention limits for messages and audit, PII redaction in logs, data residency (Kenya Data Protection Act, NDPR in Nigeria, UK GDPR).
4. **Refunds and disputes:** use the audit trail (what was shown, what was said, what was charged) as evidence.
5. **Accessibility:** voice and USSD fallbacks for low-literacy and feature-phone buyers.
