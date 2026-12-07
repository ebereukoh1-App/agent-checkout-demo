import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCommerce } from '../src/core/index.js';
import { createConversation } from '../src/channels/conversation.js';
import { parseWhatsApp, toWhatsApp } from '../src/channels/whatsapp.js';
import { parseInstagram, toInstagram } from '../src/channels/instagram.js';
import { toSpeech } from '../src/channels/voice.js';

const chat = () => {
  const commerce = createCommerce();
  const convo = createConversation(commerce);
  const say = (text, extra = {}) => convo.handle({ channel: 'whatsapp', userId: 'u1', merchantId: 'm_kilele', phone: '+254700000001', text, ...extra });
  return { commerce, convo, say };
};

test('a full WhatsApp conversation ends in a paid order', () => {
  const { say, convo, commerce } = chat();
  assert.match(say('Habari').replies[0].text, /Karibu/);
  say('headlamp');
  say('1');
  say('checkout');
  say('Delivery');
  const confirm = say('M-Pesa');
  assert.equal(confirm.state, 'awaiting_confirmation');
  assert.match(confirm.replies[0].text, /Reply YES/);
  assert.equal(say('ndio').state, 'awaiting_payment');
  const done = convo.paymentUpdate('whatsapp', 'u1', 'success');
  assert.match(done.replies[0].text, /Paid\. Order ord_/);
  assert.equal(commerce.store.orders.size, 1);
});

test('asking for a person hands off and keeps the cart', () => {
  const { say } = chat();
  say('headlamp'); say('1');
  const r = say('can I talk to a person');
  assert.match(r.replies[0].text, /\+254700000000/);
  assert.match(r.replies[0].text, /cart is saved/);
});

test('sold-out sizes are explained, not silently ignored', () => {
  const { say } = chat();
  say('trail shoe'); say('1');
  assert.match(say('EU 44').replies[0].text, /sold out/);
});

test('WhatsApp payloads parse and render as interactive messages', () => {
  const msgs = parseWhatsApp({ entry: [{ changes: [{ value: { messages: [{ from: '2547', interactive: { list_reply: { id: '2', title: 'x' } } }] } }] }] });
  assert.deepEqual(msgs.map((m) => m.text), ['2']);
  const list = toWhatsApp('2547', { type: 'list', text: 'Pick', items: ['1. Summit 400 Headlamp: KES 3400'] });
  assert.equal(list.interactive.type, 'list');
  assert.equal(list.interactive.action.sections[0].rows[0].title, 'Summit 400 Headlamp');
  assert.equal(toWhatsApp('2547', { type: 'buttons', text: 'Pay?', options: ['A', 'B'] }).interactive.type, 'button');
});

test('Instagram ignores echoes and uses quick replies', () => {
  const msgs = parseInstagram({ entry: [{ messaging: [{ sender: { id: 'a' }, message: { text: 'hi' } }, { sender: { id: 'shop' }, message: { is_echo: true, text: 'x' } }] }] });
  assert.equal(msgs.length, 1);
  assert.equal(toInstagram('a', { type: 'buttons', text: 'Pay?', options: ['Card'] }).message.quick_replies.length, 1);
});

test('voice replies are valid, escaped and in the caller language', () => {
  const xml = toSpeech([{ type: 'text', text: 'Karibu <shop> & co', lang: 'sw' }, { type: 'text', text: 'Total KES 900 for order ord_1234abcd' }]);
  assert.match(xml, /<Say language="sw-KE">Karibu &lt;shop&gt; &amp; co<\/Say>/);
  assert.match(xml, /900 shillings|shillings 900/);
  assert.match(xml, /order ending a b c d/);
});
