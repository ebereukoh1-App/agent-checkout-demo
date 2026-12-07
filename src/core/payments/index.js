import { CommerceError, audit, newId } from '../store.js';

// Payment providers behind one interface. All are simulated: no real money,
// no real provider APIs. Each one documents what the production integration
// would do, so swapping in a real provider is a contained change.
//
//   start(payment, ctx)  -> { status, nextAction }   kick off the payment
//   settle(payment, ev)  -> status                   provider callback / webhook
//
// Statuses: pending -> succeeded | failed | expired
export const providers = {
  // Card: in production, a PSP hosted field or network token for agents
  // (agentic tokens issued to the buyer's agent, scoped to this merchant and amount).
  card: {
    label: 'Card',
    start: (p) => ({ status: 'pending', nextAction: { type: 'card_authentication', url: `https://pay.example.test/3ds/${p.id}`, note: 'Buyer completes 3-D Secure on their own device. The agent never sees card numbers.' } }),
  },
  // Mobile money (M-Pesa STK push, MTN MoMo, OPay): the dominant way to pay
  // online across East and West Africa, and the gap most commerce platforms leave
  // to third-party gateways. The buyer approves on their own phone with a PIN,
  // which keeps the human in control even when an agent built the order.
  mobile_money: {
    label: 'Mobile money',
    start: (p, ctx) => {
      if (!/^\+?\d{9,15}$/.test(ctx.phone || '')) throw new CommerceError('phone_required', 'Mobile money needs the buyer phone number, e.g. +2547XXXXXXXX');
      return { status: 'pending', nextAction: { type: 'approve_on_phone', wallet: p.wallet, phone: mask(ctx.phone), note: `An ${walletLabel(p.wallet)} prompt was sent to ${mask(ctx.phone)}. The buyer enters their PIN to approve ${p.currency} ${p.amount}.` } };
    },
  },
  bank_transfer: {
    label: 'Bank transfer',
    start: (p) => ({ status: 'pending', nextAction: { type: 'transfer', account: 'Virtual account 9900000000 (sample)', reference: p.id, note: 'Single-use virtual account; settles automatically when the exact amount arrives.' } }),
  },
  // Wallet handoff: the agent passes the buyer to a wallet they already trust
  // (for example a platform wallet like Shop Pay) to finish the payment.
  wallet: {
    label: 'Wallet',
    start: (p) => ({ status: 'pending', nextAction: { type: 'wallet_handoff', url: `https://wallet.example.test/checkout/${p.id}`, note: 'Buyer completes payment in their saved wallet; the agent receives the result only.' } }),
  },
  pay_on_delivery: {
    label: 'Pay on delivery',
    start: () => ({ status: 'succeeded', nextAction: { type: 'none', note: 'Order confirmed; rider collects payment by mobile money or cash on delivery.' } }),
  },
};

export function parseMethod(method) {
  const [type, wallet] = String(method).split(':');
  if (!providers[type]) throw new CommerceError('unsupported_method', `Unknown payment method ${method}`);
  return { type, wallet };
}

export function startPayment(store, checkout, ctx = {}) {
  const { type, wallet } = parseMethod(checkout.paymentMethod);
  const payment = { id: newId('pay'), checkoutId: checkout.id, type, wallet, amount: checkout.amountDue, currency: checkout.currency, status: 'created', createdAt: Date.now() };
  const res = providers[type].start(payment, ctx);
  payment.status = res.status;
  payment.nextAction = res.nextAction;
  store.payments.set(payment.id, payment);
  audit(store, 'payment.started', { paymentId: payment.id, type, wallet, amount: payment.amount });
  return payment;
}

// Webhook from the provider (or the simulator). Idempotent: replays are ignored.
export function settlePayment(store, paymentId, { outcome }) {
  const p = store.payments.get(paymentId);
  if (!p) throw new CommerceError('payment_not_found', `No payment ${paymentId}`);
  if (p.status !== 'pending') return p;
  p.status = outcome === 'success' ? 'succeeded' : outcome === 'timeout' ? 'expired' : 'failed';
  p.settledAt = Date.now();
  audit(store, `payment.${p.status}`, { paymentId });
  return p;
}

const WALLETS = { mpesa: 'M-Pesa', mtn: 'MTN MoMo', airtel: 'Airtel Money', opay: 'OPay', shop_pay: 'Shop Pay' };
export const walletLabel = (w) => WALLETS[w] || w;
export function methodLabel(pm) {
  const [type, wallet] = String(pm).split(':');
  if (type === 'mobile_money' || type === 'wallet') return walletLabel(wallet);
  return { card: 'Card', pay_on_delivery: 'Cash on delivery', bank_transfer: 'Bank transfer' }[type] || type;
}
const mask = (phone) => phone.replace(/\d(?=\d{3})/g, '•');
