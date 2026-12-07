import { CommerceError, audit, newId } from './store.js';
import { findVariant } from './catalog.js';

// Carts are tied to one merchant. The merchant's own rules (delivery fees,
// free-delivery thresholds) are applied here, so an agent can never quote a
// price the merchant's checkout wouldn't charge.
export function createCart(store, { merchantId, channel, buyerRef }) {
  if (!store.merchants.has(merchantId)) throw new CommerceError('merchant_not_found', `No merchant ${merchantId}`);
  const cart = { id: newId('cart'), merchantId, channel, buyerRef, lines: [], fulfilment: { type: 'delivery' }, createdAt: Date.now() };
  store.carts.set(cart.id, cart);
  audit(store, 'cart.created', { cartId: cart.id, merchantId, channel });
  return summarise(store, cart);
}

export function addToCart(store, cartId, { variantId, quantity = 1, note }) {
  const cart = getCartRaw(store, cartId);
  const { product, variant } = findVariant(store, variantId);
  if (product.merchantId !== cart.merchantId) throw new CommerceError('wrong_merchant', 'A cart holds items from one merchant only');
  const existing = cart.lines.find((l) => l.variantId === variantId);
  const wanted = (existing?.quantity || 0) + quantity;
  if (wanted > variant.stock) throw new CommerceError('out_of_stock', `Only ${variant.stock} left of ${product.title} (${variant.option})`, { available: variant.stock });
  if (existing) existing.quantity = wanted;
  else cart.lines.push({ variantId, productId: product.id, title: product.title, option: variant.option, unitPrice: variant.price, quantity, ...(note ? { note } : {}) });
  audit(store, 'cart.line_added', { cartId, variantId, quantity });
  return summarise(store, cart);
}

export function updateLine(store, cartId, { variantId, quantity }) {
  const cart = getCartRaw(store, cartId);
  const line = cart.lines.find((l) => l.variantId === variantId);
  if (!line) throw new CommerceError('line_not_found', `${variantId} is not in the cart`);
  if (quantity <= 0) cart.lines = cart.lines.filter((l) => l !== line);
  else {
    const { variant } = findVariant(store, variantId);
    if (quantity > variant.stock) throw new CommerceError('out_of_stock', `Only ${variant.stock} left`, { available: variant.stock });
    line.quantity = quantity;
  }
  audit(store, 'cart.line_updated', { cartId, variantId, quantity });
  return summarise(store, cart);
}

export function setFulfilment(store, cartId, { type, location, address }) {
  const cart = getCartRaw(store, cartId);
  const m = store.merchants.get(cart.merchantId);
  if (type === 'pickup' && !m.fulfilment.pickup.locations.includes(location)) {
    throw new CommerceError('invalid_pickup', `Pickup locations: ${m.fulfilment.pickup.locations.join(', ') || 'none'}`);
  }
  cart.fulfilment = { type, location, address };
  return summarise(store, cart);
}

export function getCart(store, cartId) {
  return summarise(store, getCartRaw(store, cartId));
}

export function getCartRaw(store, cartId) {
  const cart = store.carts.get(cartId);
  if (!cart) throw new CommerceError('cart_not_found', `No cart ${cartId}`);
  return cart;
}

export function summarise(store, cart) {
  const m = store.merchants.get(cart.merchantId);
  const subtotal = round(cart.lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0));
  const d = m.fulfilment.delivery;
  const delivery = cart.fulfilment.type === 'pickup' || subtotal === 0 || subtotal >= d.freeOver ? 0 : d.fee;
  return {
    id: cart.id,
    merchant: m.name,
    merchantId: m.id,
    currency: m.currency,
    lines: cart.lines.map((l) => ({ ...l, lineTotal: round(l.unitPrice * l.quantity) })),
    fulfilment: cart.fulfilment,
    subtotal,
    delivery,
    total: round(subtotal + delivery),
    freeDeliveryGap: cart.fulfilment.type === 'delivery' && subtotal < d.freeOver ? round(d.freeOver - subtotal) : 0,
  };
}

const round = (n) => Math.round(n * 100) / 100;
