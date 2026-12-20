// Telegram. A fake bot token and a fake fetch stand in for Telegram, so nothing leaves
// the computer. Imports come after the env is set.
process.env.TELEGRAM_BOT_TOKEN = '123:test';

import test from 'node:test';
import assert from 'node:assert/strict';

const { get, run, newToken } = await import('../src/db.js');
const { provider, sendMessage, hasConsent } = await import('../src/messaging.js');
const { startCheckin } = await import('../src/conversation.js');
const { handleUpdate } = await import('../src/telegram.js');

const calls = [];
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').at(-1);
  calls.push({ method, ...JSON.parse(init.body || '{}') });
  return { ok: true, status: 200, json: async () => ({ ok: true, result: method === 'getMe' ? { username: 'TestBot' } : {} }) };
};
/** Text of every message sent to this chat, oldest first. */
const to = (chatId) => calls.filter((c) => c.method === 'sendMessage' && c.chat_id === String(chatId)).map((c) => c.text);
const lastTo = (chatId) => to(chatId).at(-1) || '';

let n = 0;
const next = () => ++n;
const userId = (k) => 9000 + k;
const phoneOf = (k) => `+1203555${String(2000 + k)}`;

/** A message from a person's Telegram account. */
const say = (k, text) => handleUpdate({ message: { chat: { id: userId(k), type: 'private' }, from: { id: userId(k) }, text } });
/** The person taps "Share my phone number". */
const share = (k, phone = phoneOf(k), owner = userId(k)) =>
  handleUpdate({ message: { chat: { id: userId(k), type: 'private' }, from: { id: userId(k) }, contact: { phone_number: phone.replace('+', ''), user_id: owner } } });

async function chapterWith(...people) {
  const { lastInsertRowid: id } = await run("INSERT INTO chapters (token, name, storage) VALUES (?, 'Telegram Test', 'local')", newToken());
  for (const [name, k, role, flags = {}] of people) {
    await run('INSERT INTO people (chapter_id, name, phone, role, is_advisor, is_outgoing) VALUES (?, ?, ?, ?, ?, ?)', id, name, phoneOf(k), role, flags.advisor ? 1 : 0, flags.outgoing ? 1 : 0);
  }
  return await get('SELECT * FROM chapters WHERE id = ?', id);
}

test('Telegram is the provider when a bot token is set', () => {
  assert.equal(provider, 'telegram');
});

test('nothing is sent to someone who has not connected', async () => {
  const k = next();
  await chapterWith(['Maria Santos', k, 'Treasurer']);
  assert.equal(await sendMessage(phoneOf(k), 'hello'), false);
  assert.equal(to(userId(k)).length, 0);
});

test('starting the bot asks for the phone number with a share button', async () => {
  const k = next();
  await say(k, '/start');
  const ask = calls.filter((c) => c.chat_id === String(userId(k))).at(-1);
  assert.match(ask.text, /Share my phone number/);
  assert.equal(ask.reply_markup.keyboard[0][0].request_contact, true);
});

test('sharing your own number connects you and sends the welcome', async () => {
  const k = next();
  await chapterWith(['Maria Santos', k, 'Treasurer']);
  await share(k);
  assert.ok(await hasConsent(phoneOf(k)));
  assert.match(to(userId(k)).join('\n'), /Connected. Thanks, Maria/);
  assert.match(to(userId(k)).join('\n'), /this is your chapter's Eutaktos/);
});

test("a contact that isn't yours is refused", async () => {
  const k = next();
  await chapterWith(['Maria Santos', k, 'Treasurer']);
  await share(k, phoneOf(k), 1);
  assert.equal(await hasConsent(phoneOf(k)), false);
  assert.match(lastTo(userId(k)), /your own number/);
});

test('a number not on any officer list is not connected', async () => {
  const k = next();
  await share(k);
  assert.equal(await get('SELECT * FROM telegram_links WHERE phone = ?', phoneOf(k)), undefined);
  assert.match(lastTo(userId(k)), /isn't on a chapter's officer list/);
});

test('messages before connecting get the share button, not the advisor', async () => {
  const k = next();
  await chapterWith(['Maria Santos', k, 'Treasurer']);
  await say(k, 'where are the receipts?');
  assert.match(lastTo(userId(k)), /Share my phone number/);
  assert.equal(await get("SELECT * FROM pending WHERE question = 'where are the receipts?'"), undefined);
});

test('the three demo steps work over Telegram', async () => {
  const maria = next(); const dani = next(); const advisor = next();
  const ch = await chapterWith(
    ['Maria Santos', maria, 'Treasurer', { outgoing: true }],
    ['Dani Okafor', dani, 'Treasurer'],
    ['Dr. Simone Ellis', advisor, 'Graduate advisor', { advisor: true }],
  );
  for (const k of [maria, dani, advisor]) await share(k);

  // 1. Check-in
  await startCheckin(ch);
  assert.match(lastTo(userId(maria)), /every month/i);
  await say(maria, 'Collect dues and send the monthly report to the advisor.');
  assert.match(lastTo(userId(maria)), /deadlines/i);
  await say(maria, 'Quarterly audit Sep 30.');
  await say(maria, 'Reimbursement sheet in Drive, Treasurer folder, Reimb 25-26.');

  // 2. Saved answer
  await say(dani, "where are last year's reimbursements?");
  assert.match(lastTo(userId(dani)), /From the Treasurer role card/);
  assert.match(lastTo(userId(dani)), /Reimb 25-26/);

  // 3. New question goes to the advisor, and the reply is saved
  await say(dani, 'do we need insurance for the step show?');
  assert.match(lastTo(userId(dani)), /graduate advisor/);
  assert.match(lastTo(userId(advisor)), /insurance for the step show/);
  await say(advisor, 'Yes, ask Student Life for the venue certificate two weeks ahead.');
  assert.match(lastTo(userId(dani)), /Student Life/);
  await say(dani, 'do we need insurance for the step show?');
  assert.match(lastTo(userId(dani)), /Student Life/);
});

test('STOP disconnects and confirms; /start then asks to connect again', async () => {
  const k = next();
  await chapterWith(['Maria Santos', k, 'Treasurer']);
  await share(k);
  await say(k, 'STOP');
  assert.equal(await hasConsent(phoneOf(k)), false);
  assert.match(lastTo(userId(k)), /won't get any more messages/);
  assert.equal(await sendMessage(phoneOf(k), 'hello'), false);
  await say(k, '/start');
  assert.match(lastTo(userId(k)), /Share my phone number/);
  await share(k);
  assert.ok(await hasConsent(phoneOf(k)));
});

test('group chats are ignored', async () => {
  const before = calls.length;
  await handleUpdate({ message: { chat: { id: -5, type: 'group' }, from: { id: 1 }, text: 'hello' } });
  assert.equal(calls.length, before);
});
