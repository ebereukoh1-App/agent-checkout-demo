# Customer journey

Every channel follows the same nine stages. Each stage ends with something concrete the buyer can see: a list, a cart, a summary, a prompt on their phone, a receipt, a new time. Replies stay short: what happened, and what you can do next.

```mermaid
journey
  title Buyer journey (any channel)
  section Before
    Discover the shop: 4
    Ask, browse, compare: 4
  section Buy
    Choose item and option: 5
    Delivery or pickup: 4
    Pick a payment method: 4
    Confirm exact summary: 5
    Approve on own phone or device: 5
  section After
    Receipt and tracking: 5
    Add, reschedule, reorder, get help: 4
```

| Stage | MCP assistant (Claude, ChatGPT) | WhatsApp | Instagram DM | Phone call |
|---|---|---|---|---|
| **1. Discover** | Agent reads `/.well-known/agent-commerce.json` or finds the app in a directory | Click-to-chat link, QR in store, number on packaging | Story, post or ad, then "send message" | Number on signage, Google listing, flyer |
| **2. Ask / browse** | `search_products`; product list card | "Mambo", then a list message with prices | "Price?" reply to a story, answered in the DM | Spoken greeting in the caller's language; top 3 options read out |
| **3. Choose** | `add_to_cart` with variant and notes (e.g. "no onions") | Tap a row; sold-out sizes are explained with alternatives | Quick replies | "Large" |
| **4. Fulfilment** | `set_fulfilment` | Buttons: Delivery / Pickup: Westlands | Quick replies | Spoken choice |
| **5. Payment method** | Chosen with the buyer; only methods the merchant offers | M-Pesa / Card / Cash on delivery | Same; asks for a phone number if mobile money | "Say M-Pesa, Card or Cash" |
| **6. Confirm** | `create_checkout` returns the exact summary. Shown word for word. `confirm_with_buyer` gets the buyer's own reply | Summary + "Jibu NDIO..." | Summary + "Reply YES" | Summary read out; "ndio" accepted |
| **7. Pay** | Card 3-D Secure, wallet handoff, or phone prompt | M-Pesa PIN prompt | Same; on timeout, switch method, cart kept | Cash on delivery, or a prompt to the caller's number |
| **8. Receipt / track** | Receipt card; `payment_status`, `get_order` | "Paid. Order ... confirmed", "track my order" | Same | Order id read as "order ending 6 8 b 6", ETA |
| **9. After** | `reorder` (mandate), `reschedule_booking`, `talk_to_human` | "add a juice to my order", "talk to a person" | Same | Call back to add items within the window |

## Moments that matter

**Out of stock.** The engine never lists a sold-out option as available. When a buyer asks for one by name ("EU 44"), they hear that it is sold out and what is left.

**Payment fails.** A timed-out M-Pesa prompt says "nothing was charged" and offers every method again. The cart and summary carry over, so the buyer only confirms the new method.

**Changed cart.** Consent is bound to the exact amount. If the cart changes after a yes, the old yes is void and a new summary is shown.

**"Add a juice."** Restaurants keep an order open for 10 minutes. An add-on charges only the difference, needs its own yes, and lands on the same order and delivery.

**"Can we do 2pm instead?"** A booking moves to another free slot of the same service at the same price. The old slot is freed and the deposit carries over. Nothing new is charged.

**"Same as last time."** Normally this is a fresh summary and a yes. If the merchant allows it and the buyer set a standing cap (for example £50 at this shop), the agent may confirm on their behalf within that cap. The mandate use is logged.

**"Talk to a person."** Available at any point. Words like "person" or "human" trigger it, and so do anger, a policy limit or an unclear request. The buyer gets the merchant's WhatsApp and hours, and the cart is saved.

## Languages

Greetings set the session language. Supported: English, Swahili, Yoruba, Igbo, Hausa and Kinyarwanda. Welcome and confirmation lines are translated. "Ndio", "eeh", "bẹẹni" and "yebo" count as yes. Voice replies use the matching speech locale. In production, a language model handles free text in these languages. The consent and payment rules do not change.
