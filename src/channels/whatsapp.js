// WhatsApp Business (Cloud API) adapter.
// Inbound: Meta webhook payload -> { userId, text }. Interactive replies
// (list rows, buttons) come back as their titles, so the conversation engine
// sees plain text either way.
// Outbound: engine replies -> WhatsApp message objects (text, list, buttons).
// Sending is stubbed: production posts these to /{phone-number-id}/messages.
export function parseWhatsApp(body) {
  const msgs = [];
  for (const entry of body.entry || []) for (const ch of entry.changes || []) for (const m of ch.value?.messages || []) {
    const text = m.text?.body ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.id ?? m.button?.text ?? '';
    msgs.push({ userId: m.from, phone: `+${m.from}`, text, phoneNumberId: ch.value?.metadata?.phone_number_id });
  }
  return msgs;
}

export function toWhatsApp(to, reply) {
  if (reply.type === 'buttons' && reply.options.length <= 3) {
    return { messaging_product: 'whatsapp', to, type: 'interactive', interactive: { type: 'button', body: { text: reply.text }, action: { buttons: reply.options.map((o, i) => ({ type: 'reply', reply: { id: `b${i}`, title: o.slice(0, 20) } })) } } };
  }
  const items = reply.type === 'list' ? reply.items : reply.type === 'buttons' ? reply.options : null;
  if (items) {
    return { messaging_product: 'whatsapp', to, type: 'interactive', interactive: { type: 'list', body: { text: reply.text }, action: { button: 'Choose', sections: [{ title: 'Options', rows: items.slice(0, 10).map((t, i) => { const [name, price] = t.replace(/^\d+\.\s*/, '').split(/:\s(?=[A-Z]{3}\s)/); return { id: String(i + 1), title: name.slice(0, 24), description: price ? price.slice(0, 72) : undefined }; }) }] } } };
  }
  return { messaging_product: 'whatsapp', to, type: 'text', text: { body: reply.text } };
}
