import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCommerce } from '../src/core/index.js';
import { CommerceError } from '../src/core/store.js';

const fresh = () => createCommerce();
const cartWith = (c, merchantId, variantId, quantity = 1) => {
  const cart = c.createCart({ merchantId, channel: 'test' });
  c.addToCart(cart.id, { variantId, quantity });
  return cart.id;
};
const code = (fn, expected) => assert.throws(fn, (e) => e instanceof CommerceError && e.code === expected);

test('search only returns in-stock variants by default and never another merchant', () => {
  const c = fresh();
  const r = c.searchProducts({ merchantId: 'm_kilele', query: 'shoe' });
  assert.equal(r.length, 1);
  assert.ok(r.every((p) => p.merchantId === 'm_kilele'));
});

test('stock and single-merchant rules hold in the cart', () => {
  const c = fresh();
  const id = c.createCart({ merchantId: 'm_kilele', channel: 'test' }).id;
  code(() => c.addToCart(id, { variantId: 'v_trail_44' }), 'out_of_stock');
  code(() => c.addToCart(id, { variantId: 'v_jollof' }), 'wrong_merchant');
});

test('delivery fee and free-delivery threshold come from the merchant', () => {
  const c = fresh();
  const small = c.getCart(cartWith(c, 'm_kilele', 'v_lamp'));
  assert.equal(small.delivery, 350);
  const big = c.getCart(cartWith(c, 'm_kilele', 'v_shell_m', 2));
  assert.equal(big.delivery, 0);
});

test('nothing is charged without an explicit yes', () => {
  const c = fresh();
  const { checkout } = c.createCheckout(cartWith(c, 'm_kilele', 'v_lamp'), { paymentMethod: 'card' });
  assert.equal(checkout.status, 'awaiting_confirmation');
  assert.equal(c.store.payments.size, 0);
  const r = c.confirmCheckout(checkout.id, 'hmm maybe later');
  assert.equal(r.checkout.status, 'declined');
  assert.equal(c.store.payments.size, 0);
});

test('Swahili and Yoruba yes count as consent', () => {
  for (const word of ['ndio', 'bẹẹni']) {
    const c = fresh();
    const { checkout } = c.createCheckout(cartWith(c, 'm_kilele', 'v_lamp'), { paymentMethod: 'card' });
    assert.equal(c.confirmCheckout(checkout.id, word).checkout.status, 'awaiting_payment');
  }
});

test('consent is bound to the exact amount', () => {
  const c = fresh();
  const cartId = cartWith(c, 'm_kilele', 'v_lamp');
  const { checkout } = c.createCheckout(cartId, { paymentMethod: 'card' });
  c.store.checkouts.get(checkout.id).amountDue += 1; // cart changed underneath
  code(() => c.confirmCheckout(checkout.id, 'yes'), 'consent_stale');
});

test('agent orders above the merchant cap are refused', () => {
  const c = fresh();
  code(() => c.createCheckout(cartWith(c, 'm_ada', 'v_jollof', 20), { paymentMethod: 'card' }), 'over_agent_limit');
});

test('payment methods must be ones the merchant offers', () => {
  const c = fresh();
  code(() => c.createCheckout(cartWith(c, 'm_ada', 'v_egusi'), { paymentMethod: 'mobile_money:mpesa' }), 'method_not_offered');
});

test('mobile money needs a phone, then pays via webhook exactly once', () => {
  const c = fresh();
  const cartId = cartWith(c, 'm_kilele', 'v_lamp');
  const a = c.createCheckout(cartId, { paymentMethod: 'mobile_money:mpesa' });
  code(() => c.confirmCheckout(a.checkout.id, 'yes'), 'phone_required');

  const c2 = fresh();
  const b = c2.createCheckout(cartWith(c2, 'm_kilele', 'v_lamp'), { paymentMethod: 'mobile_money:mpesa', buyer: { phone: '+254712345678' } });
  const r = c2.confirmCheckout(b.checkout.id, 'yes');
  assert.equal(r.payment.nextAction.type, 'approve_on_phone');
  assert.ok(!r.payment.nextAction.note.includes('12345'), 'phone is masked');
  const stockBefore = c2.getProduct('p_headlamp').variants[0].stock;
  c2.onPaymentEvent(r.payment.id, 'success');
  c2.onPaymentEvent(r.payment.id, 'success'); // replayed webhook
  assert.equal(c2.getProduct('p_headlamp').variants[0].stock, stockBefore - 1);
  assert.equal(c2.store.orders.size, 1);
});

test('failed payment keeps the cart and can be retried with another method', () => {
  const c = fresh();
  const { checkout } = c.createCheckout(cartWith(c, 'm_kilele', 'v_lamp'), { paymentMethod: 'mobile_money:mpesa', buyer: { phone: '+254712345678' } });
  const r = c.confirmCheckout(checkout.id, 'yes');
  assert.equal(c.onPaymentEvent(r.payment.id, 'timeout').status, 'payment_failed');
  const retry = c.retryPayment(checkout.id, { paymentMethod: 'pay_on_delivery' });
  assert.equal(retry.checkout.status, 'paid');
});

test('services take a deposit and can be rescheduled without a new charge', () => {
  const c = fresh();
  const cartId = cartWith(c, 'm_glow', 'v_braids_sat10');
  c.setFulfilment(cartId, { type: 'pickup', location: 'Lekki studio' });
  const { checkout } = c.createCheckout(cartId, { paymentMethod: 'card' });
  assert.equal(checkout.amountDue, 13500);
  const r = c.confirmCheckout(checkout.id, 'yes');
  const co = c.onPaymentEvent(r.payment.id, 'success');
  const o = c.rescheduleBooking(co.orderId, { newVariantId: 'v_braids_sat14' });
  assert.equal(o.lines[0].option, 'Sat 14:00');
  assert.equal(c.getProduct('p_braids').variants.find((v) => v.id === 'v_braids_sat10').stock, 1, 'old slot freed');
  assert.equal(c.store.payments.size, 1);
});

test('restaurant add-on merges into the open order and closes after the window', () => {
  const c = fresh();
  const { checkout } = c.createCheckout(cartWith(c, 'm_mama_pika', 'v_pilau_reg'), { paymentMethod: 'pay_on_delivery' });
  const orderId = c.confirmCheckout(checkout.id, 'yes').checkout.orderId;
  const add = c.addToOpenOrder(orderId, { variantId: 'v_passion' });
  assert.equal(add.checkout.amountDue, 250);
  c.confirmCheckout(add.checkout.id, 'yes');
  const o = c.getOrder(orderId);
  assert.equal(o.lines.length, 2);
  assert.equal(c.store.orders.size, 1);
  o.openUntil = Date.now() - 1;
  code(() => c.addToOpenOrder(orderId, { variantId: 'v_chapati' }), 'order_closed');
});

test('standing mandates only work within the cap and where the merchant allows them', () => {
  const c = fresh();
  const { checkout } = c.createCheckout(cartWith(c, 'm_ada', 'v_egusi'), { paymentMethod: 'card' });
  const orderId = c.onPaymentEvent(c.confirmCheckout(checkout.id, 'yes').payment.id, 'success').orderId;
  assert.equal(c.reorder(orderId, { mandate: { maxAmount: 5, merchantId: 'm_ada' } }).autonomous, false, 'over cap');
  assert.equal(c.reorder(orderId, { mandate: { maxAmount: 50, merchantId: 'm_other' } }).autonomous, false, 'wrong merchant');
  assert.equal(c.reorder(orderId, { mandate: { maxAmount: 50, merchantId: 'm_ada' } }).autonomous, true);

  // Kilele does not allow autonomous reorders at all.
  const k = c.createCheckout(cartWith(c, 'm_kilele', 'v_lamp'), { paymentMethod: 'pay_on_delivery' });
  const kOrder = c.confirmCheckout(k.checkout.id, 'yes').checkout.orderId;
  assert.equal(c.reorder(kOrder, { mandate: { maxAmount: 99999, merchantId: 'm_kilele' } }).autonomous, false);
});

test('every money step is in the audit log', () => {
  const c = fresh();
  const { checkout } = c.createCheckout(cartWith(c, 'm_kilele', 'v_lamp'), { paymentMethod: 'pay_on_delivery' });
  c.confirmCheckout(checkout.id, 'yes');
  const events = c.store.audit.map((e) => e.event);
  for (const e of ['consent.requested', 'consent.confirmed', 'payment.started', 'order.placed']) assert.ok(events.includes(e), e);
});
