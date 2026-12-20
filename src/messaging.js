// The one swappable messaging module (README section 6).
// Everything else calls sendMessage(to, text) and receives texts through the
// single incoming handler in conversation.js. Three providers:
//   inapp    - the "phone" panel in the web app (Plan B, used for the demo)
//   telegram - messages through the chapter's Telegram bot, on when TELEGRAM_BOT_TOKEN is set
//   twilio   - real SMS (Plan A), on when the TWILIO_* variables are set
import crypto from 'node:crypto';
import { get, run } from './db.js';
import { baseUrl, normalizePhone } from './util.js';

const { TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: TOKEN, TWILIO_PHONE_NUMBER: FROM } = process.env;

const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
/** Tests point this at a fake Telegram. */
const TG_API = process.env.TELEGRAM_API_BASE || 'https://api.telegram.org';

export const provider = process.env.MESSAGING_PROVIDER || (TG_TOKEN ? 'telegram' : SID && TOKEN && FROM ? 'twilio' : 'inapp');

// ---------- Consent ----------
// With real SMS on, Eutaktos texts a number only after that person ticked the box on /sms.
// The in-app phone sends no real texts, so it needs no consent.

/** The wording next to the checkbox on /sms. public/sms.html must show exactly this. */
export const CONSENT_TEXT = "I agree to receive text messages from Eutaktos about my chapter's officer handoff, including reminders, questions and replies. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is optional and is not a condition of any purchase or membership.";

// On Telegram, "consent" means the person started the bot and shared their own number.
export const consentRequired = provider !== 'inapp';
export const hasConsent = async (phone) => Boolean(provider === 'telegram'
  ? await telegramChat(phone)
  : await get('SELECT 1 AS x FROM sms_consent WHERE phone = ? AND revoked_at IS NULL', phone));
/** Whether sendMessage will actually send to this number. */
export const canText = async (phone) => !consentRequired || (await hasConsent(phone));

const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** Save an opt-in from the public form. Nothing is stored unless the box is ticked. */
export async function submitOptIn({ name, chapter, phone, agree, text }) {
  if (!agree) return { ok: true, saved: false };
  const clean = { name: squash(name).slice(0, 80), chapter: squash(chapter).slice(0, 80), phone: normalizePhone(phone) };
  if (!clean.name || !clean.chapter) return { ok: false, error: 'Enter your name and your chapter.' };
  if (!clean.phone) return { ok: false, error: "That phone number doesn't look right. Use 10 digits, like 203 555 0101." };
  // The person must have seen the current wording, not an older copy of the page.
  if (squash(text) !== CONSENT_TEXT) return { ok: false, error: 'This page is out of date. Reload it and try again.' };
  await run(
    `INSERT INTO sms_consent (phone, name, chapter, consent_text, consented_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET name = excluded.name, chapter = excluded.chapter, consent_text = excluded.consent_text, consented_at = excluded.consented_at, revoked_at = NULL`,
    clean.phone, clean.name, clean.chapter, CONSENT_TEXT, new Date().toISOString(),
  );
  return { ok: true, saved: true };
}

/** The person texted STOP. */
export const revokeConsent = (phone) => run(
  `UPDATE ${provider === 'telegram' ? 'telegram_links' : 'sms_consent'} SET revoked_at = ? WHERE phone = ? AND revoked_at IS NULL`,
  new Date().toISOString(), phone,
);

// ---------- Telegram ----------

/** The Telegram chat linked to this phone number, if the person is connected. */
export const telegramChat = async (phone) => (await get('SELECT chat_id FROM telegram_links WHERE phone = ? AND revoked_at IS NULL', phone))?.chat_id || null;

/** Call the Telegram Bot API. Returns the result, or null if the call failed. */
export async function telegram(method, body = {}) {
  try {
    const res = await fetch(`${TG_API}/bot${TG_TOKEN}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!json.ok) { console.error(`Telegram ${method} failed`, res.status, json.description || ''); return null; }
    return json.result;
  } catch (err) {
    console.error(`Telegram ${method} failed`, err.message);
    return null;
  }
}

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

/** Returns true if the text was sent (or shown in the in-app phone), false if it was held back. */
export async function sendMessage(to, text) {
  if (provider === 'inapp') {
    record(to, 'out', text);
    return true;
  }
  if (!(await hasConsent(to))) {
    console.log(`Not sent to ***${String(to).slice(-4)}: ${provider === 'telegram' ? 'not connected on Telegram' : 'no recorded SMS consent'}.`);
    return false;
  }
  if (provider === 'telegram') return Boolean(await telegram('sendMessage', { chat_id: await telegramChat(to), text }));
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${SID}:${TOKEN}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: to, From: FROM, Body: text }),
  });
  if (!res.ok) console.error('Twilio send failed', res.status, await res.text());
  return res.ok;
}

/** Check that a webhook request really came from Twilio. */
export function validTwilioSignature(req) {
  const url = baseUrl() + req.originalUrl;
  const data = Object.keys(req.body).sort().reduce((acc, k) => acc + k + req.body[k], url);
  const expected = crypto.createHmac('sha1', TOKEN).update(data).digest('base64');
  const given = String(req.get('X-Twilio-Signature') || '');
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
