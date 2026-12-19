// Telegram as a messaging channel: officers and the advisor message the chapter's
// Eutaktos bot. On when MESSAGING_PROVIDER=telegram (or TELEGRAM_BOT_TOKEN is set and
// Twilio is not). Called only from messaging.js and telegram-bot.js.
//
// People are still listed by phone number. A bot can't write to someone until they
// open it, so each person connects once, in one of two ways:
//   - their own link from the Officers page (t.me/<bot>?start=<code>), or
//   - the bot's general link, then the "Share my phone number" button. Telegram
//     confirms the number is theirs, and it is matched to the officer list.
import crypto from 'node:crypto';
import { get, run, sessionSecret } from './db.js';
import { normalizePhone } from './util.js';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const API = (process.env.TELEGRAM_API_URL || 'https://api.telegram.org').replace(/\/$/, '');

export const telegramConfigured = Boolean(TOKEN);

const SECRET = await sessionSecret();
const mac = (v) => crypto.createHmac('sha256', SECRET).update('telegram:' + v).digest('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Telegram sends this back in a header on every webhook call, so strangers can't post fake messages. */
export const webhookSecret = TOKEN ? mac('webhook:' + TOKEN).slice(0, 32) : '';

/** Call the Bot API. Returns Telegram's { ok, result } and never throws. */
export async function tg(method, params = {}) {
  try {
    const res = await fetch(`${API}/bot${TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const json = await res.json();
    if (!json.ok) console.error(`Telegram ${method} failed: ${json.description || res.status}`);
    return json;
  } catch (err) {
    console.error(`Telegram ${method} failed: ${err.message}`);
    return { ok: false };
  }
}

let username = process.env.TELEGRAM_BOT_USERNAME || null;
/** The bot's @name without the @, or null if Telegram can't be reached. */
export async function botUsername() {
  if (!username && TOKEN) username = (await tg('getMe')).result?.username || null;
  return username;
}

const linkCode = (personId) => `${personId}_${mac('link:' + personId).slice(0, 20)}`;

/** The bot's general link, and one person's own link. Null until the bot's name is known. */
export const botLink = async () => ((await botUsername()) ? `https://t.me/${username}` : null);
export const personLink = async (personId) => ((await botUsername()) ? `https://t.me/${username}?start=${linkCode(personId)}` : null);

const post = async (chatId, text, replyMarkup) => (await tg('sendMessage', {
  chat_id: chatId, text, link_preview_options: { is_disabled: true }, ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
})).ok === true;

/** Whether the person with this phone number has connected Telegram. */
export const telegramReachable = async (phone) => Boolean(await get('SELECT 1 AS x FROM people WHERE phone = ? AND telegram_id IS NOT NULL', phone));

/** Send to the person with this phone number. False if they haven't connected yet. */
export async function sendTelegram(phone, text) {
  const person = await get('SELECT telegram_id FROM people WHERE phone = ?', phone);
  if (!person?.telegram_id) {
    console.log(`Not sent to ***${String(phone).slice(-4)}: not connected to Telegram.`);
    return false;
  }
  return post(person.telegram_id, text);
}

const ASK_WHO = "Hi, this is Eutaktos. I don't know which officer you are yet. Tap the button below to share your phone number, and I'll match it to your chapter's officer list.";
const SHARE_BUTTON = { keyboard: [[{ text: 'Share my phone number', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true };
const NO_BUTTONS = { remove_keyboard: true };

// One Telegram account is one person. Connecting again moves the account to the new person.
async function connect(person, chatId, onLinked) {
  await run('UPDATE people SET telegram_id = NULL WHERE telegram_id = ?', chatId);
  await run('UPDATE people SET telegram_id = ? WHERE id = ?', chatId, person.id);
  await post(chatId, `You're connected as ${person.name}, ${person.role.toLowerCase()}.`, NO_BUTTONS);
  await onLinked({ ...person, telegram_id: chatId });
}

// Telegram sends an update again if the first try was slow; each one is handled once.
const seen = new Set();
function firstTime(id) {
  if (id == null) return true;
  if (seen.has(id)) return false;
  seen.add(id);
  if (seen.size > 2000) seen.delete(seen.values().next().value);
  return true;
}

/**
 * Turn a Telegram update into a message for the conversation handler.
 * Returns { phone, text } for a message from a connected person. Returns null when
 * there is nothing to pass on: the update wasn't a private message, or it was about
 * connecting (those replies are sent from here). `onLinked(person)` runs when
 * someone connects.
 */
export async function incomingTelegram(update, onLinked = async () => {}) {
  const msg = update?.message;
  if (!msg || msg.chat?.type !== 'private' || !firstTime(update.update_id)) return null;
  const chatId = String(msg.chat.id);

  if (msg.contact) {
    // The button always sends the person's own contact. A forwarded contact card is someone else's.
    if (msg.contact.user_id !== msg.from?.id) {
      await post(chatId, 'Please use the button to share your own number.', SHARE_BUTTON);
      return null;
    }
    const phone = normalizePhone(msg.contact.phone_number);
    const person = phone && (await get('SELECT * FROM people WHERE phone = ?', phone));
    if (!person) {
      await post(chatId, "That number isn't on a chapter's officer list yet. Ask your chapter president to add you, then tap the link again.", NO_BUTTONS);
      return null;
    }
    await connect(person, chatId, onLinked);
    return null;
  }

  const text = String(msg.text || '').trim();
  if (!text) return null;
  const known = await get('SELECT * FROM people WHERE telegram_id = ?', chatId);

  if (/^\/start\b/.test(text)) {
    const code = text.split(/\s+/)[1];
    if (code) {
      const id = Number(code.split('_')[0]);
      const person = Number.isInteger(id) && same(code, linkCode(id)) && (await get('SELECT * FROM people WHERE id = ?', id));
      if (person) await connect(person, chatId, onLinked);
      else await post(chatId, "That link didn't work. Ask your chapter president for a new one.");
    } else if (known) {
      await post(chatId, `You're connected as ${known.name}, ${known.role.toLowerCase()}. Message me here any time.`, NO_BUTTONS);
    } else {
      await post(chatId, ASK_WHO, SHARE_BUTTON);
    }
    return null;
  }
  if (!known) {
    await post(chatId, ASK_WHO, SHARE_BUTTON);
    return null;
  }
  if (text.startsWith('/')) {
    await post(chatId, 'Just send your question or your answer as a normal message.');
    return null;
  }
  return { phone: known.phone, text };
}
