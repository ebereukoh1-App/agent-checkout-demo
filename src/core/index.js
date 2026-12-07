// One facade over the commerce core, bound to a store. The MCP server, the
// HTTP API and every messaging channel call this same object, so the rules
// (prices, stock, consent, agent limits) are identical everywhere.
import { createStore } from './store.js';
import * as catalog from './catalog.js';
import * as cart from './cart.js';
import * as checkout from './checkout.js';

export function createCommerce(store = createStore()) {
  return {
    store,
    listMerchants: () => [...store.merchants.values()].map(({ id, name, type, country, currency, paymentMethods, channels, description }) => ({ id, name, type, country, currency, paymentMethods, channels, description })),
    getMerchant: (id) => store.merchants.get(id),
    searchProducts: (q) => catalog.searchProducts(store, q),
    getProduct: (id) => catalog.getProduct(store, id),
    createCart: (a) => cart.createCart(store, a),
    addToCart: (id, a) => cart.addToCart(store, id, a),
    updateLine: (id, a) => cart.updateLine(store, id, a),
    setFulfilment: (id, a) => cart.setFulfilment(store, id, a),
    getCart: (id) => cart.getCart(store, id),
    createCheckout: (id, a) => checkout.createCheckout(store, id, a),
    confirmCheckout: (id, reply) => checkout.confirmCheckout(store, id, reply),
    onPaymentEvent: (pid, outcome) => checkout.onPaymentEvent(store, pid, outcome),
    retryPayment: (id, a) => checkout.retryPayment(store, id, a),
    getCheckout: (id) => checkout.getCheckout(store, id),
    addToOpenOrder: (oid, a) => checkout.addToOpenOrder(store, oid, a),
    advanceOrder: (oid, s) => checkout.advanceOrder(store, oid, s),
    getOrder: (oid) => checkout.getOrder(store, oid),
    rescheduleBooking: (oid, a) => checkout.rescheduleBooking(store, oid, a),
    reorder: (oid, a) => checkout.reorder(store, oid, a),
    auditLog: (filter = {}) => store.audit.filter((e) => Object.entries(filter).every(([k, v]) => e[k] === v)),
  };
}
