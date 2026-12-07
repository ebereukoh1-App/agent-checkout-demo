import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { createCommerce } from '../src/core/index.js';
import { createMcpServer } from '../src/mcp/tools.js';
import { createApp } from '../src/http/server.js';
import { MockShopifyAdapter } from '../src/adapters/commerce-platform.js';
import { readiness } from '../src/merchant/onboarding.js';

async function client() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(createCommerce()).connect(a);
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(b);
  return c;
}

test('MCP exposes the full checkout toolset', async () => {
  const c = await client();
  const names = (await c.listTools()).tools.map((t) => t.name);
  for (const n of ['search_products', 'create_checkout', 'confirm_with_buyer', 'add_to_open_order', 'reschedule_booking', 'reorder', 'talk_to_human']) assert.ok(names.includes(n), n);
  await c.close();
});

test('MCP tools return UI cards and structured errors', async () => {
  const c = await client();
  const cart = await c.callTool({ name: 'create_cart', arguments: { merchantId: 'm_kilele' } });
  assert.equal(cart.structuredContent.card.type, 'cart');
  const bad = await c.callTool({ name: 'add_to_cart', arguments: { cartId: cart.structuredContent.data.id, variantId: 'v_trail_44' } });
  assert.equal(bad.isError, true);
  assert.equal(bad.structuredContent.error.code, 'out_of_stock');
  await c.close();
});

const { server } = createApp();
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;
after(() => server.close());

test('discovery manifest advertises MCP, consent and payments', async () => {
  const m = await fetch(`${base}/.well-known/agent-commerce.json`).then((r) => r.json());
  assert.ok(m.mcp.url.endsWith('/mcp'));
  assert.equal(m.consent.required, true);
  assert.ok(m.payments.includes('mobile_money'));
});

test('MCP over Streamable HTTP answers tools/list', async () => {
  const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
  const body = await res.json();
  assert.ok(body.result.tools.length >= 10);
});

test('voice webhook returns speech XML', async () => {
  const xml = await fetch(`${base}/webhooks/voice/m_mama_pika`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ From: '+254700000123', SpeechResult: 'Habari' }) }).then((r) => r.text());
  assert.match(xml, /<Response><Say language="sw-KE">Karibu Mama Pika Kitchen/);
});

test('Shopify import skips drafts; readiness lists what is missing', () => {
  const products = new MockShopifyAdapter().importCatalog('m_kilele');
  assert.equal(products.length, 1);
  assert.equal(products[0].variants[1].stock, 0);
  const r = readiness(createCommerce(), 'm_kilele');
  assert.equal(r.ready, false);
  assert.ok(r.next.some((n) => n.includes('Sandbox order')));
});
