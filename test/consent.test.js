// Texting consent. Real SMS is switched on here with fake Twilio settings and a fake
// fetch, so nothing leaves the computer. Imports come after the env is set.
process.env.TWILIO_ACCOUNT_SID = 'ACtest';
process.env.TWILIO_AUTH_TOKEN = 'token';
process.env.TWILIO_PHONE_NUMBER = '+18005550100';

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { get, run, newToken } = await import('../src/db.js');
const messaging = await import('../src/messaging.js');
const { handleIncoming, startCheckin, sendWelcome } = await import('../src/conversation.js');
const { provider, CONSENT_TEXT, sendMessage, hasConsent, submitOptIn } = messaging;

const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url, to: new URLSearchParams(init.body).get('To'), body: new URLSearchParams(init.body).get('Body') });
  return { ok: true, status: 201, text: async () => '' };
};
const to = (phone) => calls.filter((c) => c.to === phone);

const optIn = (phone, over = {}) => submitOptIn({ name: 'Maria Santos', chapter: 'Delta chapter', phone, agree: true, text: CONSENT_TEXT, ...over });

let n = 0;
const nextPhone = () => `+1203555${String(1000 + ++n)}`;
async function chapterWith(...people) {
  const { lastInsertRowid: id } = await run("INSERT INTO chapters (token, name, storage) VALUES (?, 'Consent Test', 'local')", newToken());
  for (const [name, phone, role, flags = {}] of people) {
    await run('INSERT INTO people (chapter_id, name, phone, role, is_advisor, is_outgoing) VALUES (?, ?, ?, ?, ?, ?)', id, name, phone, role, flags.advisor ? 1 : 0, flags.outgoing ? 1 : 0);
  }
  return await get('SELECT * FROM chapters WHERE id = ?', id);
}

test('real SMS is on in this file', async () => {
  assert.equal(provider, 'twilio');
});

test('nothing is sent to a number without recorded consent', async () => {
  const phone = nextPhone();
  assert.equal(await sendMessage(phone, 'hello'), false);
  assert.equal(to(phone).length, 0);
});

test('unchecked box saves nothing', async () => {
  const phone = nextPhone();
  const r = await optIn(phone, { agree: false });
  assert.deepEqual(r, { ok: true, saved: false });
  assert.equal(await get('SELECT * FROM sms_consent WHERE phone = ?', phone), undefined);
});

test('checked box stores the number, a timestamp and the exact wording, and texts then go out', async () => {
  const phone = nextPhone();
  const before = Date.now();
  assert.deepEqual(await optIn(phone), { ok: true, saved: true });
  const row = await get('SELECT * FROM sms_consent WHERE phone = ?', phone);
  assert.equal(row.phone, phone);
  assert.equal(row.consent_text, CONSENT_TEXT);
  assert.ok(Date.parse(row.consented_at) >= before - 1000);
  assert.equal(row.revoked_at, null);
  assert.equal(await sendMessage(phone, 'hello'), true);
  assert.equal(to(phone)[0].body, 'hello');
});

test('the form needs a valid number, a name and the current wording', async () => {
  assert.match((await optIn('12', {})).error, /phone number/);
  assert.match((await optIn(nextPhone(), { name: ' ' })).error, /name/);
  assert.match((await optIn(nextPhone(), { text: 'I agree to something else.' })).error, /out of date/);
  assert.equal((await get('SELECT COUNT(*) AS n FROM sms_consent WHERE phone = ?', '+112')).n, 0);
});

test('the number is saved in one format however it is typed', async () => {
  const p = nextPhone();
  const typed = `(${p.slice(2, 5)}) ${p.slice(5, 8)}-${p.slice(8)}`;
  assert.equal((await optIn(typed)).saved, true);
  assert.equal(await hasConsent(p), true);
});

test('STOP revokes consent, is not treated as a question, and signing up again restores it', async () => {
  const phone = nextPhone();
  await chapterWith(['Dani Lee', phone, 'Treasurer']);
  await optIn(phone);
  await handleIncoming(phone, 'Stop');
  assert.equal(await hasConsent(phone), false);
  assert.equal((await get('SELECT revoked_at FROM sms_consent WHERE phone = ?', phone)).revoked_at !== null, true);
  assert.equal((await get('SELECT COUNT(*) AS n FROM pending')).n, 0);
  assert.equal(to(phone).length, 0, 'the app sends no reply of its own to STOP');
  assert.equal(await sendMessage(phone, 'hello'), false);
  await optIn(phone);
  assert.equal(await hasConsent(phone), true);
});

test('HELP is left to Twilio and is not sent to the advisor', async () => {
  const phone = nextPhone();
  await chapterWith(['Dani Lee', phone, 'Treasurer']);
  await optIn(phone);
  await handleIncoming(phone, 'HELP');
  assert.equal((await get('SELECT COUNT(*) AS n FROM pending')).n, 0);
  assert.equal(to(phone).length, 0);
});

test('adding an officer who has not opted in sends no welcome', async () => {
  const phone = nextPhone();
  const ch = await chapterWith(['New Officer', phone, 'Secretary']);
  await sendWelcome(await get('SELECT * FROM people WHERE phone = ?', phone));
  assert.equal(to(phone).length, 0);
  await optIn(phone);
  await sendWelcome(await get('SELECT * FROM people WHERE phone = ?', phone));
  assert.match(to(phone)[0].body, /^Hi New, this is your chapter's Eutaktos\./);
  assert.ok(to(phone)[0].body.endsWith(' Reply STOP to opt out or HELP for help.'));
  assert.ok(ch);
});

test('check-in texts only outgoing officers who opted in, and starts nothing for the rest', async () => {
  const yes = nextPhone();
  const no = nextPhone();
  const ch = await chapterWith(['Maria Santos', yes, 'Treasurer', { outgoing: true }], ['Sam Park', no, 'Secretary', { outgoing: true }]);
  await optIn(yes);
  assert.equal(await startCheckin(ch), 1);
  assert.match(to(yes)[0].body, /^Your term as treasurer ends soon\./);
  assert.equal(to(no).length, 0);
  assert.equal((await get("SELECT COUNT(*) AS n FROM checkins c JOIN people p ON p.id = c.person_id WHERE p.phone = ?", no)).n, 0);
});

test('a question that needs an advisor who has not opted in is not queued', async () => {
  const asker = nextPhone();
  const advisor = nextPhone();
  await chapterWith(['Dani Lee', asker, 'Treasurer'], ['Dr. Ellis', advisor, 'Graduate advisor', { advisor: true }]);
  await optIn(asker);
  await handleIncoming(asker, 'do we need insurance for the step show?');
  assert.equal(to(advisor).length, 0);
  assert.equal((await get("SELECT COUNT(*) AS n FROM pending WHERE status = 'open'")).n, 0);
  assert.match(to(asker).at(-1).body, /advisor hasn't agreed to receive texts/);
});

test('the /sms page shows the exact consent wording, unchecked and not required', async () => {
  const html = readFileSync(new URL('../public/sms.html', import.meta.url), 'utf8');
  const shown = html.match(/<span id="consent-text">([\s\S]*?)<\/span>/)[1].replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
  assert.equal(shown, CONSENT_TEXT);
  const box = html.match(/<input[^>]*type="checkbox"[^>]*>/)[0];
  assert.doesNotMatch(box, /\b(checked|required)\b/);
});

test('privacy and terms carry the required statements', async () => {
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  assert.match(read('privacy.html'), /do not share mobile numbers or SMS consent with third parties or affiliates for marketing/);
  const terms = read('terms.html');
  for (const needle of ['STOP', 'HELP', 'Message and data rates may apply', 'Message frequency varies', 'not liable for delayed or undelivered', 'href="/privacy"']) {
    assert.ok(terms.includes(needle), needle);
  }
  assert.match(read('index.html'), /href="\/sms"[\s\S]*href="\/privacy"[\s\S]*href="\/terms"/);
});
