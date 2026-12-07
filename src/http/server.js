#!/usr/bin/env node
// HTTP surface for everything that is not stdio MCP:
//   GET  /.well-known/agent-commerce.json  discovery manifest (UCP-style)
//   POST /mcp                              MCP over Streamable HTTP (remote agents, ChatGPT apps, plugin directories)
//   REST /api/...                          same core for web widgets and partners
//   POST /webhooks/whatsapp|instagram|voice  messaging channels
//   POST /webhooks/payments                payment provider callbacks (mobile money, card, wallet)
//   GET  /merchants/:id/readiness          onboarding go-live checklist
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createCommerce } from '../core/index.js';
import { CommerceError } from '../core/store.js';
import { createMcpServer } from '../mcp/tools.js';
import { createConversation } from '../channels/conversation.js';
import { parseWhatsApp, toWhatsApp } from '../channels/whatsapp.js';
import { parseInstagram, toInstagram } from '../channels/instagram.js';
import { toSpeech } from '../channels/voice.js';
import { readiness } from '../merchant/onboarding.js';

export function createApp({ commerce = createCommerce(), baseUrl = 'http://localhost:3000' } = {}) {
  const convo = createConversation(commerce);
  const outbox = []; // messages we would send to WhatsApp/Instagram; inspect in tests and the demo

  const routes = [
    ['GET', /^\/\.well-known\/agent-commerce\.json$/, () => manifest(commerce, baseUrl)],
    ['GET', /^\/api\/merchants$/, () => commerce.listMerchants()],
    ['GET', /^\/api\/merchants\/([\w-]+)\/products$/, (_, [id], q) => commerce.searchProducts({ merchantId: id, query: q.get('q') || '', limit: 10 })],
    ['POST', /^\/api\/carts$/, (b) => commerce.createCart({ ...b, channel: b.channel || 'web' })],
    ['POST', /^\/api\/carts\/([\w-]+)\/lines$/, (b, [id]) => commerce.addToCart(id, b)],
    ['POST', /^\/api\/carts\/([\w-]+)\/fulfilment$/, (b, [id]) => commerce.setFulfilment(id, b)],
    ['POST', /^\/api\/carts\/([\w-]+)\/checkout$/, (b, [id]) => commerce.createCheckout(id, b)],
    ['POST', /^\/api\/checkouts\/([\w-]+)\/confirm$/, (b, [id]) => commerce.confirmCheckout(id, b.buyerReply)],
    ['GET', /^\/api\/checkouts\/([\w-]+)$/, (_, [id]) => commerce.getCheckout(id)],
    ['GET', /^\/api\/orders\/([\w-]+)$/, (_, [id]) => commerce.getOrder(id)],
    ['GET', /^\/merchants\/([\w-]+)\/readiness$/, (_, [id]) => readiness(commerce, id, { testOrders: [...commerce.store.orders.values()].filter((o) => o.merchantId === id) })],
    ['GET', /^\/api\/audit$/, () => commerce.store.audit],

    ['POST', /^\/webhooks\/whatsapp\/([\w-]+)$/, (b, [merchantId]) => {
      for (const m of parseWhatsApp(b)) for (const r of convo.handle({ channel: 'whatsapp', merchantId, ...m }).replies) outbox.push({ channel: 'whatsapp', payload: toWhatsApp(m.userId, r) });
      return { ok: true };
    }],
    ['POST', /^\/webhooks\/instagram\/([\w-]+)$/, (b, [merchantId]) => {
      for (const m of parseInstagram(b)) for (const r of convo.handle({ channel: 'instagram', merchantId, ...m }).replies) outbox.push({ channel: 'instagram', payload: toInstagram(m.userId, r) });
      return { ok: true };
    }],
    // Telephony posts the caller id and the speech transcript.
    ['POST', /^\/webhooks\/voice\/([\w-]+)$/, (b, [merchantId]) => {
      const res = convo.handle({ channel: 'voice', merchantId, userId: b.From, phone: b.From, text: b.SpeechResult || 'hello' });
      return { __xml: toSpeech(res.replies, convo.session('voice', b.From).lang) };
    }],
    // Payment provider callback. Production: verify the provider signature first.
    ['POST', /^\/webhooks\/payments$/, (b) => {
      const p = commerce.store.payments.get(b.paymentId);
      if (!p) throw new CommerceError('payment_not_found', 'Unknown payment');
      const co = commerce.store.checkouts.get(p.checkoutId);
      const sess = [...commerce.store.sessions.values()].find((s) => s.checkoutId === co.id);
      if (sess) {
        const r = convo.paymentUpdate(sess.channel, sess.userId, b.outcome);
        for (const reply of r.replies) outbox.push({ channel: sess.channel, payload: sess.channel === 'instagram' ? toInstagram(sess.userId, reply) : toWhatsApp(sess.userId, reply) });
      } else commerce.onPaymentEvent(b.paymentId, b.outcome);
      return { ok: true, checkout: commerce.getCheckout(co.id) };
    }],
  ];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, baseUrl);
    const body = req.method === 'POST' ? await readJson(req) : {};

    if (url.pathname === '/mcp') {
      // Stateless Streamable HTTP: a fresh MCP server per request, shared commerce state.
      const mcp = createMcpServer(commerce);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => { transport.close(); mcp.close(); });
      await mcp.connect(transport);
      return transport.handleRequest(req, res, body);
    }

    for (const [method, re, fn] of routes) {
      const m = req.method === method && url.pathname.match(re);
      if (!m) continue;
      try {
        const out = await fn(body, m.slice(1), url.searchParams);
        if (out?.__xml) { res.writeHead(200, { 'content-type': 'text/xml' }); return res.end(out.__xml); }
        return json(res, 200, out);
      } catch (e) {
        if (e instanceof CommerceError) return json(res, 400, { error: e.code, message: e.message, details: e.details });
        console.error(e);
        return json(res, 500, { error: 'internal' });
      }
    }
    json(res, 404, { error: 'not_found' });
  });

  return { server, commerce, convo, outbox };
}

// Discovery manifest. Loosely modelled on the agentic commerce discovery ideas
// (UCP /.well-known profiles, ACP checkout endpoints): an agent that lands on a
// merchant domain can learn what it can do, how to pay, and the rules.
export function manifest(commerce, baseUrl) {
  return {
    name: 'agent-checkout-demo',
    version: '0.1.0',
    description: 'Sample agent checkout: discovery, cart, consent, local payments, order tracking across MCP, WhatsApp, Instagram and voice.',
    mcp: { transport: 'streamable-http', url: `${baseUrl}/mcp` },
    capabilities: ['catalog.search', 'cart', 'checkout', 'buyer_consent', 'order.status', 'order.add_on', 'booking.reschedule', 'reorder.mandate', 'human_handoff'],
    payments: ['card', 'mobile_money', 'wallet', 'bank_transfer', 'pay_on_delivery'],
    consent: { required: true, bindsToExactAmount: true, standingMandates: 'merchant opt-in, buyer-set cap' },
    merchants: commerce.listMerchants().map((m) => ({ id: m.id, name: m.name, currency: m.currency, paymentMethods: m.paymentMethods, channels: m.channels, agentPolicy: commerce.getMerchant(m.id).agentPolicy })),
    rest: `${baseUrl}/api`,
  };
}

function readJson(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => (d += c));
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch { resolve({}); } });
  });
}
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj, null, 2)); };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const { server } = createApp({ baseUrl: `http://localhost:${port}` });
  server.listen(port, () => console.log(`agent-checkout-demo on http://localhost:${port}  (manifest: /.well-known/agent-commerce.json, MCP: /mcp)`));
}
