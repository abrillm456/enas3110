// Demo data for the Friday product review (README section 9). All people are
// made up and the phone numbers are 555 numbers that can't belong to anyone.
import { get, run } from './db.js';
import { ensureCard, syncCard } from './drive.js';

// Every visitor gets their own demo chapter, so each chapter's demo officers
// need their own numbers. These are never texted: the demo officers can only be
// loaded while the in-app phone is on.
export function demoPeople(ch) {
  const phone = (i) => `+1203555${String(101 + (ch.id - 1) * 3 + i).padStart(4, '0')}`;
  return [
    { name: 'Maria Santos', role: 'Treasurer', phone: phone(0), is_outgoing: 1, is_advisor: 0 },
    { name: 'Dani Okafor', role: 'Treasurer', phone: phone(1), is_outgoing: 0, is_advisor: 0 },
    { name: 'Dr. Simone Ellis', role: 'Graduate advisor', phone: phone(2), is_outgoing: 0, is_advisor: 1 },
  ];
}

// A filled treasurer card. The demo no longer loads it, so the card can be completed live
// in the check-in; the tests still use it (seedDemo(ch, { withCard: true })).
const TREASURER_CARD = [
  'Collect dues, log reimbursements in the sheet, send the report to the advisor.',
  'Quarterly audit, Sep 30; national financial report, Mar 15.',
  'Reimbursement sheet in Drive › Treasurer › Reimb 25–26. Bank login: ask the president (kept in the chapter password manager).',
  "Graduate advisor, or last year's treasurer.",
  'Start the audit two weeks early; receipts are always missing.',
];
const CARD_DATE = '2026-05-08';

export async function seedDemo(ch, { withCard = false } = {}) {
  for (const p of demoPeople(ch)) {
    if (await get('SELECT 1 AS x FROM people WHERE phone = ?', p.phone)) continue;
    await run('INSERT INTO people (chapter_id, name, phone, role, is_advisor, is_outgoing) VALUES (?, ?, ?, ?, ?, ?)', ch.id, p.name, p.phone, p.role, p.is_advisor, p.is_outgoing);
  }
  // The Treasurer card starts empty ("Not started") and Maria fills it in during the check-in.
  const card = await ensureCard(ch, 'Treasurer');
  if (!withCard) return;
  for (const [idx, answer] of TREASURER_CARD.entries()) {
    await run('INSERT OR IGNORE INTO sections (card_id, idx, answer, date) VALUES (?, ?, ?, ?)', card.id, idx, answer, CARD_DATE);
  }
  if (!card.written_at) await run('UPDATE cards SET written_by = ?, written_at = ? WHERE id = ?', 'Last year\'s treasurer', CARD_DATE, card.id);
  await syncCard(ch, await get('SELECT * FROM cards WHERE id = ?', card.id));
}
