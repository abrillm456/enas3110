// 20 realistic questions against the demo treasurer card and two saved answers
// (README section 5: "Test with 20 realistic questions and tune the threshold").
import test from 'node:test';
import assert from 'node:assert/strict';
import { search } from '../src/search.js';
import { saveAnswer } from '../src/drive.js';
import { demoChapter } from './helpers.js';

const CASES = [
  // question, expected source (null = goes to the advisor)
  ["where are last year's reimbursements?", 'Where things are'],
  ['Where is the reimbursement sheet', 'Where things are'],
  ['where do i find the bank login', 'Where things are'],
  ['where are the treasurer records kept?', 'Where things are'],
  ['when is the audit due?', 'Deadlines'],
  ['what deadlines can i not miss', 'Deadlines'],
  ['When is the national financial report due', 'Deadlines'],
  ['who do I ask for help with the budget?', 'Who to ask'],
  ['who should I go to when I am stuck', 'Who to ask'],
  ['what does the treasurer do every month?', 'Every month'],
  ['what do you wish you had known about the audit?', "What I wish I'd known"],
  ['do we need insurance for the step show?', 'Chapter answers'],
  ['Is insurance required for our showcase?', 'Chapter answers'],
  ['how do we reserve a room for chapter meetings', 'Chapter answers'],
  ['room reservation for meetings?', 'Chapter answers'],
  ['how many members do we need for intake?', null],
  ['can we serve food at the probate', null],
  ['what is the GPA requirement to stay active', null],
  ['how do I order new letters and jackets', null],
  ['thanks!', null],
];

test('20 realistic questions behave as expected', async () => {
  const { ch } = await demoChapter();
  const base = { date: '2026-12-01', asked_by_role: 'Treasurer', answered_by: 'Dr. Simone Ellis (graduate advisor)', role: 'Treasurer', category: 'General', source: 'Advisor reply by text' };
  await saveAnswer(ch, { ...base, question: 'do we need insurance for the step show?', answer: 'Yes. Request a certificate of insurance from nationals 3 weeks before.' });
  await saveAnswer(ch, { ...base, question: 'How do we reserve a room for meetings?', answer: 'Through the campus events portal, at least 10 days ahead.' });

  const wrong = [];
  for (const [q, expected] of CASES) {
    const hit = await search(ch, q, 'Treasurer');
    const got = hit ? hit.source : null;
    const ok = expected === null ? got === null : Boolean(got && got.includes(expected));
    if (!ok) wrong.push(`"${q}" -> ${got || 'advisor'} (expected ${expected || 'advisor'})`);
  }
  assert.deepEqual(wrong, []);
});
