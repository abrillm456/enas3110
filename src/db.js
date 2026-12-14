// SQLite database. The server keeps only what section 5 of the README allows:
// chapter, people, check-in state, pending questions, and a search index
// (role card sections + saved answers, each with its source and date).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import crypto from 'node:crypto';

const path = process.env.DATABASE_PATH || 'data/eutaktos.db';
if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });

export const db = new DatabaseSync(path);
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY,
  token TEXT NOT NULL,              -- unguessable id for the app-hosted answers page
  name TEXT NOT NULL,
  storage TEXT NOT NULL,            -- 'local' (demo) or 'google'
  google_email TEXT UNIQUE,
  refresh_token TEXT,
  access_token TEXT,
  token_expiry INTEGER,
  folder_id TEXT,
  sheet_id TEXT,
  paid INTEGER NOT NULL DEFAULT 0,
  sync_error TEXT
);

CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id),
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL,
  is_advisor INTEGER NOT NULL DEFAULT 0,
  is_outgoing INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,              -- unguessable, used in the app-hosted card link
  chapter_id INTEGER NOT NULL REFERENCES chapters(id),
  role TEXT NOT NULL,
  doc_id TEXT,                      -- Google Doc id when storage = 'google'
  written_by TEXT,
  written_at TEXT,
  questions TEXT,                   -- JSON array of 5 strings; null = defaults
  UNIQUE (chapter_id, role)
);

CREATE TABLE IF NOT EXISTS sections (
  card_id TEXT NOT NULL REFERENCES cards(id),
  idx INTEGER NOT NULL,
  answer TEXT NOT NULL,
  date TEXT NOT NULL,
  PRIMARY KEY (card_id, idx)
);

CREATE TABLE IF NOT EXISTS answers (
  id INTEGER PRIMARY KEY,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id),
  date TEXT NOT NULL,
  asked_by_role TEXT,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  answered_by TEXT,
  role TEXT,
  category TEXT,
  source TEXT
);

CREATE TABLE IF NOT EXISTS checkins (
  person_id INTEGER PRIMARY KEY REFERENCES people(id),
  card_id TEXT NOT NULL REFERENCES cards(id),
  q_index INTEGER NOT NULL,
  status TEXT NOT NULL              -- 'active' or 'done'
);

CREATE TABLE IF NOT EXISTS pending (
  id INTEGER PRIMARY KEY,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id),
  asker_id INTEGER NOT NULL REFERENCES people(id),
  question TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
);

-- Opt-ins from the public /sms page. One row per mobile number. Rows are only
-- written when the person ticks the box, and STOP marks the row instead of
-- deleting it, so the choice stays on record.
CREATE TABLE IF NOT EXISTS sms_consent (
  phone TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  chapter TEXT NOT NULL,
  consent_text TEXT NOT NULL,       -- the exact wording shown next to the checkbox
  consented_at TEXT NOT NULL,       -- ISO timestamp
  revoked_at TEXT                   -- set when the person texts STOP
);
`);

// Added after the first release: the officer role someone held before being made the advisor.
if (!db.prepare('PRAGMA table_info(people)').all().some((c) => c.name === 'officer_role')) db.exec('ALTER TABLE people ADD COLUMN officer_role TEXT');

export const SECTION_TITLES = [
  'Every month',
  'Deadlines',
  'Where things are',
  'Who to ask',
  "What I wish I'd known",
];

export const DEFAULT_QUESTIONS = [
  'What do you do every month as {role}?',
  "Which deadlines can't be missed?",
  'Where are the records and accounts kept? (Say where a login is kept, never the password.)',
  'Who do you go to for help?',
  "What do you wish you'd known on day one?",
];

export const get = (sql, ...p) => db.prepare(sql).get(...p);
export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);

export const newToken = () => crypto.randomBytes(12).toString('hex');

/** A secret that survives restarts, so admin sessions do too. */
export function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  let row = get('SELECT value FROM meta WHERE key = ?', 'session_secret');
  if (!row) {
    row = { value: crypto.randomBytes(32).toString('hex') };
    run('INSERT INTO meta (key, value) VALUES (?, ?)', 'session_secret', row.value);
  }
  return row.value;
}

export function cardQuestions(card) {
  if (card.questions) {
    try {
      const q = JSON.parse(card.questions);
      if (Array.isArray(q) && q.length === SECTION_TITLES.length) return q.map((s) => String(s || '').trim());
    } catch {}
  }
  return DEFAULT_QUESTIONS.map((q) => q.replace('{role}', card.role.toLowerCase()));
}
