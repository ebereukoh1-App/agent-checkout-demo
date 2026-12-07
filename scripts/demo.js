#!/usr/bin/env node
// Runs every buyer and merchant journey end to end, with no API keys.
//   npm run demo
// All merchants, products, phone numbers and payments are sample data.
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { createApp } from '../src/http/server.js';
import { createMcpServer } from '../src/mcp/tools.js';
import { MockShopifyAdapter } from '../src/adapters/commerce-platform.js';
import { readiness } from '../src/merchant/onboarding.js';

const C = { dim: (s) => `\x1b[2m${s}\x1b[0m`, b: (s) => `\x1b[1m${s}\x1b[0m`, g: (s) => `\x1b[32m${s}\x1b[0m`, c: (s) => `\x1b[36m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m` };
const title = (n, t, sub) => console.log(`\n${C.b(`${n}. ${t}`)}\n${C.dim(sub)}\n`);
const buyer = (who, t) => console.log(`  ${C.c(who.padEnd(9))} ${t}`);
const shop = (who, t) => console.log(`  ${C.g(who.padEnd(9))} ${t.replace(/\n/g, '\n            ')}`);
const sys = (t) => console.log(`  ${C.dim('·'.padEnd(9))} ${C.dim(t)}`);

const { server, commerce, outbox } = createApp();
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;
const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => (r.headers.get('content-type')?.includes('xml') ? r.text() : r.json()));
const get = (path) => fetch(base + path).then((r) => r.json());

// MCP client, as Claude / ChatGPT / any MCP host would connect.
const [a, b] = InMemoryTransport.createLinkedPair();
await createMcpServer(commerce).connect(a);
const agent = new Client({ name: 'demo-agent', version: '1.0' });
await agent.connect(b);
const call = async (name, args) => {
  const r = await agent.callTool({ name, arguments: args });
  sys(`tool ${name}(${Object.entries(args).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')})  ->  card: ${r.structuredContent?.card?.type || r.structuredContent?.error?.code}`);
  return r;
};

// Pretty-print what WhatsApp / Instagram would receive.
let seen = 0;
const flush = (who) => {
  for (const { payload } of outbox.slice(seen)) {
    const m = payload.message || payload;
    const text = m.text?.body || m.interactive?.body?.text || m.text || '';
    const opts = m.interactive?.action?.buttons?.map((x) => x.reply.title) || m.interactive?.action?.sections?.[0]?.rows.map((x) => `${x.id}. ${x.title}${x.description ? ` ${x.description}` : ''}`) || m.quick_replies?.map((q) => q.title);
    shop(who, `${text}${opts && !m.text?.includes?.('\n') ? `\n[ ${opts.join(' | ')} ]` : ''}`);
  }
  seen = outbox.length;
};
const wa = async (merchant, from, text) => { buyer('Buyer', text); await post(`/webhooks/whatsapp/${merchant}`, { entry: [{ changes: [{ value: { metadata: { phone_number_id: 'sample' }, messages: [{ from, type: 'text', text: { body: text } }] } }] }] }); flush('Shop'); };
const ig = async (merchant, id, text, extra = {}) => { buyer('Buyer', text); await post(`/webhooks/instagram/${merchant}`, { entry: [{ messaging: [{ sender: { id }, message: { text, ...extra } }] }] }); flush('Shop'); };
const phone = async (merchant, from, said) => { buyer('Caller', `"${said}"`); const xml = await post(`/webhooks/voice/${merchant}`, { From: from, SpeechResult: said }); for (const [, lang, t] of xml.matchAll(/<Say language="([^"]+)">([^<]*)<\/Say>/g)) shop(`Voice ${lang.slice(0, 2)}`, `"${t.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')}"`); };
const pay = async (paymentId, outcome, label) => { sys(`${label} -> provider webhook: ${outcome}`); await post('/webhooks/payments', { paymentId, outcome }); flush('Shop'); };
const lastPayment = () => [...commerce.store.payments.values()].at(-1).id;

// ---------------------------------------------------------------------------
title(1, 'AI assistant checkout over MCP', 'A shopper in London asks Claude or ChatGPT to sort out jollof ingredients. The agent uses the MCP tools; the buyer stays in the loop.');
buyer('Buyer', 'Get me what I need for party jollof this weekend.');
const found = await call('search_products', { merchantId: 'm_ada', query: 'jollof' });
const cart = (await call('create_cart', { merchantId: 'm_ada', buyerRef: 'shopper-uk-1' })).structuredContent.data;
await call('add_to_cart', { cartId: cart.id, variantId: found.structuredContent.data[0].variants[0].id, quantity: 2 });
const withChips = await call('add_to_cart', { cartId: cart.id, variantId: 'v_chips6' });
shop('Agent', withChips.content[0].text);
const co = await call('create_checkout', { cartId: cart.id, paymentMethod: 'wallet:shop_pay' });
shop('Agent', co.content[0].text);
buyer('Buyer', 'yes go ahead');
const conf = await call('confirm_with_buyer', { checkoutId: co.structuredContent.data.checkout.id, buyerReply: 'yes go ahead' });
shop('Agent', conf.content[0].text);
await pay(conf.structuredContent.data.payment.id, 'success', 'Buyer approves in wallet');
const st = await call('payment_status', { checkoutId: co.structuredContent.data.checkout.id });
shop('Agent', `${st.content[0].text} Receipt card rendered with ${st.structuredContent.card.lines.length} items.`);
const firstOrder = st.structuredContent.data.orderId;

title('1b', 'Reorder with a standing mandate', 'Weeks later: "same again". The buyer once set a £50 cap for this shop, and the merchant allows autonomous reorders.');
buyer('Buyer', 'Same as last time please.');
const re = await call('reorder', { orderId: firstOrder, mandateMaxAmount: 50, mandateMerchantId: 'm_ada' });
shop('Agent', re.content[0].text);
sys(`audit: ${commerce.store.audit.filter((e) => e.event === 'consent.mandate_used').length} mandate use logged with cap and amount`);

title('1c', 'Guardrail: over the agent cap', 'The agent tries to buy 20 kits (£290). The merchant caps agent orders at £250, so it hands off instead of charging.');
const big = (await call('create_cart', { merchantId: 'm_ada' })).structuredContent.data;
await call('add_to_cart', { cartId: big.id, variantId: 'v_jollof', quantity: 20 });
const refused = await call('create_checkout', { cartId: big.id, paymentMethod: 'card' });
shop('Agent', refused.content[0].text);
const human = await call('talk_to_human', { merchantId: 'm_ada', reason: 'bulk order over agent limit' });
shop('Agent', human.content[0].text);

// ---------------------------------------------------------------------------
title(2, 'WhatsApp shop with M-Pesa', 'Nairobi. A buyer messages the store on WhatsApp in Swahili, picks a size, collects in store, pays with an M-Pesa prompt on their phone.');
const ke = '254712000001';
await wa('m_kilele', ke, 'Mambo');
await wa('m_kilele', ke, 'nataka trail shoes');
await wa('m_kilele', ke, '1');
await wa('m_kilele', ke, 'EU 44');
await wa('m_kilele', ke, '2');
await wa('m_kilele', ke, 'checkout');
await wa('m_kilele', ke, 'Pickup: Westlands store');
await wa('m_kilele', ke, 'M-Pesa');
await wa('m_kilele', ke, 'ndio');
await pay(lastPayment(), 'success', 'Buyer enters M-Pesa PIN');
await wa('m_kilele', ke, 'track my order');

// ---------------------------------------------------------------------------
title(3, 'Instagram DM from a story, with a failed payment', 'A buyer replies to a story about the hydration vest. First M-Pesa prompt times out; they switch to card without losing the cart.');
await ig('m_kilele', 'ig_user_77', 'price of the vest?', { reply_to: { story: { id: 'story_vest' } } });
await ig('m_kilele', 'ig_user_77', '1');
await ig('m_kilele', 'ig_user_77', 'L/XL');
await ig('m_kilele', 'ig_user_77', 'checkout');
await ig('m_kilele', 'ig_user_77', 'Delivery');
await ig('m_kilele', 'ig_user_77', 'M-Pesa');
await ig('m_kilele', 'ig_user_77', '+254 722 000 002');
await ig('m_kilele', 'ig_user_77', 'yes');
await pay(lastPayment(), 'timeout', 'No PIN entered in time');
await ig('m_kilele', 'ig_user_77', 'card');
await ig('m_kilele', 'ig_user_77', 'yes');
await pay(lastPayment(), 'success', 'Buyer completes 3-D Secure');

// ---------------------------------------------------------------------------
title(4, 'Phone call to a restaurant, then "add a juice"', 'A caller orders lunch by voice in Swahili and English, pays on delivery, then calls back five minutes later to add a drink to the same order.');
const caller = '+254733000003';
await phone('m_mama_pika', caller, 'Habari');
await phone('m_mama_pika', caller, 'pilau');
await phone('m_mama_pika', caller, '1');
await phone('m_mama_pika', caller, 'large');
await phone('m_mama_pika', caller, 'checkout');
await phone('m_mama_pika', caller, 'delivery');
await phone('m_mama_pika', caller, 'cash');
await phone('m_mama_pika', caller, 'ndio');
await phone('m_mama_pika', caller, 'add a passion juice to my order');
await phone('m_mama_pika', caller, 'yes');
const sess = commerce.store.sessions.get(`voice:${caller}`);
await call('get_order', { orderId: sess.lastOrderId });
const kitchen = commerce.advanceOrder(sess.lastOrderId, 'out_for_delivery');
sys(`kitchen marks it ${kitchen.status}; one order, ${kitchen.lines.length} lines, KES ${kitchen.total}`);

// ---------------------------------------------------------------------------
title(5, 'Booking a service with a deposit, then rescheduling by text', 'Lagos. An agent books braids at a salon: 30% deposit by OPay now, balance on the day. The client later moves the slot.');
buyer('Client', 'Book me knotless braids this Saturday morning.');
const gcart = (await call('create_cart', { merchantId: 'm_glow' })).structuredContent.data;
await call('add_to_cart', { cartId: gcart.id, variantId: 'v_braids_sat10' });
await call('set_fulfilment', { cartId: gcart.id, type: 'pickup', location: 'Lekki studio' });
const gco = await call('create_checkout', { cartId: gcart.id, paymentMethod: 'mobile_money:opay', buyerPhone: '+2348030000004' });
shop('Agent', gco.content[0].text);
buyer('Client', 'Yes');
const gconf = await call('confirm_with_buyer', { checkoutId: gco.structuredContent.data.checkout.id, buyerReply: 'Yes' });
shop('Agent', gconf.content[0].text);
await pay(gconf.structuredContent.data.payment.id, 'success', 'Client approves in OPay');
const gorder = (await call('payment_status', { checkoutId: gco.structuredContent.data.checkout.id })).structuredContent.data.orderId;
buyer('Client', 'Can we do 2pm instead?');
const moved = await call('reschedule_booking', { orderId: gorder, newVariantId: 'v_braids_sat14' });
shop('Agent', moved.content[0].text);

// ---------------------------------------------------------------------------
title(6, 'Merchant journey: from Shopify store to live with agents', 'The merchant connects their store, imports the catalogue, and checks go-live readiness. Drafts never reach agents.');
const shopify = new MockShopifyAdapter();
const imported = shopify.importCatalog('m_kilele');
for (const p of imported) commerce.store.products.set(p.id, p);
sys(`imported ${imported.length} active product(s) from Shopify; draft skipped`);
const pushed = [...commerce.store.orders.values()].filter((o) => o.merchantId === 'm_kilele').map((o) => shopify.pushOrder(o).platformOrderId);
sys(`pushed agent orders back to Shopify as ${pushed.join(', ')} tagged agent-checkout`);
const kileleOrders = () => [...commerce.store.orders.values()].filter((o) => o.merchantId === 'm_kilele');
let ready = readiness(commerce, 'm_kilele', { testOrders: kileleOrders() });
shop('Readiness', `${ready.merchant}: ${ready.score}. Still to do: ${ready.next.join('; ')}`);
// Sandbox orders on the channels not yet tested: an MCP agent and a phone call.
const sb = (await call('create_cart', { merchantId: 'm_kilele', buyerRef: 'sandbox' })).structuredContent.data;
await call('add_to_cart', { cartId: sb.id, variantId: 'v_lamp' });
const sbco = (await call('create_checkout', { cartId: sb.id, paymentMethod: 'pay_on_delivery' })).structuredContent.data.checkout.id;
await call('confirm_with_buyer', { checkoutId: sbco, buyerReply: 'yes' });
for (const said of ['hello', 'headlamp', '1', 'checkout', 'Pickup: CBD store', 'cash', 'yes']) await post('/webhooks/voice/m_kilele', { From: '+254700000999', SpeechResult: said });
sys('sandbox orders placed on mcp and voice');
ready = readiness(commerce, 'm_kilele', { testOrders: kileleOrders() });
shop('Readiness', `${ready.merchant}: ${ready.score} ${ready.ready ? 'READY to go live' : 'not ready'}`);
for (const c of ready.checks) sys(`${c.ok ? '✓' : '✗'} ${c.label}${c.detail ? ` (${c.detail})` : ''}`);
const manifest = await get('/.well-known/agent-commerce.json');
sys(`discovery manifest live: ${manifest.capabilities.length} capabilities, MCP at ${manifest.mcp.url.replace(/^https?:\/\/[^/]+/, '')}`);

// ---------------------------------------------------------------------------
title(7, 'Evidence', 'Every step is in the audit log: who asked, what the buyer agreed to, what was charged.');
const counts = commerce.store.audit.reduce((m, e) => ((m[e.event] = (m[e.event] || 0) + 1), m), {});
for (const [k, v] of Object.entries(counts)) sys(`${k.padEnd(24)} ${v}`);

await agent.close();
server.close();
