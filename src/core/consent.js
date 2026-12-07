import { CommerceError, audit, newId } from './store.js';
import { methodLabel } from './payments/index.js';

// Buyer consent is the line between "an agent helped me shop" and "an agent
// spent my money". Before any payment:
//   1. the agent must show the buyer an exact summary (items, total, method),
//   2. the buyer must explicitly confirm it in their own words,
//   3. the confirmation is bound to that exact total, so a changed cart
//      invalidates it.
// The merchant's agentPolicy adds a hard ceiling on what an agent may charge.
const YES = /^(yes|y|confirm|confirmed|go ahead|pay|ndio|eeh|bẹẹni|ee|yebo|okay|ok|sure)\b/i;

export function requestConfirmation(store, checkout) {
  const m = store.merchants.get(checkout.merchantId);
  if (checkout.amountDue > m.agentPolicy.maxOrderValue) {
    throw new CommerceError('over_agent_limit', `Agent orders at ${m.name} are capped at ${m.currency} ${m.agentPolicy.maxOrderValue}. Hand off to a person or the merchant's own checkout.`);
  }
  const consent = { id: newId('consent'), checkoutId: checkout.id, amount: checkout.amountDue, currency: checkout.currency, status: 'pending', summary: summaryText(checkout) };
  checkout.consent = consent;
  audit(store, 'consent.requested', { checkoutId: checkout.id, amount: consent.amount });
  return consent;
}

export function recordConfirmation(store, checkout, buyerReply) {
  const c = checkout.consent;
  if (!c) throw new CommerceError('no_consent_request', 'Show the buyer a summary first');
  if (c.amount !== checkout.amountDue) {
    c.status = 'stale';
    throw new CommerceError('consent_stale', 'The cart changed after the buyer confirmed. Show the new summary.');
  }
  if (!YES.test(String(buyerReply || '').trim())) {
    c.status = 'declined';
    audit(store, 'consent.declined', { checkoutId: checkout.id });
    return false;
  }
  c.status = 'confirmed';
  c.confirmedAt = new Date().toISOString();
  c.buyerWords = String(buyerReply).slice(0, 120);
  audit(store, 'consent.confirmed', { checkoutId: checkout.id, words: c.buyerWords });
  return true;
}

export function summaryText(co) {
  const items = co.lines.map((l) => `${l.quantity} x ${l.title} (${l.option})${l.note ? ` [${l.note}]` : ''}`).join(', ');
  const how = co.fulfilment.type === 'pickup' ? `pickup at ${co.fulfilment.location}` : co.fulfilment.type === 'add-on' ? 'same delivery as your order' : 'delivery';
  const deposit = co.amountDue < co.total ? ` Deposit now: ${co.currency} ${co.amountDue}, balance ${co.currency} ${round(co.total - co.amountDue)} on the day.` : '';
  return `${co.merchant}: ${items}. ${how}. Total ${co.currency} ${co.total}.${deposit} Pay with ${methodLabel(co.paymentMethod)}. Reply YES to confirm.`;
}

const round = (n) => Math.round(n * 100) / 100;
