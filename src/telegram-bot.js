// Connects Telegram to the conversation handler, and tells Telegram how to reach
// this server: a webhook on a public https address, or polling on a laptop.
import { handleIncoming, sendWelcome } from './conversation.js';
import { provider } from './messaging.js';
import { incomingTelegram, tg, webhookSecret, botUsername } from './telegram.js';
import { baseUrl } from './util.js';

/** One update from Telegram, from the webhook or from polling. */
export async function onTelegramUpdate(update) {
  const msg = await incomingTelegram(update, sendWelcome);
  if (msg) await handleIncoming(msg.phone, msg.text);
}

const ONLY_MESSAGES = ['message'];

async function poll() {
  let offset = 0;
  for (;;) {
    const res = await tg('getUpdates', { offset, timeout: 25, allowed_updates: ONLY_MESSAGES });
    if (!res.ok) { await new Promise((r) => setTimeout(r, 5000)); continue; }
    for (const update of res.result) {
      offset = update.update_id + 1;
      await onTelegramUpdate(update).catch((err) => console.error('Telegram update failed:', err));
    }
  }
}

/** Called once when the server starts. Returns a line for the start-up log. */
export async function startTelegram() {
  if (provider !== 'telegram') return null;
  const name = await botUsername();
  if (!name) return 'Telegram: could not reach the bot. Check TELEGRAM_BOT_TOKEN.';
  if (baseUrl().startsWith('https')) {
    const set = await tg('setWebhook', { url: baseUrl() + '/webhooks/telegram', secret_token: webhookSecret, allowed_updates: ONLY_MESSAGES });
    return set.ok ? `Telegram bot @${name}, receiving at ${baseUrl()}/webhooks/telegram` : `Telegram bot @${name}: could not set the webhook.`;
  }
  // Telegram can't call a laptop, so ask it for new messages instead. A bot has either
  // a webhook or polling, never both: this takes the bot away from a deployed copy.
  if (process.env.TELEGRAM_POLLING === 'off') return `Telegram bot @${name}: sending only (TELEGRAM_POLLING=off).`;
  await tg('deleteWebhook');
  poll();
  return `Telegram bot @${name}, polling for messages (local)`;
}
