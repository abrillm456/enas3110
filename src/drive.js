// Where role cards and the Chapter answers sheet live.
//   storage 'google': Docs and a Sheet in the chapter's own Drive (Eutaktos folder)
//   storage 'local' : pages served by this app (demo chapter, no Google account)
// The rest of the code calls these functions and never cares which one is on.
import { get, all, run, newToken, SECTION_TITLES } from './db.js';
import { fmtDate, fmtMonthYear, termLabel, baseUrl, today, parseDate } from './util.js';
import * as google from './google.js';

export const SHEET_HEADER = ['Date', 'Asked by (role)', 'Question', 'Answer', 'Answered by', 'Role', 'Category', 'Source'];

export const cardUrl = (card) =>
  card.doc_id ? `https://docs.google.com/document/d/${card.doc_id}/edit` : `${baseUrl()}/card/${card.id}`;

export const answersUrl = (ch) =>
  ch.sheet_id ? `https://docs.google.com/spreadsheets/d/${ch.sheet_id}/edit` : `${baseUrl()}/answers/${ch.token}`;

export const folderUrl = (ch) => (ch.folder_id ? `https://drive.google.com/drive/folders/${ch.folder_id}` : null);

export const cardTitle = (card) => `${card.role} · role card ${termLabel(card.written_at || undefined)}`;
export const cardByline = (card) =>
  card.written_at ? `Written by the outgoing ${card.role.toLowerCase()} · ${fmtMonthYear(card.written_at)}` : 'Not written yet';

/** Run a Google call; a failure is shown on the admin page instead of breaking a text conversation. */
async function sync(ch, fn) {
  if (ch.storage !== 'google') return;
  try {
    await fn();
    if (ch.sync_error) await run('UPDATE chapters SET sync_error = NULL WHERE id = ?', ch.id);
  } catch (err) {
    console.error('Drive sync failed:', err.message);
    await run('UPDATE chapters SET sync_error = ? WHERE id = ?', err.message, ch.id);
  }
}

/** Create the Eutaktos folder and the Chapter answers sheet if they don't exist yet. */
export async function ensureChapterFiles(ch) {
  await sync(ch, async () => {
    if (!ch.folder_id) {
      ch.folder_id = await google.createFolder(ch, 'Eutaktos');
      await run('UPDATE chapters SET folder_id = ? WHERE id = ?', ch.folder_id, ch.id);
    }
    if (!ch.sheet_id) {
      ch.sheet_id = await google.createSheet(ch, 'Chapter answers', ch.folder_id, SHEET_HEADER);
      await run('UPDATE chapters SET sheet_id = ? WHERE id = ?', ch.sheet_id, ch.id);
    }
  });
}

/** The role card for a role, created on first use (one Google Doc per role). */
export async function ensureCard(ch, role) {
  let card = await get('SELECT * FROM cards WHERE chapter_id = ? AND role = ? COLLATE NOCASE', ch.id, role);
  if (!card) {
    const id = newToken();
    await run('INSERT INTO cards (id, chapter_id, role) VALUES (?, ?, ?)', id, ch.id, role);
    card = await get('SELECT * FROM cards WHERE id = ?', id);
  }
  if (ch.storage === 'google' && !card.doc_id) {
    await ensureChapterFiles(ch);
    await sync(ch, async () => {
      card.doc_id = await google.createDoc(ch, cardTitle(card), ch.folder_id);
      await run('UPDATE cards SET doc_id = ? WHERE id = ?', card.doc_id, card.id);
    });
    await syncCard(ch, card);
  }
  return card;
}

/** Delete a role card: its answers leave the app, and its Google Doc goes to the Drive trash. */
export async function deleteCard(ch, card) {
  await run('DELETE FROM checkins WHERE card_id = ?', card.id);
  await run('DELETE FROM sections WHERE card_id = ?', card.id);
  await run('DELETE FROM cards WHERE id = ?', card.id);
  if (ch.storage === 'google' && card.doc_id) await sync(ch, () => google.trashFile(ch, card.doc_id));
}

/** Write the card's current sections into its Google Doc. */
export async function syncCard(ch, card) {
  if (!card.doc_id) return;
  const sections = await all('SELECT * FROM sections WHERE card_id = ?', card.id);
  const blocks = [
    { text: cardTitle(card), style: 'TITLE' },
    { text: cardByline(card), style: 'SUBTITLE' },
  ];
  SECTION_TITLES.forEach((title, idx) => {
    const s = sections.find((x) => x.idx === idx);
    blocks.push({ text: title, style: 'HEADING_2' });
    blocks.push({ text: s ? `${s.answer}\n(${fmtDate(s.date)})` : '—', style: 'NORMAL_TEXT' });
  });
  // A block with a line break is two paragraphs; split so the style ranges stay exact.
  const flat = blocks.flatMap((b) => b.text.split('\n').map((text) => ({ text, style: b.style })));
  await sync(ch, () => google.writeDoc(ch, card.doc_id, flat));
}

// ---------- Reading the Drive back ----------
// The Google Docs and the sheet are what the chapter sees and edits, so they are
// the source of truth. Before answering a question the app reads them again and
// updates its own copy, which is what the search runs on.

const DATE_LINE = /^\((.+)\)$/;

/**
 * Pick the sections out of a role card's paragraphs. A paragraph whose text is
 * a section title starts that section; the lines under it are the answer.
 * Returns a Map of section index -> answer text ('' when the section is empty).
 * Sections whose title isn't in the doc are left out, so they are never touched.
 */
export function parseCard(paragraphs) {
  const found = new Map();
  let idx = -1;
  for (const raw of paragraphs) {
    const line = raw.trim();
    const title = SECTION_TITLES.findIndex((t) => t.toLowerCase() === line.toLowerCase().replace(/[’]/g, "'"));
    if (title >= 0) { idx = title; found.set(idx, []); continue; }
    if (idx >= 0 && line) found.get(idx).push(line);
  }
  for (const [i, lines] of found) {
    if (lines.length && DATE_LINE.test(lines.at(-1)) && parseDate(lines.at(-1).match(DATE_LINE)[1])) lines.pop();
    const answer = lines.join('\n');
    found.set(i, answer === '—' ? '' : answer);
  }
  return found;
}

/** Bring one role card's Google Doc edits into the app's copy. */
export async function pullCard(ch, card) {
  if (ch.storage !== 'google' || !card.doc_id) return;
  await sync(ch, async () => {
    const inDoc = parseCard(await google.readDoc(ch, card.doc_id));
    const saved = await all('SELECT * FROM sections WHERE card_id = ?', card.id);
    for (const [idx, answer] of inDoc) {
      const old = saved.find((s) => s.idx === idx);
      if (!answer) {
        if (old) await run('DELETE FROM sections WHERE card_id = ? AND idx = ?', card.id, idx);
      } else if (!old || old.answer !== answer) {
        // An edit made in the doc is dated the day the app first sees it.
        await run(
          'INSERT INTO sections (card_id, idx, answer, date) VALUES (?, ?, ?, ?) ON CONFLICT(card_id, idx) DO UPDATE SET answer = excluded.answer, date = excluded.date',
          card.id, idx, answer, today(),
        );
      }
    }
  });
}

/** Turn the sheet's rows into answers. Rows without a question and an answer are skipped. */
export function parseRows(rows) {
  return rows
    .map(([date, asked_by_role, question, answer, answered_by, role, category, source]) => ({
      date: parseDate(date) || today(),
      asked_by_role: asked_by_role || '', question: (question || '').trim(), answer: (answer || '').trim(),
      answered_by: answered_by || '', role: role || '', category: category || 'General', source: source || 'Chapter answers sheet',
    }))
    .filter((r) => r.question && r.answer);
}

/** Bring the Chapter answers sheet into the app's copy, including rows typed straight into the sheet. */
export async function pullAnswers(ch) {
  // If the last write to Drive failed, the app's copy is ahead of the sheet; don't replace it.
  if (ch.storage !== 'google' || !ch.sheet_id || ch.sync_error) return;
  await sync(ch, async () => {
    const rows = parseRows(await google.readRows(ch, ch.sheet_id));
    await run('DELETE FROM answers WHERE chapter_id = ?', ch.id);
    for (const r of rows) {
      await run(
        'INSERT INTO answers (chapter_id, date, asked_by_role, question, answer, answered_by, role, category, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ch.id, r.date, r.asked_by_role, r.question, r.answer, r.answered_by, r.role, r.category, r.source,
      );
    }
  });
}

/** Read every role card and the answers sheet again. Called before a question is answered. */
export async function pullFromDrive(ch) {
  if (ch.storage !== 'google') return;
  const cards = await all('SELECT * FROM cards WHERE chapter_id = ? AND doc_id IS NOT NULL', ch.id);
  await Promise.all([...cards.map((card) => pullCard(ch, card)), pullAnswers(ch)]);
}

/** Add a row to Chapter answers (and to the search index, which is the answers table). */
export async function saveAnswer(ch, row) {
  await run(
    'INSERT INTO answers (chapter_id, date, asked_by_role, question, answer, answered_by, role, category, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ch.id, row.date, row.asked_by_role, row.question, row.answer, row.answered_by, row.role, row.category, row.source,
  );
  if (ch.sheet_id) {
    await sync(ch, () => google.appendRow(ch, ch.sheet_id, [
      fmtDate(row.date), row.asked_by_role, row.question, row.answer, row.answered_by, row.role, row.category, row.source,
    ]));
  }
}
