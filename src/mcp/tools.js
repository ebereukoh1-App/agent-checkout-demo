// MCP server: the same commerce core, exposed as tools any MCP client can use
// (Claude, ChatGPT apps, Copilot, Gemini, Cursor, a merchant's own assistant).
//
// Design rules for every tool:
//  - The agent works THROUGH the merchant's rules, never around them: prices,
//    stock, delivery fees, agent spend caps and consent come from the core.
//  - Each result carries `structuredContent.card`: a small UI-ready object
//    (product list, cart, confirmation, receipt) so a client can render the
//    card the task needs instead of another paragraph.
//  - Text replies are short: what happened and what the buyer can do next.
//  - Nothing moves money without an explicit buyer confirmation (or a standing
//    mandate the buyer set), and every step lands in the audit log.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { CommerceError } from '../core/store.js';

export function createMcpServer(commerce) {
  const server = new McpServer({ name: 'agent-checkout-demo', version: '0.1.0' });

  const tool = (name, title, description, shape, fn) =>
    server.registerTool(name, { title, description, inputSchema: shape }, async (args) => {
      try {
        const { text, card, data } = await fn(args);
        return { content: [{ type: 'text', text }], structuredContent: { card, data } };
      } catch (e) {
        if (e instanceof CommerceError) return { isError: true, content: [{ type: 'text', text: `${e.code}: ${e.message}` }], structuredContent: { error: { code: e.code, message: e.message, details: e.details } } };
        throw e;
      }
    });

  tool('list_merchants', 'List merchants', 'Merchants this server can sell for, with currency, payment methods and channels.', {}, () => {
    const ms = commerce.listMerchants();
    return { text: ms.map((m) => `${m.name} (${m.id}, ${m.type}, ${m.currency})`).join('\n'), card: { type: 'merchant_list', merchants: ms }, data: ms };
  });

  tool('search_products', 'Search products', 'Find products by keyword at one merchant. Only in-stock items are returned by default.', {
    merchantId: z.string(), query: z.string().default(''), maxPrice: z.number().optional(), limit: z.number().int().min(1).max(10).default(5),
  }, (a) => {
    const r = commerce.searchProducts(a);
    return { text: r.length ? r.map((p) => `${p.title} (${p.id}): ${p.variants.map((v) => `${v.option} ${p.currency} ${v.price}${v.inStock ? '' : ' sold out'} [${v.id}]`).join('; ')}`).join('\n') : 'No matches.', card: { type: 'product_list', items: r }, data: r };
  });

  tool('get_product', 'Get product', 'Full details and variants for one product.', { productId: z.string() }, ({ productId }) => {
    const p = commerce.getProduct(productId);
    return { text: `${p.title}: ${p.description}`, card: { type: 'product', product: p }, data: p };
  });

  tool('create_cart', 'Create cart', 'Start a cart at one merchant. Carts hold one merchant only.', {
    merchantId: z.string(), buyerRef: z.string().optional(),
  }, (a) => {
    const c = commerce.createCart({ ...a, channel: 'mcp' });
    return { text: `Cart ${c.id} created at ${c.merchant}.`, card: cartCard(c), data: c };
  });

  tool('add_to_cart', 'Add to cart', 'Add a variant to the cart. Stock is checked. Use note for modifiers (e.g. "no onions").', {
    cartId: z.string(), variantId: z.string(), quantity: z.number().int().min(1).default(1), note: z.string().max(80).optional(),
  }, ({ cartId, ...a }) => {
    const c = commerce.addToCart(cartId, a);
    return { text: `Cart total ${c.currency} ${c.total}.${c.freeDeliveryGap ? ` ${c.currency} ${c.freeDeliveryGap} more for free delivery.` : ''}`, card: cartCard(c), data: c };
  });

  tool('update_cart', 'Update cart line', 'Change quantity of a line; 0 removes it.', {
    cartId: z.string(), variantId: z.string(), quantity: z.number().int().min(0),
  }, ({ cartId, ...a }) => {
    const c = commerce.updateLine(cartId, a);
    return { text: `Cart total ${c.currency} ${c.total}.`, card: cartCard(c), data: c };
  });

  tool('set_fulfilment', 'Delivery or pickup', 'Choose delivery (with address) or pickup at one of the merchant locations.', {
    cartId: z.string(), type: z.enum(['delivery', 'pickup']), location: z.string().optional(), address: z.string().optional(),
  }, ({ cartId, ...a }) => {
    const c = commerce.setFulfilment(cartId, a);
    return { text: `${a.type === 'pickup' ? `Pickup at ${a.location}` : 'Delivery'}. Total ${c.currency} ${c.total}.`, card: cartCard(c), data: c };
  });

  tool('create_checkout', 'Create checkout', 'Lock the cart into a checkout and get the exact summary to show the buyer. Does NOT charge anything. Show confirmationPrompt to the buyer word for word.', {
    cartId: z.string(), paymentMethod: z.string().describe('One of the merchant paymentMethods, e.g. mobile_money:mpesa, card, wallet:shop_pay, pay_on_delivery'),
    buyerPhone: z.string().optional().describe('Needed for mobile money; the prompt goes to this phone'),
  }, ({ cartId, paymentMethod, buyerPhone }) => {
    const r = commerce.createCheckout(cartId, { paymentMethod, buyer: { phone: buyerPhone } });
    return { text: r.confirmationPrompt, card: { type: 'confirmation', checkoutId: r.checkout.id, summary: r.confirmationPrompt, total: r.checkout.total, amountDue: r.checkout.amountDue, currency: r.checkout.currency }, data: r };
  });

  tool('confirm_with_buyer', 'Record buyer confirmation', "Pass the buyer's own reply to the summary, verbatim. Only an explicit yes starts payment. Never invent or paraphrase the buyer's answer.", {
    checkoutId: z.string(), buyerReply: z.string(),
  }, ({ checkoutId, buyerReply }) => {
    const r = commerce.confirmCheckout(checkoutId, buyerReply);
    if (r.checkout.status === 'declined') return { text: r.message, card: { type: 'declined', checkoutId }, data: r };
    return { text: r.payment.nextAction.note, card: paymentCard(r), data: r };
  });

  tool('payment_status', 'Payment and order status', 'Check a checkout: payment state and order id once paid.', { checkoutId: z.string() }, ({ checkoutId }) => {
    const co = commerce.getCheckout(checkoutId);
    return { text: `Checkout ${co.status}${co.orderId ? `, order ${co.orderId}` : ''}.`, card: co.orderId ? receiptCard(commerce.getOrder(co.orderId)) : { type: 'checkout', checkout: co }, data: co };
  });

  tool('retry_payment', 'Retry payment', 'After a failed or expired payment, try again, optionally with another method. The cart is kept.', {
    checkoutId: z.string(), paymentMethod: z.string().optional(),
  }, ({ checkoutId, paymentMethod }) => {
    const r = commerce.retryPayment(checkoutId, { paymentMethod });
    return { text: r.payment.nextAction.note, card: paymentCard(r), data: r };
  });

  tool('get_order', 'Get order', 'Order status and timeline.', { orderId: z.string() }, ({ orderId }) => {
    const o = commerce.getOrder(orderId);
    return { text: `Order ${o.id}: ${o.status}.`, card: receiptCard(o), data: o };
  });

  tool('add_to_open_order', 'Add to an open order', 'Restaurants: add an item to an order placed in the last few minutes. Returns a new confirmation for the extra amount only.', {
    orderId: z.string(), variantId: z.string(), quantity: z.number().int().min(1).default(1), note: z.string().optional(),
  }, ({ orderId, ...a }) => {
    const r = commerce.addToOpenOrder(orderId, a);
    return { text: r.confirmationPrompt, card: { type: 'confirmation', checkoutId: r.checkout.id, summary: r.confirmationPrompt, amountDue: r.checkout.amountDue, currency: r.checkout.currency }, data: r };
  });

  tool('reschedule_booking', 'Reschedule booking', 'Services: move a booking to another free slot of the same service. No new charge.', {
    orderId: z.string(), newVariantId: z.string(),
  }, ({ orderId, newVariantId }) => {
    const o = commerce.rescheduleBooking(orderId, { newVariantId });
    return { text: `Moved to ${o.lines[0].option}. Your deposit carries over.`, card: receiptCard(o), data: o };
  });

  tool('reorder', 'Reorder', 'Repeat a past order. Charges without asking only if the merchant allows it AND the buyer set a standing mandate covering the amount; otherwise returns a confirmation to show the buyer.', {
    orderId: z.string(), mandateMaxAmount: z.number().optional(), mandateMerchantId: z.string().optional(),
  }, ({ orderId, mandateMaxAmount, mandateMerchantId }) => {
    const mandate = mandateMaxAmount ? { maxAmount: mandateMaxAmount, merchantId: mandateMerchantId } : undefined;
    const r = commerce.reorder(orderId, { mandate });
    if (r.autonomous) return { text: `Reordered within your standing limit. ${r.payment.nextAction.note}`, card: paymentCard(r), data: r };
    return { text: r.confirmationPrompt, card: { type: 'confirmation', checkoutId: r.checkout.id, summary: r.confirmationPrompt, amountDue: r.checkout.amountDue, currency: r.checkout.currency }, data: r };
  });

  tool('talk_to_human', 'Talk to a person', 'Hand the buyer to the merchant team. Use when the buyer asks, is upset, or the request is outside policy.', {
    merchantId: z.string(), reason: z.string(),
  }, ({ merchantId, reason }) => {
    const m = commerce.getMerchant(merchantId);
    commerce.store.audit.push({ at: new Date().toISOString(), event: 'handoff.requested', merchantId, reason });
    return { text: `The ${m.name} team is on WhatsApp ${m.humanHandoff.whatsapp} (${m.humanHandoff.hours}).`, card: { type: 'handoff', whatsapp: m.humanHandoff.whatsapp, hours: m.humanHandoff.hours }, data: m.humanHandoff };
  });

  // Merchant policy as a readable resource, so a client can show the rules
  // before the buyer starts.
  server.registerResource('merchant-policies', 'policy://merchants', { title: 'Merchant agent policies', mimeType: 'application/json' }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(commerce.listMerchants().map((m) => ({ ...m, agentPolicy: commerce.getMerchant(m.id).agentPolicy, humanHandoff: commerce.getMerchant(m.id).humanHandoff })), null, 2) }],
  }));

  return server;
}

const cartCard = (c) => ({ type: 'cart', cartId: c.id, merchant: c.merchant, currency: c.currency, lines: c.lines.map((l) => ({ title: l.title, option: l.option, quantity: l.quantity, lineTotal: l.lineTotal, note: l.note })), delivery: c.delivery, total: c.total });
const paymentCard = (r) => ({ type: 'payment', checkoutId: r.checkout.id, status: r.payment.status, action: r.payment.nextAction, orderId: r.checkout.orderId });
const receiptCard = (o) => ({ type: 'receipt', orderId: o.id, status: o.status, currency: o.currency, total: o.total, paid: o.paid, lines: o.lines.map((l) => ({ title: l.title, option: l.option, quantity: l.quantity })), timeline: o.timeline });
