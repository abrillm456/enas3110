// The Telegram channel. Telegram is switched on here with a fake token and a fake
// fetch, so nothing leaves the computer. Imports come after the env is set.
process.env.MESSAGING_PROVIDER = 'telegram';
process.env.TELEGRAM_BOT_TOKEN = '123:test';
process.env.TELEGRAM_BOT_USERNAME = 'eutaktos_test_bot';

import test from 'node:test';
import assert from 'node:assert/strict';

const { get, run, newToken } = await import('../src/db.js');
const { provider, canText } = await import('../src/messaging.js');
const { startCheckin } = await import('../src/conversation.js');
const { personLink } = await import('../src/telegram.js');
const { onTelegramUpdate } = await import('../src/telegram-bot.js');

const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ method: String(url).split('/').pop(), ...JSON.parse(init.body) });
  return { ok: true, status: 200, json: async () => ({ ok: true, result: {} }) };
};
const sentTo = (chat) => calls.filter((c) => c.method === 'sendMessage' && c.chat_id === String(chat)).map((c) => c.text);

let n = 0;
let updateId = 0;
async function chapterWith(...people) {
  const { lastInsertRowid: id } = await run("INSERT INTO chapters (token, name, storage) VALUES (?, 'Telegram Test', 'local')", newToken());
  const out = [];
  for (const [name, role, flags = {}] of people) {
    const phone = `+1203555${String(2000 + ++n)}`;
    const { lastInsertRowid } = await run('INSERT INTO people (chapter_id, name, phone, role, is_advisor, is_outgoing) VALUES (?, ?, ?, ?, ?, ?)', id, name, phone, role, flags.advisor ? 1 : 0, flags.outgoing ? 1 : 0);
    out.push({ id: lastInsertRowid, phone, chat: 9000 + n });
  }
  return { ch: await get('SELECT * FROM chapters WHERE id = ?', id), people: out };
}
const message = (chat, text, extra = {}) => onTelegramUpdate({ update_id: ++updateId, message: { chat: { id: chat, type: 'private' }, from: { id: chat }, text, ...extra } });
const tapLink = async (p) => message(p.chat, '/start ' + new URL(await personLink(p.id)).searchParams.get('start'));

test('Telegram is the provider', () => assert.equal(provider, 'telegram'));

test('nothing is sent to a person who has not connected', async () => {
  const { ch, people: [maria] } = await chapterWith(['Maria Santos', 'Treasurer', { outgoing: true }]);
  assert.equal(await canText(maria.phone), false);
  assert.equal(await startCheckin(ch), 0);
  assert.deepEqual(sentTo(maria.chat), []);
});

test("a person's own link connects them and sends the welcome", async () => {
  const { people: [dani] } = await chapterWith(['Dani Okafor', 'Treasurer']);
  await tapLink(dani);
  const texts = sentTo(dani.chat);
  assert.equal(texts[0], "You're connected as Dani Okafor, treasurer.");
  assert.equal(texts[1], "Hi Dani, this is your chapter's Eutaktos. Message me here with any question about your role.");
  assert.match(texts[2], /^Welcome, new treasurer\. Here is your role card: /);
  assert.equal(await canText(dani.phone), true);
});

test('a made-up link connects no one', async () => {
  const { people: [dani] } = await chapterWith(['Dani Okafor', 'Treasurer']);
  await message(dani.chat, `/start ${dani.id}_${'0'.repeat(20)}`);
  assert.deepEqual(sentTo(dani.chat), ["That link didn't work. Ask your chapter president for a new one."]);
  assert.equal(await canText(dani.phone), false);
});

test('a stranger is asked to share their number, and their own contact connects them', async () => {
  const { people: [kai] } = await chapterWith(['Kai Thompson', 'President']);
  await message(kai.chat, 'hello');
  const ask = calls.findLast((c) => c.chat_id === String(kai.chat));
  assert.match(ask.text, /share your phone number/);
  assert.equal(ask.reply_markup.keyboard[0][0].request_contact, true);

  // Someone else's contact card is refused.
  await message(kai.chat, undefined, { contact: { phone_number: kai.phone, user_id: 1 } });
  assert.equal(await canText(kai.phone), false);

  await message(kai.chat, undefined, { contact: { phone_number: kai.phone.replace('+', ''), user_id: kai.chat } });
  assert.equal(await canText(kai.phone), true);
  assert.ok(sentTo(kai.chat).includes("You're connected as Kai Thompson, president."));
});

test('check-in, question and advisor reply all travel over Telegram', async () => {
  const { ch, people: [maria, dani, ellis] } = await chapterWith(
    ['Maria Santos', 'Treasurer', { outgoing: true }], ['Dani Okafor', 'Treasurer'], ['Dr. Simone Ellis', 'Graduate advisor', { advisor: true }]);
  for (const p of [maria, dani, ellis]) await tapLink(p);
  assert.match(sentTo(ellis.chat)[1], /I'll send it to you here/);

  assert.equal(await startCheckin(ch), 1);
  assert.equal(sentTo(maria.chat).at(-1), 'What do you do every month as treasurer?');
  await message(maria.chat, 'Collect dues and log reimbursements.');
  assert.equal(sentTo(maria.chat).at(-1), "Which deadlines can't be missed?");
  await message(maria.chat, 'Audit is due Sep 30.');
  await message(maria.chat, 'Reimbursement sheet is in Drive, Treasurer folder.');

  await message(dani.chat, "where are last year's reimbursements?");
  assert.match(sentTo(dani.chat).at(-1), /^From the Treasurer role card \(.*\): Reimbursement sheet is in Drive, Treasurer folder\./);

  await message(dani.chat, 'do we need insurance for the step show?');
  assert.match(sentTo(ellis.chat).at(-1), /^New question from the treasurer: "do we need insurance for the step show\?"/);
  await message(ellis.chat, 'Yes, file the campus event form.');
  assert.equal(sentTo(dani.chat).at(-1), 'Advisor: Yes, file the campus event form.');
});

test('the same update delivered twice is handled once', async () => {
  const { people: [dani, ellis] } = await chapterWith(['Dani Okafor', 'Secretary'], ['Dr. Ellis', 'Graduate advisor', { advisor: true }]);
  await tapLink(dani);
  await tapLink(ellis);
  const update = { update_id: ++updateId, message: { chat: { id: dani.chat, type: 'private' }, from: { id: dani.chat }, text: 'who books the chapter room?' } };
  await onTelegramUpdate(update);
  await onTelegramUpdate(update);
  assert.equal(sentTo(ellis.chat).filter((t) => t.startsWith('New question')).length, 1);
});
