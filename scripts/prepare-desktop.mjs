// Builds the seed that ships inside the desktop app: a copy of the local
// database trimmed to the one Google-connected chapter, plus the Google client
// credentials needed to keep its Drive connection alive.
//
// The output (desktop-bundle/) holds secrets. It is gitignored. Anyone who has
// the finished app can read and change the files Eutaktos created in that Drive.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const out = 'desktop-bundle';
const source = process.env.DATABASE_PATH || 'data/eutaktos.db';
const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, DESKTOP_GOOGLE_EMAIL } = process.env;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const config = { builtAt: new Date().toISOString() };
const demoOnly = (why) => {
  writeFileSync(`${out}/config.json`, JSON.stringify(config, null, 2));
  console.log(`${why}\nThe desktop app will open with the demo chapter only.`);
  process.exit(0);
};

if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) demoOnly('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set in .env.');
if (!existsSync(source)) demoOnly(`No database at ${source}.`);

const live = new DatabaseSync(source);
const chapters = live.prepare("SELECT id, name, google_email FROM chapters WHERE storage = 'google' AND refresh_token IS NOT NULL ORDER BY id").all();
const chosen = DESKTOP_GOOGLE_EMAIL ? chapters.find((c) => c.google_email === DESKTOP_GOOGLE_EMAIL) : chapters.at(-1);
if (!chosen) {
  live.close();
  demoOnly(DESKTOP_GOOGLE_EMAIL ? `No Google-connected chapter for ${DESKTOP_GOOGLE_EMAIL}.` : 'No chapter has signed in with Google on this computer yet. Run npm start, sign in with Google, then build again.');
}

live.exec(`VACUUM INTO '${out}/eutaktos.db'`);
live.close();

const seed = new DatabaseSync(`${out}/eutaktos.db`);
const others = 'chapter_id != ?';
seed.exec('PRAGMA foreign_keys = OFF');
seed.prepare(`DELETE FROM checkins WHERE person_id IN (SELECT id FROM people WHERE ${others})`).run(chosen.id);
seed.prepare(`DELETE FROM sections WHERE card_id IN (SELECT id FROM cards WHERE ${others})`).run(chosen.id);
for (const table of ['pending', 'answers', 'cards', 'people']) seed.prepare(`DELETE FROM ${table} WHERE ${others}`).run(chosen.id);
seed.prepare('DELETE FROM chapters WHERE id != ?').run(chosen.id);
// The copy gets its own session secret and a fresh access token on first use.
seed.exec('DELETE FROM meta');
seed.prepare('UPDATE chapters SET access_token = NULL, token_expiry = NULL').run();
seed.exec('PRAGMA journal_mode = DELETE; VACUUM;');
const counts = {
  officers: seed.prepare('SELECT COUNT(*) AS n FROM people').get().n,
  cards: seed.prepare('SELECT COUNT(*) AS n FROM cards').get().n,
};
seed.close();

Object.assign(config, { googleClientId: GOOGLE_CLIENT_ID, googleClientSecret: GOOGLE_CLIENT_SECRET, chapterEmail: chosen.google_email });
writeFileSync(`${out}/config.json`, JSON.stringify(config, null, 2));
console.log(`Desktop seed ready: "${chosen.name}" (${chosen.google_email}), ${counts.officers} officers, ${counts.cards} role cards.`);
console.log('It carries this account\'s Eutaktos Drive access. Share the finished app only with people you trust.');
