// Channel-agnostic shopping conversation.
//
// WhatsApp, Instagram DMs and phone calls all arrive here as plain text and
// leave as a list of replies. Each channel adapter only translates its own
// payload format. That keeps one source of truth for the buyer journey:
//
//   greet -> discover -> choose -> cart -> fulfilment -> payment method
//         -> confirm (explicit YES) -> pay (approve on phone) -> track -> add-on
//
// Intent detection is deliberately rule-based so the demo runs with no API keys.
// In production, put an LLM (Claude, GPT) in front of this to understand free
// text in any language, but keep these state rules as the guardrails: the model
// proposes, the state machine decides what money can move.
import { CommerceError } from '../core/store.js';
import { methodLabel } from '../core/payments/index.js';
export { methodLabel };

const GREETINGS = { sw: /\b(habari|mambo|jambo|niaje|sasa)\b/i, yo: /\b(bawo|e kaaro|e kaasan)\b/i, ig: /\b(ndewo|kedu)\b/i, ha: /\b(sannu|ina kwana)\b/i, rw: /\b(muraho|mwaramutse|amakuru)\b/i, en: /^(hi|hello|hey|good (morning|afternoon|evening))\b/i };
const T = {
  welcome: { en: (m) => `Welcome to ${m}! Tell me what you're looking for, or say "menu".`, sw: (m) => `Karibu ${m}! Unatafuta nini leo? Sema "menu" kuona bidhaa.`, yo: (m) => `Ẹ kú àbọ̀ sí ${m}! Kí ni ẹ ń wá?`, ig: (m) => `Nnọọ na ${m}! Gịnị ka ị na-achọ?`, ha: (m) => `Barka da zuwa ${m}! Me kuke nema?`, rw: (m) => `Murakaza neza kuri ${m}! Murashaka iki?` },
  confirmHint: { en: 'Reply YES to confirm or NO to change something.', sw: 'Jibu NDIO kuthibitisha au HAPANA kubadilisha.' },
};
const t = (key, lang, ...a) => { const l = T[key][lang] ? lang : 'en'; const v = T[key][l]; return { text: typeof v === 'function' ? v(...a) : v, lang: l }; };

export function createConversation(commerce) {
  const sessions = commerce.store.sessions;

  function session(channel, userId, merchantId) {
    const key = `${channel}:${userId}`;
    if (!sessions.has(key)) sessions.set(key, { key, channel, userId, merchantId, state: 'new', lang: 'en', results: [], cartId: null, checkoutId: null, lastOrderId: null, phone: null });
    const s = sessions.get(key);
    if (merchantId) s.merchantId = merchantId;
    return s;
  }

  function handle({ channel, userId, merchantId, text, phone }) {
    const s = session(channel, userId, merchantId);
    if (phone) s.phone = phone;
    const msg = String(text || '').trim();
    try {
      return { replies: route(s, msg), state: s.state };
    } catch (e) {
      if (e instanceof CommerceError) return { replies: [say(friendlyError(e))], state: s.state };
      throw e;
    }
  }

  function route(s, msg) {
    const m = commerce.getMerchant(s.merchantId);
    const lower = msg.toLowerCase();
    for (const [lang, re] of Object.entries(GREETINGS)) if (re.test(msg)) { s.lang = lang; if (s.state === 'new' || lower.split(/\s+/).length <= 2) { s.state = 'browsing'; return [sayT(t('welcome', s.lang, m.name))]; } }
    if (/\b(human|person|agent|someone|call me)\b/.test(lower)) return [say(`Connecting you to the ${m.name} team on WhatsApp ${m.humanHandoff.whatsapp} (${m.humanHandoff.hours}). Your cart is saved.`)];
    if (/\b(where|track|status)\b.*\b(order)\b|^track\b/.test(lower)) return track(s);

    // Restaurant add-on: "add a passion juice to my order" after paying.
    if (s.lastOrderId && /\badd\b.*\b(order)\b/.test(lower)) return addOn(s, lower.replace(/\badd\b|\bto my order\b|\bmy order\b|\ba\b/g, ' '));

    switch (s.state) {
      case 'awaiting_confirmation': return confirm(s, msg);
      case 'awaiting_payment': return [say('Waiting for your payment approval on your phone. Say "card" or "cash" to switch method, or "help" for a person.')];
      case 'choose_variant': {
        if (/^\d+$/.test(lower) || s.variantChoices.some((v) => lower.includes(v.option.toLowerCase()))) return chooseVariant(s, lower);
        const p = commerce.getProduct(s.pending.productId);
        const gone = p.variants.find((v) => !v.inStock && lower.includes(v.option.toLowerCase()));
        if (gone) return [list(`${gone.option} is sold out. Still available:`, s.variantChoices.map((v, i) => `${i + 1}. ${v.option}`))];
        break;
      }
      case 'choose_fulfilment': return chooseFulfilment(s, lower);
      case 'choose_payment': return choosePayment(s, lower);
      default: break;
    }
    if (/^(menu|catalog|catalogue|show (me )?everything)$/.test(lower)) return search(s, '');
    if (/^(cart|basket|view cart)$/.test(lower)) return showCart(s);
    if (/\b(checkout|check out|pay|that'?s all|done|nunua|lipa)\b/.test(lower) && s.cartId) return startCheckout(s);
    const pick = lower.match(/^(?:add\s+)?(\d)(?:\s*x\s*(\d+))?$/);
    if (pick && s.results.length) return pickResult(s, +pick[1], pick[2] ? +pick[2] : 1);
    return search(s, lower.replace(/\b(i want|i need|do you have|show me|looking for|nataka|natafuta|some|a|an|the|please)\b/g, ' ').trim());
  }

  function search(s, query) {
    const results = commerce.searchProducts({ merchantId: s.merchantId, query, limit: 5 });
    s.results = results;
    s.state = 'browsing';
    if (!results.length) return [say(`I couldn't find "${query}". Try another word, or say "menu".`)];
    return [list('Here is what I found. Reply with a number to add it:', results.map((p, i) => `${i + 1}. ${p.title}: ${p.currency} ${Math.min(...p.variants.map((v) => v.price))}${p.variants.length > 1 ? '+' : ''}`))];
  }

  function pickResult(s, n, qty) {
    const p = s.results[n - 1];
    if (!p) return [say('Pick a number from the list.')];
    const inStock = p.variants.filter((v) => v.inStock);
    if (inStock.length > 1) {
      s.state = 'choose_variant'; s.pending = { productId: p.id, qty }; s.variantChoices = inStock;
      return [list(`Which option for ${p.title}?`, inStock.map((v, i) => `${i + 1}. ${v.option} (${p.currency} ${v.price})`))];
    }
    return add(s, inStock[0].id, qty);
  }

  function chooseVariant(s, lower) {
    const byNum = /^\d+$/.test(lower) ? s.variantChoices[+lower - 1] : null;
    const v = byNum || s.variantChoices.find((x) => lower.includes(x.option.toLowerCase()));
    if (!v) return [say('Pick one of the options by number.')];
    s.state = 'browsing';
    return add(s, v.id, s.pending.qty);
  }

  function add(s, variantId, quantity) {
    if (!s.cartId) s.cartId = commerce.createCart({ merchantId: s.merchantId, channel: s.channel, buyerRef: s.userId }).id;
    const cart = commerce.addToCart(s.cartId, { variantId, quantity });
    const nudge = cart.freeDeliveryGap ? ` Add ${cart.currency} ${cart.freeDeliveryGap} more for free delivery.` : '';
    return [say(`Added. Cart total: ${cart.currency} ${cart.subtotal}.${nudge} Keep shopping, or say "checkout".`)];
  }

  function showCart(s) {
    if (!s.cartId) return [say('Your cart is empty.')];
    const c = commerce.getCart(s.cartId);
    return [list(`Your cart (${c.currency} ${c.subtotal}):`, c.lines.map((l) => `${l.quantity} x ${l.title} (${l.option})`))];
  }

  function startCheckout(s) {
    const m = commerce.getMerchant(s.merchantId);
    if (m.type === 'services' || !m.fulfilment.pickup.locations.length) { commerce.setFulfilment(s.cartId, { type: m.type === 'services' ? 'pickup' : 'delivery', location: m.fulfilment.pickup.locations[0] }); return askPayment(s); }
    s.state = 'choose_fulfilment';
    return [buttons('Delivery or pickup?', ['Delivery', ...m.fulfilment.pickup.locations.map((l) => `Pickup: ${l}`)])];
  }

  function chooseFulfilment(s, lower) {
    const m = commerce.getMerchant(s.merchantId);
    const loc = m.fulfilment.pickup.locations.find((l) => lower.includes(l.toLowerCase()) || lower.includes('pickup'));
    commerce.setFulfilment(s.cartId, loc && lower.includes('pick') ? { type: 'pickup', location: loc } : { type: 'delivery' });
    return askPayment(s);
  }

  function askPayment(s) {
    s.state = 'choose_payment';
    const m = commerce.getMerchant(s.merchantId);
    return [buttons('How would you like to pay?', m.paymentMethods.map(methodLabel))];
  }

  function choosePayment(s, lower) { // eslint-disable-line no-param-reassign
    const m = commerce.getMerchant(s.merchantId);
    if (s.pendingMethod && /^\+?\d[\d\s]{8,16}$/.test(lower)) { s.phone = lower.replace(/\s/g, ''); lower = methodLabel(s.pendingMethod).toLowerCase(); s.pendingMethod = null; }
    const method = m.paymentMethods.find((pm) => lower.includes(methodLabel(pm).toLowerCase()) || pm.split(':').some((x) => lower.includes(x.replace('_', ' '))) || (lower.includes('cash') && pm === 'pay_on_delivery'));
    if (!method) return [say(`Choose one: ${m.paymentMethods.map(methodLabel).join(', ')}.`)];
    if (method.startsWith('mobile_money') && !s.phone) { s.pendingMethod = method; return [say('What phone number should the payment prompt go to? (e.g. +2547...)')]; }
    const res = commerce.createCheckout(s.cartId, { paymentMethod: method, buyer: { ref: s.userId, phone: s.phone } });
    s.checkoutId = res.checkout.id;
    s.state = 'awaiting_confirmation';
    return [say(res.confirmationPrompt), sayT(t('confirmHint', s.lang))];
  }

  function confirm(s, msg) {
    const lower = msg.toLowerCase();
    const res = commerce.confirmCheckout(s.checkoutId, /^(ndio|eeh)/.test(lower) ? 'yes' : msg);
    if (res.checkout.status === 'declined') { s.state = 'browsing'; return [say(res.message)]; }
    if (res.checkout.status === 'paid') return paid(s, res.checkout);
    s.state = 'awaiting_payment';
    s.paymentId = res.payment.id;
    return [say(res.payment.nextAction.note)];
  }

  // Called by the payment webhook so the buyer hears back on the same channel.
  function paymentUpdate(channel, userId, outcome) {
    const s = sessions.get(`${channel}:${userId}`);
    const co = commerce.onPaymentEvent(s.paymentId, outcome);
    if (co.status === 'paid') return { replies: paid(s, co), state: s.state };
    s.state = 'choose_payment';
    const m = commerce.getMerchant(s.merchantId);
    return { replies: [say(`That payment didn't go through (${outcome}). Nothing was charged. Try again with: ${m.paymentMethods.map(methodLabel).join(', ')}`)], state: s.state };
  }

  function paid(s, co) {
    s.state = 'ordered';
    s.lastOrderId = co.orderId;
    s.cartId = null;
    const m = commerce.getMerchant(s.merchantId);
    const order = commerce.getOrder(co.orderId);
    const extra = order.openUntil ? ` You can add items for the next ${m.openOrderWindowMinutes} minutes: just say "add a juice to my order".` : '';
    const cod = co.paymentMethod === 'pay_on_delivery';
    if (co.parentOrderId) return [say(`Added to your order ${co.parentOrderId}. New total ${co.currency} ${order.total}${cod ? ', paid to the rider' : ''}.`)];
    const eta = m.fulfilment.delivery.etaMinutes && co.fulfilment.type === 'delivery' ? ` Arriving in about ${m.fulfilment.delivery.etaMinutes} minutes.` : '';
    return [say(`${cod ? 'Confirmed, pay the rider on delivery.' : 'Paid.'} Order ${co.orderId} is confirmed.${eta}${extra} Say "track my order" any time.`)];
  }

  function addOn(s, words) {
    const found = commerce.searchProducts({ merchantId: s.merchantId, query: words.trim(), limit: 1 })[0];
    if (!found) return [say('I could not find that item to add.')];
    const v = found.variants.find((x) => x.inStock);
    const res = commerce.addToOpenOrder(s.lastOrderId, { variantId: v.id, quantity: 1 });
    s.checkoutId = res.checkout.id;
    s.state = 'awaiting_confirmation';
    return [say(res.confirmationPrompt)];
  }

  function track(s) {
    if (!s.lastOrderId) return [say("I can't see an order on this chat yet.")];
    const o = commerce.getOrder(s.lastOrderId);
    return [say(`Order ${o.id}: ${o.status.replace(/_/g, ' ')}. Last update ${o.timeline.at(-1).at.slice(11, 16)} UTC.`)];
  }

  return { handle, paymentUpdate, session };
}


function friendlyError(e) {
  if (e.code === 'out_of_stock') return `${e.message}. Want a different size or quantity?`;
  if (e.code === 'over_agent_limit') return `${e.message}`;
  if (e.code === 'consent_stale') return 'Your cart changed, so here is the updated total to confirm again.';
  return `Sorry, ${e.message}.`;
}

const say = (text) => ({ type: 'text', text });
const sayT = ({ text, lang }) => ({ type: 'text', text, lang });
const list = (text, items) => ({ type: 'list', text, items });
const buttons = (text, options) => ({ type: 'buttons', text, options });
