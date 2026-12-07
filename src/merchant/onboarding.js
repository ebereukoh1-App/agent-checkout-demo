// Merchant onboarding: from "we sell on Shopify and WhatsApp" to live with
// agents, one workflow at a time.
//
// Stages (see docs/merchant-journey.md):
//   1. connect   - link the store (catalogue, inventory, orders)
//   2. configure - payment methods, delivery/pickup, agent policy, human handoff
//   3. channels  - turn on MCP, WhatsApp, Instagram, voice
//   4. test      - run a sandbox order end to end on each channel
//   5. go live   - publish the MCP endpoint and discovery manifest
//
// The readiness check below is what decides "go live". Every item is something
// that, if missing, would make an agent quote a wrong price, sell something
// out of stock, charge without consent, or strand a buyer with no human.
export function readiness(commerce, merchantId, { testOrders = [] } = {}) {
  const m = commerce.getMerchant(merchantId);
  const products = [...commerce.store.products.values()].filter((p) => p.merchantId === merchantId);
  const variants = products.flatMap((p) => p.variants);
  const checks = [
    check('catalogue', 'Catalogue imported with prices', products.length > 0 && variants.every((v) => v.price > 0), `${products.length} products, ${variants.length} variants`),
    check('inventory', 'Stock levels synced', variants.every((v) => Number.isInteger(v.stock)), 'Agents only offer what is in stock'),
    check('descriptions', 'Every product has a description agents can read', products.every((p) => (p.description || '').length >= 20), 'Thin descriptions make agents guess'),
    check('payments', 'At least one local payment method', m.paymentMethods.length > 0, m.paymentMethods.join(', ')),
    check('local_money', 'Mobile money or local method where buyers expect it', !['KE', 'NG', 'GH', 'UG', 'TZ', 'RW'].includes(m.country) || m.paymentMethods.some((p) => /mobile_money|pay_on_delivery|bank_transfer/.test(p)), m.country),
    check('fulfilment', 'Delivery or pickup rules set', !!m.fulfilment?.delivery || m.fulfilment?.pickup?.locations?.length > 0, ''),
    check('agent_cap', 'Agent spend cap set', m.agentPolicy?.maxOrderValue > 0, `${m.currency} ${m.agentPolicy?.maxOrderValue}`),
    check('consent', 'Buyer confirmation required before payment', m.agentPolicy?.requireBuyerConfirmation === true, ''),
    check('handoff', 'Human handoff contact and hours', !!m.humanHandoff?.whatsapp && !!m.humanHandoff?.hours, m.humanHandoff?.hours || ''),
    check('channels', 'At least one channel switched on', m.channels.length > 0, m.channels.join(', ')),
    ...m.channels.map((ch) => check(`test_${ch}`, `Sandbox order passed on ${ch}`, testOrders.some((o) => o.channel === ch && o.status !== 'failed'), '')),
  ];
  const passed = checks.filter((c) => c.ok).length;
  return { merchant: m.name, ready: passed === checks.length, score: `${passed}/${checks.length}`, checks, next: checks.filter((c) => !c.ok).map((c) => c.label) };
}

const check = (id, label, ok, detail) => ({ id, label, ok: !!ok, detail });
