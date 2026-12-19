import { run, get, newToken } from '../src/db.js';
import { seedDemo, demoPeople } from '../src/seed.js';
import { thread } from '../src/messaging.js';

let n = 0;
/** A fresh demo chapter with its own demo officers. */
export async function demoChapter() {
  const { lastInsertRowid: id } = await run("INSERT INTO chapters (token, name, storage) VALUES (?, ?, 'local')", newToken(), `Test Chapter ${++n}`);
  const ch = await get('SELECT * FROM chapters WHERE id = ?', id);
  await seedDemo(ch, { withCard: true });
  const [maria, dani, advisor] = demoPeople(ch).map((p) => p.phone);
  return { ch, maria, dani, advisor };
}

/** Every text the app sent to this phone, oldest first. */
export const sent = (phone) => thread(phone).filter((m) => m.dir === 'out').map((m) => m.body);

/** The last text the app sent to this phone. */
export const last = (phone) => thread(phone).filter((m) => m.dir === 'out').at(-1)?.body || '';
