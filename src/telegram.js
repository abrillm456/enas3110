// Telegram: how messages reach real phones while carrier approval for SMS is pending.
// Sending goes through sendMessage in messaging.js like every other provider; this file
// handles what arrives from Telegram and connects each person to their phone number.
//
// Connecting: an officer opens the bot link, taps Start, then taps "Share my phone number".
// Telegram sends the number with proof that it is the sender's own, and Eutaktos matches it
// to the chapter's officer list. Nobody types a number, and nobody can claim someone else's.
import crypto from 'node:crypto';
import { get, run } from './db.js';
import { provider, telegram, telegramChat, revokeConsent } from './messaging.js';
import { handleIncoming, sendWelcome } from './conversation.js';
import { baseUrl, normalizePhone } from './util.js';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';

/** Telegram sends this back with every webhook call, so only Telegram can post to it. */
export const webhookSecret = crypto.createHash('sha256').update('eutaktos-telegram:' + TOKEN).digest('hex').slice(0, 48);

let username = process.env.TELEGRAM_BOT_USERNAME || '';
/** The link officers open to connect, e.g. https://t.me/EutaktosDemoBot */
export const botLink = () => (username ? `https://t.me/${username}` : null);

const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT']);

const SHARE_BUTTON = {
  keyboard: [[{ text: 'Share my phone number', request_contact: true }]],
  resize_keyboard: true, one_time_keyboard: true,
};

const reply = (chatId, text, extra = {}) => telegram('sendMessage', { chat_id: chatId, text, ...extra });

const linkedPhone = async (chatId) => (await get('SELECT phone FROM telegram_links WHERE chat_id = ? AND revoked_at IS NULL', String(chatId)))?.phone || null;

const askToConnect = (chatId) => reply(chatId,
  "Hi, this is Eutaktos, your chapter's officer handoff. To connect, tap \"Share my phone number\" below. I'll match it to your chapter's officer list.",
  { reply_markup: SHARE_BUTTON });

/** One update from Telegram (webhook or polling). */
export async function handleUpdate(update) {
  const msg = update?.message;
  if (!msg || msg.chat?.type !== 'private' || !msg.from) return;
  const chatId = String(msg.chat.id);

  if (msg.contact) return connect(chatId, msg);

  const text = String(msg.text || '').trim();
  if (!text) return;
  const command = text.startsWith('/') ? text.split(/[\s@]/)[0].toLowerCase() : '';
  const keyword = text.toUpperCase().replace(/[^A-Z]/g, '');
  const phone = await linkedPhone(chatId);

  if (command === '/stop' || STOP_WORDS.has(keyword)) {
    if (phone) await revokeConsent(phone);
    return reply(chatId, "You won't get any more messages from Eutaktos. Send /start to connect again.", { reply_markup: { remove_keyboard: true } });
  }
  if (command === '/help' || keyword === 'HELP') {
    return reply(chatId, 'Eutaktos answers questions about your officer role from your chapter\'s role cards, or sends them to your graduate advisor. Just type a question. Send /stop to stop messages. For help, contact your chapter president.');
  }
  if (!phone) return askToConnect(chatId);
  if (command === '/start') return reply(chatId, "You're connected. Type any question about your role.");
  if (command) return; // Other commands mean nothing here.
  await handleIncoming(phone, text);
}

async function connect(chatId, msg) {
  // Only accept the sender's own number, shared with the button, never a forwarded contact.
  if (msg.contact.user_id !== msg.from.id) {
    return reply(chatId, 'Please share your own number with the button below.', { reply_markup: SHARE_BUTTON });
  }
  const phone = normalizePhone(msg.contact.phone_number);
  const person = phone && await get('SELECT * FROM people WHERE phone = ?', phone);
  if (!person) {
    return reply(chatId, "That number isn't on a chapter's officer list yet. Ask your chapter president to add you, then tap the button again.", { reply_markup: SHARE_BUTTON });
  }
  const already = (await telegramChat(phone)) === chatId;
  // One Telegram account per phone number, and one phone number per Telegram account.
  await run('DELETE FROM telegram_links WHERE chat_id = ? AND phone != ?', chatId, phone);
  await run(
    `INSERT INTO telegram_links (phone, chat_id, linked_at) VALUES (?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET chat_id = excluded.chat_id, linked_at = excluded.linked_at, revoked_at = NULL`,
    phone, chatId, new Date().toISOString(),
  );
  await reply(chatId, already ? "You're already connected." : `Connected. Thanks, ${person.name.split(/\s+/)[0]}.`, { reply_markup: { remove_keyboard: true } });
  if (!already) await sendWelcome(person);
}

/**
 * Start receiving messages. On a public https address Telegram calls our webhook;
 * on localhost the app asks Telegram for new messages itself (long polling).
 */
export async function startTelegram() {
  if (provider !== 'telegram') return;
  const me = await telegram('getMe');
  if (!me) return console.error('Telegram: could not reach the bot. Check TELEGRAM_BOT_TOKEN and the internet connection.');
  username = me.username;
  if (baseUrl().startsWith('https://')) {
    const ok = await telegram('setWebhook', { url: `${baseUrl()}/webhooks/telegram`, secret_token: webhookSecret, allowed_updates: ['message'] });
    console.log(ok ? `  telegram: webhook set for @${username}` : '  telegram: could not set the webhook');
    return;
  }
  await telegram('deleteWebhook');
  console.log(`  telegram: polling as @${username} (local address, no webhook)`);
  poll();
}

async function poll() {
  let offset = 0;
  for (;;) {
    const updates = await telegram('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
    if (!updates) { await new Promise((r) => setTimeout(r, 5000)); continue; }
    for (const u of updates) {
      offset = u.update_id + 1;
      await handleUpdate(u).catch((err) => console.error('Telegram message failed:', err));
    }
  }
}
