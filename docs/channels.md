# Channels

Every channel adapter does two jobs: turn the platform's payload into `{ userId, text }`, and turn the engine's replies into the platform's message format. The buying logic lives once, in `src/channels/conversation.js` and the core.

Replies come in three shapes, and each channel renders them natively:

| Engine reply | WhatsApp | Instagram | Voice |
|---|---|---|---|
| `text` | text message | text | `<Say>` |
| `list` (up to 10) | interactive list (title + price row) | text + quick replies | first 3 items read out |
| `buttons` (up to 3) | reply buttons (more become a list) | quick replies | "Say A, or B, or C" |

## MCP (Claude, ChatGPT, other agents)

- **stdio:** `node src/mcp/server.js`, for Claude Desktop, Claude Code and local hosts.
- **Streamable HTTP:** `POST /mcp`, stateless, for hosted clients and app or plugin directories.
- **Results:** every tool returns short text plus `structuredContent.card`, which can be `product_list`, `cart`, `confirmation`, `payment`, `receipt`, `handoff` or `declined`.
- **Errors:** errors come back as `isError` with a machine code, such as `out_of_stock`, `over_agent_limit`, `consent_stale` or `order_closed`. The agent can then recover or hand off.
- **Prompting:** tool descriptions tell the model the rules in plain words. One example: "show confirmationPrompt word for word", "never invent or paraphrase the buyer's answer".

## WhatsApp

`src/channels/whatsapp.js` reads Cloud API webhooks: text, button replies and list replies (by row id). It builds `interactive` list and button messages, and plain text otherwise. The demo uses the sender's number as the default phone for mobile money prompts. Production steps:
1. Verify the webhook signature.
2. Post messages to the Graph API.
3. Respect the 24-hour customer service window. Outside it, use approved templates for order updates.

## Instagram

`src/channels/instagram.js` reads messaging webhooks, ignores echoes of the shop's own messages, and records the story id when a buyer replies to a story. Replies use quick replies. Instagram does not give a phone number, so a mobile money payment asks for one.

## Voice

`src/channels/voice.js` takes the telephony provider's speech transcript and returns TwiML-style XML.
- Each `<Say>` carries the language of that reply: Swahili for the welcome, English for the rest when the line is not translated.
- Currency codes become words ("shillings", "naira").
- Order ids are read as "order ending 6 8 b 6".

The caller's number is used for the mobile money prompt. In production, add speech to text and text to speech in the caller's language, plus barge-in. Keep spoken summaries short.

## Adding a channel

Write `parseX(body) → [{ userId, text, phone? }]` and `toX(userId, reply)`. Then add a webhook route in `src/http/server.js` that calls `convo.handle({ channel: 'x', merchantId, ...msg })`. Candidates: SMS or USSD for feature phones, Telegram, web chat, and in-car assistants.
