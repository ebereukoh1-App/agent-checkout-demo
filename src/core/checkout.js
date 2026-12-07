import { CommerceError, audit, newId } from './store.js';
import { getCartRaw, summarise, addToCart } from './cart.js';
import { requestConfirmation, recordConfirmation } from './consent.js';
import { startPayment, settlePayment, parseMethod } from './payments/index.js';
import { findVariant } from './catalog.js';

// Checkout lifecycle:
//   open -> awaiting_confirmation -> awaiting_payment -> paid -> fulfilled
//                         \-> declined            \-> payment_failed (retry allowed)
export function createCheckout(store, cartId, { paymentMethod, buyer = {} }) {
  const cart = getCartRaw(store, cartId);
  if (!cart.lines.length) throw new CommerceError('empty_cart', 'Add something to the cart first');
  const m = store.merchants.get(cart.merchantId);
  parseMethod(paymentMethod);
  if (!m.paymentMethods.includes(paymentMethod) && !m.paymentMethods.includes(paymentMethod.split(':')[0])) {
    throw new CommerceError('method_not_offered', `${m.name} accepts: ${m.paymentMethods.join(', ')}`);
  }
  const s = summarise(store, cart);
  const amountDue = m.depositPercent ? round((s.total * m.depositPercent) / 100) : s.total;
  const co = { id: newId('co'), cartId, merchantId: m.id, merchant: m.name, currency: m.currency, lines: s.lines, fulfilment: s.fulfilment, subtotal: s.subtotal, delivery: s.delivery, total: s.total, amountDue, paymentMethod, buyer, status: 'open', channel: cart.channel };
  store.checkouts.set(co.id, co);
  const consent = requestConfirmation(store, co);
  co.status = 'awaiting_confirmation';
  audit(store, 'checkout.created', { checkoutId: co.id, total: co.total, amountDue });
  return { checkout: view(co), confirmationPrompt: consent.summary };
}

export function confirmCheckout(store, checkoutId, buyerReply) {
  const co = getCheckoutRaw(store, checkoutId);
  if (co.status !== 'awaiting_confirmation') throw new CommerceError('bad_state', `Checkout is ${co.status}`);
  const ok = recordConfirmation(store, co, buyerReply);
  if (!ok) {
    co.status = 'declined';
    return { checkout: view(co), message: 'No problem, nothing was charged. Want to change anything?' };
  }
  const payment = startPayment(store, co, { phone: co.buyer.phone });
  co.paymentId = payment.id;
  co.status = payment.status === 'succeeded' ? 'paid' : 'awaiting_payment';
  if (co.status === 'paid') placeOrder(store, co);
  return { checkout: view(co), payment: { id: payment.id, status: payment.status, nextAction: payment.nextAction } };
}

// Called by the payment webhook.
export function onPaymentEvent(store, paymentId, outcome) {
  const p = settlePayment(store, paymentId, { outcome });
  const co = getCheckoutRaw(store, p.checkoutId);
  if (p.status === 'succeeded' && co.status === 'awaiting_payment') {
    co.status = 'paid';
    placeOrder(store, co);
  } else if (p.status !== 'succeeded' && p.status !== 'pending') {
    co.status = 'payment_failed';
  }
  return view(co);
}

// Retry with the same or a different method, without rebuilding the cart.
export function retryPayment(store, checkoutId, { paymentMethod } = {}) {
  const co = getCheckoutRaw(store, checkoutId);
  if (co.status !== 'payment_failed') throw new CommerceError('bad_state', 'Only failed payments can be retried');
  if (paymentMethod) co.paymentMethod = paymentMethod;
  const payment = startPayment(store, co, { phone: co.buyer.phone });
  co.paymentId = payment.id;
  co.status = payment.status === 'succeeded' ? 'paid' : 'awaiting_payment';
  if (co.status === 'paid') placeOrder(store, co);
  return { checkout: view(co), payment: { id: payment.id, status: payment.status, nextAction: payment.nextAction } };
}

function placeOrder(store, co) {
  for (const l of co.lines) findVariant(store, l.variantId).variant.stock -= l.quantity;
  const m = store.merchants.get(co.merchantId);
  const order = {
    id: newId('ord'), checkoutId: co.id, merchantId: co.merchantId, channel: co.channel, buyer: co.buyer,
    lines: co.lines.map((l) => ({ ...l })), total: co.total, paid: co.amountDue, currency: co.currency,
    status: 'confirmed', placedAt: Date.now(),
    openUntil: m.openOrderWindowMinutes ? Date.now() + m.openOrderWindowMinutes * 60000 : null,
    timeline: [{ at: new Date().toISOString(), status: 'confirmed' }],
  };
  store.orders.set(order.id, order);
  co.orderId = order.id;
  audit(store, 'order.placed', { orderId: order.id, checkoutId: co.id, channel: co.channel });
  if (co.parentOrderId) return mergeAddOn(store, co.id);
  return order;
}

// Restaurants: "can you add a juice to that?" after the order is placed.
// Instead of forcing a second full checkout, items are appended to the open
// order and only the difference is charged, with fresh buyer consent.
export function addToOpenOrder(store, orderId, { variantId, quantity = 1, note }) {
  const order = getOrder(store, orderId);
  if (!order.openUntil || Date.now() > order.openUntil) throw new CommerceError('order_closed', 'This order can no longer be changed; start a new one');
  const cart = { id: newId('cart'), merchantId: order.merchantId, channel: order.channel, buyerRef: order.buyer?.ref, lines: [], fulfilment: { type: 'pickup', location: 'add-on' } };
  store.carts.set(cart.id, cart);
  addToCart(store, cart.id, { variantId, quantity, note });
  const extra = summarise(store, cart);
  const co = { id: newId('co'), cartId: cart.id, merchantId: order.merchantId, merchant: extra.merchant, currency: extra.currency, lines: extra.lines, fulfilment: { type: 'add-on', parentOrder: order.id }, subtotal: extra.subtotal, delivery: 0, total: extra.subtotal, amountDue: extra.subtotal, paymentMethod: store.checkouts.get(order.checkoutId).paymentMethod, buyer: order.buyer, status: 'open', channel: order.channel, parentOrderId: order.id };
  store.checkouts.set(co.id, co);
  const consent = requestConfirmation(store, co);
  co.status = 'awaiting_confirmation';
  audit(store, 'order.addon_requested', { orderId, checkoutId: co.id });
  return { checkout: view(co), confirmationPrompt: `Add to your open order: ${consent.summary}` };
}

export function mergeAddOn(store, checkoutId) {
  const co = getCheckoutRaw(store, checkoutId);
  if (!co.parentOrderId || co.status !== 'paid') return null;
  const parent = getOrder(store, co.parentOrderId);
  const addon = store.orders.get(co.orderId);
  parent.lines.push(...addon.lines);
  parent.total = round(parent.total + addon.total);
  parent.paid = round(parent.paid + addon.paid);
  parent.timeline.push({ at: new Date().toISOString(), status: 'items_added' });
  store.orders.delete(addon.id);
  co.orderId = parent.id;
  return parent;
}

export function advanceOrder(store, orderId, status) {
  const o = getOrder(store, orderId);
  o.status = status;
  o.timeline.push({ at: new Date().toISOString(), status });
  audit(store, 'order.status', { orderId, status });
  return o;
}

export function getOrder(store, orderId) {
  const o = store.orders.get(orderId);
  if (!o) throw new CommerceError('order_not_found', `No order ${orderId}`);
  return o;
}

export function getCheckout(store, id) {
  return view(getCheckoutRaw(store, id));
}

function getCheckoutRaw(store, id) {
  const co = store.checkouts.get(id);
  if (!co) throw new CommerceError('checkout_not_found', `No checkout ${id}`);
  return co;
}

const view = (co) => ({ id: co.id, status: co.status, merchant: co.merchant, currency: co.currency, lines: co.lines, fulfilment: co.fulfilment, total: co.total, amountDue: co.amountDue, paymentMethod: co.paymentMethod, orderId: co.orderId || null, parentOrderId: co.parentOrderId || null });
const round = (n) => Math.round(n * 100) / 100;

// Services: move a booking to another slot by text ("can we do 2pm instead?").
// Same service, same price: no new payment, the deposit carries over.
export function rescheduleBooking(store, orderId, { newVariantId }) {
  const o = getOrder(store, orderId);
  const m = store.merchants.get(o.merchantId);
  if (m.type !== 'services') throw new CommerceError('not_a_booking', 'Only bookings can be rescheduled');
  const line = o.lines[0];
  const { product, variant } = findVariant(store, newVariantId);
  if (product.id !== line.productId) throw new CommerceError('different_service', 'Pick a slot for the same service');
  if (variant.stock < 1) throw new CommerceError('out_of_stock', `${variant.option} is taken`);
  if (variant.price !== line.unitPrice) throw new CommerceError('price_change', 'That slot is priced differently; start a new booking');
  findVariant(store, line.variantId).variant.stock += 1;
  variant.stock -= 1;
  const from = line.option;
  Object.assign(line, { variantId: variant.id, option: variant.option });
  o.timeline.push({ at: new Date().toISOString(), status: 'rescheduled', from, to: variant.option });
  audit(store, 'booking.rescheduled', { orderId, from, to: variant.option });
  return o;
}

// Repeat purchase: "same as last time". If the merchant allows autonomous
// reorders AND the buyer has given a standing mandate (a cap they set once),
// the agent may confirm on their behalf within that cap. Otherwise it is a
// normal checkout that waits for an explicit YES.
export function reorder(store, orderId, { mandate } = {}) {
  const prev = getOrder(store, orderId);
  const m = store.merchants.get(prev.merchantId);
  const prevCo = store.checkouts.get(prev.checkoutId);
  const cart = { id: newId('cart'), merchantId: prev.merchantId, channel: prev.channel, buyerRef: prev.buyer?.ref, lines: [], fulfilment: { ...prevCo.fulfilment }, createdAt: Date.now() };
  store.carts.set(cart.id, cart);
  for (const l of prev.lines) addToCart(store, cart.id, { variantId: l.variantId, quantity: l.quantity, note: l.note });
  const res = createCheckout(store, cart.id, { paymentMethod: prevCo.paymentMethod, buyer: prev.buyer });
  const amount = res.checkout.amountDue;
  if (m.agentPolicy.allowAutonomousReorder && mandate && amount <= mandate.maxAmount && mandate.merchantId === m.id) {
    audit(store, 'consent.mandate_used', { checkoutId: res.checkout.id, cap: mandate.maxAmount, amount });
    return { ...confirmCheckout(store, res.checkout.id, 'yes (standing mandate)'), autonomous: true };
  }
  return { ...res, autonomous: false };
}
