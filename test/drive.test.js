// Reading the Drive back: edits in a role card's Google Doc and rows typed into
// the Chapter answers sheet change what the app answers. Google is faked here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { get, all, run, newToken } from '../src/db.js';
import { handleIncoming } from '../src/conversation.js';
import { parseCard, parseRows } from '../src/drive.js';
import { today } from '../src/util.js';
import { thread } from '../src/messaging.js';

const last = (phone) => thread(phone).filter((m) => m.dir === 'out').at(-1)?.body || '';

test('parseCard reads sections, drops the date line, and leaves missing sections alone', () => {
  const found = parseCard([
    'Treasurer · role card 2026–27', 'Written by the outgoing treasurer · May 2026',
    'Every month', 'Collect dues.', 'Send the report.', '(May 8, 2026)',
    'Deadlines', '—',
    'Where things are', 'Binder in the chapter room (blue shelf)',
    "What I wish I’d known", '',
  ]);
  assert.equal(found.get(0), 'Collect dues.\nSend the report.');
  assert.equal(found.get(1), '');
  assert.equal(found.get(2), 'Binder in the chapter room (blue shelf)');
  assert.equal(found.has(3), false);
  assert.equal(found.get(4), '');
});

test('parseRows skips blank rows and reads dates', () => {
  const rows = parseRows([
    ['Dec 1, 2026', 'Treasurer', 'Q one?', 'A one.', 'Dr. Ellis', 'Treasurer', 'Finance', 'Advisor reply by text'],
    ['', '', '', '', '', '', '', ''],
    ['', '', 'Typed in the sheet?', 'Yes.'],
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, '2026-12-01');
  assert.equal(rows[1].date, today());
  assert.equal(rows[1].category, 'General');
});

test('a question is answered from the Google Doc and the sheet as they are now', async (t) => {
  const { lastInsertRowid: id } = await run(
    "INSERT INTO chapters (token, name, storage, google_email, access_token, token_expiry, folder_id, sheet_id) VALUES (?, 'Drive Chapter', 'google', 'chapter@example.org', 'tok', ?, 'folder1', 'sheet1')",
    newToken(), Date.now() + 3600_000,
  );
  await run("INSERT INTO cards (id, chapter_id, role, doc_id, written_by, written_at) VALUES ('drivecard', ?, 'Treasurer', 'doc1', 'Maria Santos', '2026-05-08')", id);
  await run("INSERT INTO sections (card_id, idx, answer, date) VALUES ('drivecard', 2, 'Reimbursement sheet in Drive.', '2026-05-08')");
  await run("INSERT INTO people (chapter_id, name, phone, role) VALUES (?, 'Dani Okafor', '+12035558801', 'Treasurer')", id);
  await run("INSERT INTO people (chapter_id, name, phone, role, is_advisor) VALUES (?, 'Dr. Simone Ellis', '+12035558802', 'Graduate advisor', 1)", id);

  // What the chapter has in Drive right now: an edited card and a row typed into the sheet.
  const para = (text) => ({ paragraph: { elements: [{ textRun: { content: text + '\n' } }] } });
  const doc = { body: { content: [{ sectionBreak: {} }, ...['Treasurer · role card 2026–27', 'Where things are', 'Reimbursements moved to the Finance 2027 folder.', '(May 8, 2026)'].map(para)] } };
  const sheet = { values: [['Dec 2, 2026', 'President', 'How do we reserve a room for meetings?', 'Through the campus events portal.', 'Dr. Simone Ellis (graduate advisor)', 'President', 'Events', 'Typed in the sheet']] };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    calls.push(`${opts.method || 'GET'} ${url}`);
    const body = String(url).includes('docs.googleapis.com') ? doc : String(url).includes('sheets.googleapis.com') ? sheet : {};
    return new Response(JSON.stringify(body), { status: 200 });
  });

  await handleIncoming('+12035558801', "where are last year's reimbursements?");
  assert.match(last('+12035558801'), /^From the Treasurer role card \(\w+ \d{4}\): Reimbursements moved to the Finance 2027 folder\. Full card: https:\/\/docs\.google\.com\/document\/d\/doc1\/edit$/);
  assert.equal((await get("SELECT * FROM sections WHERE card_id = 'drivecard' AND idx = 2")).date, today());

  await handleIncoming('+12035558801', 'how do we reserve a room for meetings?');
  assert.match(last('+12035558801'), /^From Dr\. Simone Ellis \(graduate advisor\) \(December 2026\): Through the campus events portal\. All chapter answers: https:\/\/docs\.google\.com\/spreadsheets\/d\/sheet1\/edit$/);
  assert.equal((await all('SELECT * FROM answers WHERE chapter_id = ?', id)).length, 1);
  assert.ok(calls.every((c) => c.startsWith('GET ')), 'answering a question only reads from Drive');
  assert.equal((await get('SELECT sync_error FROM chapters WHERE id = ?', id)).sync_error, null);
});
