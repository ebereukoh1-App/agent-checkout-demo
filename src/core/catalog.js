import { CommerceError } from './store.js';

// Product discovery. Agents rank 3 to 5 results, so we return structured,
// variant-level data (price, stock, option) rather than marketing copy.
export function searchProducts(store, { merchantId, query = '', maxPrice, inStockOnly = true, limit = 5 } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const results = [];
  for (const p of store.products.values()) {
    if (merchantId && p.merchantId !== merchantId) continue;
    const haystack = `${p.title} ${p.description} ${p.tags.join(' ')}`.toLowerCase();
    const score = words.length ? words.filter((w) => haystack.includes(w)).length : 1;
    if (!score) continue;
    const variants = p.variants.filter((v) => (!inStockOnly || v.stock > 0) && (maxPrice == null || v.price <= maxPrice));
    if (!variants.length) continue;
    results.push({ score, product: toAgentView(store, { ...p, variants }) });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, limit).map((r) => r.product);
}

export function getProduct(store, productId) {
  const p = store.products.get(productId);
  if (!p) throw new CommerceError('product_not_found', `No product ${productId}`);
  return toAgentView(store, p);
}

export function findVariant(store, variantId) {
  for (const p of store.products.values()) {
    const v = p.variants.find((x) => x.id === variantId);
    if (v) return { product: p, variant: v };
  }
  throw new CommerceError('variant_not_found', `No variant ${variantId}`);
}

function toAgentView(store, p) {
  const m = store.merchants.get(p.merchantId);
  return {
    id: p.id,
    merchantId: p.merchantId,
    merchant: m.name,
    title: p.title,
    description: p.description,
    currency: m.currency,
    variants: p.variants.map((v) => ({ id: v.id, option: v.option, price: v.price, inStock: v.stock > 0, stock: v.stock })),
  };
}
