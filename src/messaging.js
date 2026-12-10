// The one swappable messaging module (README section 6).
// Everything else calls sendMessage(to, text) and receives texts through the
// single incoming handler in conversation.js. Two providers:
//   inapp  - the "phone" panel in the web app (Plan B, used for the demo)
//   twilio - real SMS (Plan A), on when the TWILIO_* variables are set
import crypto from 'node:crypto';
import { baseUrl } from './util.js';

const { TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: TOKEN, TWILIO_PHONE_NUMBER: FROM } = process.env;

export const provider = process.env.MESSAGING_PROVIDER || (SID && TOKEN && FROM ? 'twilio' : 'inapp');

// In-app phone transcripts live in memory only, never in the database, so a
// PRIVATE advisor reply is not stored anywhere after the server stops.
const threads = new Map();

function record(phone, dir, body) {
  if (!threads.has(phone)) threads.set(phone, []);
  threads.get(phone).push({ dir, body, at: Date.now() });
}

export const thread = (phone) => threads.get(phone) || [];
export const clearThread = (phone) => threads.delete(phone);
export const recordIncoming = (phone, body) => provider === 'inapp' && record(phone, 'in', body);

export async function sendMessage(to, text) {
  if (provider === 'inapp') {
    record(to, 'out', text);
    return;
  }
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${SID}:${TOKEN}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: to, From: FROM, Body: text }),
  });
  if (!res.ok) console.error('Twilio send failed', res.status, await res.text());
}

/** Check that a webhook request really came from Twilio. */
export function validTwilioSignature(req) {
  const url = baseUrl() + req.originalUrl;
  const data = Object.keys(req.body).sort().reduce((acc, k) => acc + k + req.body[k], url);
  const expected = crypto.createHmac('sha1', TOKEN).update(data).digest('base64');
  const given = String(req.get('X-Twilio-Signature') || '');
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
