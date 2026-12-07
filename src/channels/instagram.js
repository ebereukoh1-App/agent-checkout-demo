// Instagram DM adapter (Messenger Platform for Instagram).
// The usual path: someone sees a post or story, DMs "price?" or "do you have
// this in 42?", and the shop answers in the DM. Quick replies carry options.
export function parseInstagram(body) {
  const msgs = [];
  for (const entry of body.entry || []) for (const ev of entry.messaging || []) {
    if (ev.message?.is_echo) continue;
    msgs.push({ userId: ev.sender.id, text: ev.message?.quick_reply?.payload || ev.message?.text || '', storyReply: ev.message?.reply_to?.story?.id || null });
  }
  return msgs;
}

export function toInstagram(recipientId, reply) {
  const options = reply.type === 'buttons' ? reply.options : reply.type === 'list' ? reply.items : null;
  const text = reply.type === 'list' ? `${reply.text}\n${reply.items.join('\n')}` : reply.text;
  return { recipient: { id: recipientId }, message: { text: text.slice(0, 1000), ...(options ? { quick_replies: options.slice(0, 13).map((o) => ({ content_type: 'text', title: o.slice(0, 20), payload: o })) } : {}) } };
}
