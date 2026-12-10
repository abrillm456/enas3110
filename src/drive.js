// Where role cards and the Chapter answers sheet live.
//   storage 'google': Docs and a Sheet in the chapter's own Drive (Eutaktos folder)
//   storage 'local' : pages served by this app (demo chapter, no Google account)
// The rest of the code calls these functions and never cares which one is on.
import { get, all, run, newToken, SECTION_TITLES } from './db.js';
import { fmtDate, fmtMonthYear, termLabel, baseUrl } from './util.js';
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
    if (ch.sync_error) run('UPDATE chapters SET sync_error = NULL WHERE id = ?', ch.id);
  } catch (err) {
    console.error('Drive sync failed:', err.message);
    run('UPDATE chapters SET sync_error = ? WHERE id = ?', err.message, ch.id);
  }
}

/** Create the Eutaktos folder and the Chapter answers sheet if they don't exist yet. */
export async function ensureChapterFiles(ch) {
  await sync(ch, async () => {
    if (!ch.folder_id) {
      ch.folder_id = await google.createFolder(ch, 'Eutaktos');
      run('UPDATE chapters SET folder_id = ? WHERE id = ?', ch.folder_id, ch.id);
    }
    if (!ch.sheet_id) {
      ch.sheet_id = await google.createSheet(ch, 'Chapter answers', ch.folder_id, SHEET_HEADER);
      run('UPDATE chapters SET sheet_id = ? WHERE id = ?', ch.sheet_id, ch.id);
    }
  });
}

/** The role card for a role, created on first use (one Google Doc per role). */
export async function ensureCard(ch, role) {
  let card = get('SELECT * FROM cards WHERE chapter_id = ? AND role = ? COLLATE NOCASE', ch.id, role);
  if (!card) {
    const id = newToken();
    run('INSERT INTO cards (id, chapter_id, role) VALUES (?, ?, ?)', id, ch.id, role);
    card = get('SELECT * FROM cards WHERE id = ?', id);
  }
  if (ch.storage === 'google' && !card.doc_id) {
    await ensureChapterFiles(ch);
    await sync(ch, async () => {
      card.doc_id = await google.createDoc(ch, cardTitle(card), ch.folder_id);
      run('UPDATE cards SET doc_id = ? WHERE id = ?', card.doc_id, card.id);
    });
    await syncCard(ch, card);
  }
  return card;
}

/** Write the card's current sections into its Google Doc. */
export async function syncCard(ch, card) {
  if (!card.doc_id) return;
  const sections = all('SELECT * FROM sections WHERE card_id = ?', card.id);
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

/** Add a row to Chapter answers (and to the search index, which is the answers table). */
export async function saveAnswer(ch, row) {
  run(
    'INSERT INTO answers (chapter_id, date, asked_by_role, question, answer, answered_by, role, category, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ch.id, row.date, row.asked_by_role, row.question, row.answer, row.answered_by, row.role, row.category, row.source,
  );
  if (ch.sheet_id) {
    await sync(ch, () => google.appendRow(ch, ch.sheet_id, [
      fmtDate(row.date), row.asked_by_role, row.question, row.answer, row.answered_by, row.role, row.category, row.source,
    ]));
  }
}
