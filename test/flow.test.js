// The three Friday demo steps, plus the PRIVATE and password rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { get, all, run } from '../src/db.js';
import { handleIncoming, startCheckin } from '../src/conversation.js';
import { today, fmtMonthYear } from '../src/util.js';
import { demoChapter, last, sent } from './helpers.js';

test('check-in: questions arrive one at a time and answers land in the card with a date', async () => {
  const { ch, maria } = await demoChapter();
  assert.equal(await startCheckin(ch), 1);
  assert.equal(last(maria), 'What do you do every month as treasurer?');
  assert.match(sent(maria).at(-2), /^Your term as treasurer ends soon\. Five quick questions so the next treasurer doesn't start from zero\./);

  await handleIncoming(maria, 'Collect dues by the 5th and reconcile the bank statement.');
  assert.equal(last(maria), "Which deadlines can't be missed?");

  await handleIncoming(maria, 'Audit on Sep 30. National report on Mar 15.');
  assert.match(last(maria), /^Where are the records/);

  const card = await get("SELECT * FROM cards WHERE chapter_id = ? AND role = 'Treasurer'", ch.id);
  const sections = await all('SELECT * FROM sections WHERE card_id = ? ORDER BY idx', card.id);
  assert.equal(sections[0].answer, 'Collect dues by the 5th and reconcile the bank statement.');
  assert.equal(sections[0].date, today());
  assert.equal(sections[1].date, today());
  assert.equal(card.written_by, 'Maria Santos');

  await handleIncoming(maria, 'the bank password is hunter2');
  assert.match(last(maria), /didn't save that/);
  assert.equal((await all('SELECT * FROM sections WHERE card_id = ? ORDER BY idx', card.id))[2].date, '2026-05-08');

  await handleIncoming(maria, 'Reimbursement sheet in Drive. Bank login is in the chapter password manager.');
  await handleIncoming(maria, 'Graduate advisor.');
  await handleIncoming(maria, 'Start the audit early.');
  assert.match(last(maria), /^Thanks, Maria\. Your answers are saved in the Treasurer role card: /);
  assert.match(last(maria), new RegExp(`/card/${card.id}`));
  assert.equal((await get('SELECT status FROM checkins')).status, 'done');

  // "OK" after the check-in is not a question, so nothing goes to the advisor.
  const before = sent(maria).length;
  await handleIncoming(maria, 'OK');
  assert.equal(sent(maria).length, before);
  assert.equal((await all("SELECT * FROM pending WHERE status = 'open'")).length, 0);
});

test('saved answer comes back word for word with source and date', async () => {
  const { dani } = await demoChapter();
  await handleIncoming(dani, "where are last year's reimbursements?");
  const reply = last(dani);
  assert.match(reply, /^From the Treasurer role card \(May 2026\): Reimbursement sheet in Drive › Treasurer › Reimb 25–26\. Bank login: ask the president \(kept in the chapter password manager\)\. Full card: http\S+\/card\/\w+$/);
});

test('new question goes to the advisor; the reply is forwarded, saved, and instant next time', async () => {
  const { ch, dani, maria, advisor } = await demoChapter();
  await handleIncoming(dani, 'do we need insurance for the step show?');
  assert.equal(last(dani), "No saved answer yet. I've sent this to your graduate advisor; the reply will come here.");
  assert.equal(last(advisor), 'New question from the treasurer: "do we need insurance for the step show?" Just reply to answer. Reply PRIVATE if it shouldn\'t be saved.');

  await handleIncoming(advisor, 'Yes. Request a certificate of insurance from nationals 3 weeks before.');
  assert.equal(last(dani), 'Advisor: Yes. Request a certificate of insurance from nationals 3 weeks before.');

  const row = await get('SELECT * FROM answers WHERE chapter_id = ?', ch.id);
  assert.equal(row.question, 'do we need insurance for the step show?');
  assert.equal(row.date, today());
  assert.equal(row.category, 'Risk & insurance');
  assert.equal(row.asked_by_role, 'Treasurer');

  await handleIncoming(maria, 'Do we need insurance for the step show?');
  assert.match(last(maria), new RegExp(`^From Dr\\. Simone Ellis \\(graduate advisor\\) \\(${fmtMonthYear(today())}\\): Yes\\. Request a certificate of insurance from nationals 3 weeks before\\. All chapter answers: http`));
  assert.equal((await all("SELECT * FROM pending WHERE chapter_id = ? AND status = 'open'", ch.id)).length, 0);
});

test('PRIVATE advisor replies are forwarded but not saved', async () => {
  const { ch, dani, advisor } = await demoChapter();
  await handleIncoming(dani, 'what happened with the suspension in 2024?');
  await handleIncoming(advisor, 'PRIVATE It was a conduct case, call me and I will explain.');
  assert.equal(last(dani), 'Advisor: It was a conduct case, call me and I will explain.\nThis reply was not saved.');
  assert.match(last(advisor), /Not saved/);
  assert.equal((await all('SELECT * FROM answers WHERE chapter_id = ?', ch.id)).length, 0);
});

test('two open questions: #id picks which one the advisor answers', async () => {
  const { ch, dani, maria, advisor } = await demoChapter();
  await handleIncoming(dani, 'can we book the gym for probate?');
  await handleIncoming(maria, 'is alcohol allowed at the formal?');
  const [first, second] = await all("SELECT * FROM pending WHERE chapter_id = ? ORDER BY id", ch.id);
  await handleIncoming(advisor, `#${second.id} No, never at chapter events.`);
  assert.match(last(maria), /No, never at chapter events/);
  assert.match(last(advisor), new RegExp(`Still open, #${first.id}`));
  await handleIncoming(advisor, 'Yes, through the campus events office.');
  assert.match(last(dani), /campus events office/);
});

test('an answer over two years old says so', async () => {
  const { ch, dani } = await demoChapter();
  const card = await get("SELECT * FROM cards WHERE chapter_id = ? AND role = 'Treasurer'", ch.id);
  await run("UPDATE sections SET date = '2023-05-08' WHERE card_id = ?", card.id);
  await handleIncoming(dani, "where are last year's reimbursements?");
  assert.match(last(dani), /^From the Treasurer role card \(May 2023\)/);
  assert.match(last(dani), /\nThis answer is over two years old and may be out of date\.$/);
});

test('unknown numbers get a polite refusal', async () => {
  await handleIncoming('+12035559999', 'hello?');
  assert.match(last('+12035559999'), /isn't registered/);
});

test('a title is not used as a first name', async () => {
  const { ch } = await demoChapter();
  const { sendWelcome } = await import('../src/conversation.js');
  await sendWelcome({ chapter_id: ch.id, name: 'Dr. Simone Ellis', phone: '+12035559001', role: 'Graduate advisor', is_advisor: 1 });
  assert.match(last('+12035559001'), /^Hi Dr\. Ellis, this is your chapter's Eutaktos\./);
  assert.ok(last('+12035559001').endsWith(' Reply PRIVATE if it shouldn\'t be saved. Reply STOP to opt out or HELP for help.'));
});
