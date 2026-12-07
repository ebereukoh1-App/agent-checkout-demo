// Commerce platform adapter interface.
//
// The core never talks to a platform directly. An adapter maps a platform's
// catalogue, inventory and orders into the core's shape, and pushes orders back
// so the merchant keeps one system of record (their admin, their reports,
// their fulfilment apps). Swap MockShopifyAdapter for a real one that calls
// the Shopify Admin GraphQL API with the merchant's access token.
//
//   importCatalog(merchantId) -> products[]
//   pushOrder(order)          -> { platformOrderId }
//   syncInventory(variantId)  -> stock
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export class MockShopifyAdapter {
  constructor({ fixture = new URL('../../data/fixtures/shopify-products.json', import.meta.url) } = {}) {
    this.source = JSON.parse(readFileSync(fileURLToPath(fixture), 'utf8'));
    this.pushed = [];
  }

  importCatalog(merchantId) {
    return this.source.products
      .filter((p) => p.status === 'active') // drafts and archived products never reach agents
      .map((p) => ({
        id: `p_shopify_${p.id}`,
        merchantId,
        title: p.title,
        description: p.body_html.replace(/<[^>]+>/g, '').trim(),
        tags: p.tags.split(',').map((t) => t.trim()).filter(Boolean),
        source: { platform: 'shopify', productId: p.id },
        variants: p.variants.map((v) => ({ id: `v_shopify_${v.id}`, option: v.title === 'Default Title' ? 'Standard' : v.title, price: Number(v.price), stock: v.inventory_quantity, sku: v.sku })),
      }));
  }

  pushOrder(order) {
    // Production: orderCreate mutation, tagged with the channel and agent so
    // the merchant can see which orders came from agents.
    const platformOrderId = `#${1000 + this.pushed.length + 1}`;
    this.pushed.push({ platformOrderId, tags: ['agent-checkout', `channel:${order.channel}`], lineItems: order.lines.map((l) => ({ sku: l.variantId, quantity: l.quantity })) });
    return { platformOrderId };
  }
}
