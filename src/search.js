// Plain keyword search over role card sections and saved answers. No AI model:
// the app can only ever send back text a person wrote (README section 4).
import { all, SECTION_TITLES, cardQuestions } from './db.js';
import { cardUrl, answersUrl } from './drive.js';

const STOP = new Set(`a an the and or but if so of to in on at by for from with about into as is are was were be been being am
do does did done can could should would will shall may might must have has had i me my we us our you your they them their it its
this that these those there here what which how why please thanks thank hi hello hey just also any some get got need know tell
find last year next chapter much many more not no yes when`.split(/\s+/));

// Question words that say which kind of section is wanted. They only count when
// they match a section title or a saved question, never the answer text.
const INTENT = new Set(['where', 'who']);

const SYNONYM = { due: 'deadline', deadlines: 'deadline', whom: 'who', located: 'where', location: 'where' };

function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('sses')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function tokenize(text) {
  const words = String(text).toLowerCase().replace(/['’]s\b/g, '').replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  const out = [];
  // "When is the audit?" asks for a deadline; "when" mid-sentence is just a filler word.
  if (words[0] === 'when') words[0] = 'deadline';
  for (const raw of words) {
    const w = SYNONYM[raw] || stem(raw);
    if (INTENT.has(w) || !STOP.has(w)) out.push(w);
  }
  return [...new Set(out)];
}

// Same word, or one is a clear abbreviation of the other ("reimb" / "reimbursement").
const same = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
const has = (tokens, t) => tokens.some((x) => same(x, t));

export const THRESHOLD = { score: 2, coverage: 0.5 };

/**
 * Score every piece against the question. A word found in the title (section
 * title, check-in question, or saved question) counts 2; in the answer text, 1.
 * Returns pieces best first, each with { score, coverage }.
 */
export function rank(question, pieces, askerRole) {
  const q = tokenize(question);
  const content = q.filter((t) => !INTENT.has(t));
  const intent = q.filter((t) => INTENT.has(t));
  if (!content.length) return [];
  return pieces
    .map((p) => {
      const title = tokenize(p.title);
      const body = tokenize(p.body);
      let score = 0;
      let matched = 0;
      for (const t of content) {
        if (has(title, t)) { score += 2; matched++; }
        else if (has(body, t)) { score += 1; matched++; }
      }
      if (matched) for (const t of intent) if (has(title, t)) score += 1.5;
      if (matched && askerRole && p.role === askerRole) score += 0.25;
      return { ...p, score, coverage: matched / content.length };
    })
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || b.coverage - a.coverage || (a.date < b.date ? 1 : -1));
}

export async function piecesFor(chapter) {
  const pieces = [];
  const cards = await all('SELECT * FROM cards WHERE chapter_id = ?', chapter.id);
  for (const card of cards) {
    const questions = cardQuestions(card);
    for (const s of await all('SELECT * FROM sections WHERE card_id = ?', card.id)) {
      pieces.push({
        title: `${SECTION_TITLES[s.idx]} ${questions[s.idx] || ''}`,
        body: `${s.answer} ${card.role}`,
        text: s.answer,
        role: card.role,
        date: s.date,
        source: `${card.role} role card › ${SECTION_TITLES[s.idx]}`,
        verb: 'written',
        kind: 'card',
        url: cardUrl(card),
      });
    }
  }
  for (const a of await all('SELECT * FROM answers WHERE chapter_id = ?', chapter.id)) {
    pieces.push({
      title: a.question,
      body: a.answer,
      text: a.answer,
      role: a.role,
      date: a.date,
      source: `Chapter answers · answered by ${a.answered_by}`,
      verb: 'saved',
      kind: 'answer',
      answeredBy: a.answered_by,
      url: answersUrl(chapter),
    });
  }
  return pieces;
}

/** Best saved answer for this question, or null if nothing clears the threshold. */
export async function search(chapter, question, askerRole) {
  const [best] = rank(question, await piecesFor(chapter), askerRole);
  if (!best || best.score < THRESHOLD.score || best.coverage < THRESHOLD.coverage) return null;
  return best;
}

const CATEGORIES = [
  ['Risk & insurance', ['insurance', 'liability', 'waiver', 'risk', 'hazing', 'alcohol', 'security', 'incident']],
  ['Finance', ['due', 'budget', 'reimbursement', 'bank', 'audit', 'payment', 'money', 'fee', 'fund', 'receipt', 'tax']],
  ['Events', ['event', 'show', 'venue', 'probate', 'party', 'room', 'booking', 'program', 'step']],
  ['Membership', ['intake', 'member', 'recruit', 'line', 'roster', 'initiate', 'gpa']],
  ['National & campus', ['national', 'regional', 'report', 'deadline', 'form', 'university', 'campus', 'council', 'registration']],
];

/** Category for the Chapter answers sheet, by keyword. */
export function categorize(text) {
  const tokens = tokenize(text);
  for (const [name, words] of CATEGORIES) if (words.some((w) => has(tokens, w))) return name;
  return 'General';
}
