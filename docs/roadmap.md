# Roadmap

## Now (this repo)
- [x] Commerce core: catalogue, cart, checkout, consent, payments, orders, audit
- [x] MCP server over stdio and Streamable HTTP, with UI cards in every result
- [x] WhatsApp, Instagram and voice adapters on one conversation engine
- [x] Mobile money, card, wallet handoff, bank transfer, pay on delivery, deposits
- [x] Restaurant add-ons, service rescheduling, mandate-based reorders
- [x] Shopify mapping mock, merchant readiness checklist, discovery manifest
- [x] 26 tests and a full journey demo

## Next
- [ ] Real Shopify adapter (Admin GraphQL: products, inventory, `orderCreate`)
- [ ] Real payment adapters: an M-Pesa STK push sandbox, a card PSP test mode, Shop Pay handoff
- [ ] Map checkout endpoints to the UCP and ACP specs as they settle, so the same core speaks both
- [ ] An LLM front end for the conversation engine (Claude or GPT), with the state machine as guardrail
- [ ] Persistence (Postgres) and OAuth for MCP clients
- [ ] MCP UI widgets that render the cards inside ChatGPT and Claude
- [ ] Listing in MCP app and plugin directories

## Later
- [ ] USSD and SMS channel for feature phones
- [ ] Cross-border: multi-currency pricing and FX at checkout (KES, NGN, GBP)
- [ ] Merchant dashboard: channel conversion, handoffs, failed payments by provider
- [ ] Multi-merchant carts for marketplaces
