// Voice adapter: phone calls and voice notes.
// Production: telephony provider (e.g. Twilio, Africa's Talking) streams audio
// to speech-to-text, the text goes through the same conversation engine, and
// replies go back through text-to-speech in the caller's language.
// Here the speech layer is simulated: input is the transcript, output is a
// TwiML-style <Response> with <Say language=..>.
const VOICES = { en: 'en-KE', sw: 'sw-KE', yo: 'yo-NG', ig: 'ig-NG', ha: 'ha-NG', rw: 'rw-RW' };

export function toSpeech(replies, lang = 'en') {
  const spoken = replies.map((r) => (r.type === 'list' ? `${r.text} ${r.items.slice(0, 3).join('. ')}` : r.type === 'buttons' ? `${r.text} Say ${r.options.join(', or ')}.` : r.text));
  const say = spoken.map((t, i) => `<Say language="${VOICES[replies[i].lang || 'en'] || 'en-GB'}">${escapeXml(stripForSpeech(t))}</Say>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${say}<Gather input="speech" language="${VOICES[lang] || 'en-GB'}" action="/webhooks/voice"/></Response>`;
}

// Read numbers and ids the way a person would say them.
const stripForSpeech = (t) => t.replace(/\b(ord|co|pay|cart)_[a-f0-9]{8}\b/g, (id) => `order ending ${id.slice(-4).split('').join(' ')}`).replace(/\bKES\b/g, 'shillings').replace(/\bNGN\b/g, 'naira').replace(/\bGBP\b/g, 'pounds');
const escapeXml = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
