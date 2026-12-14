// The Turso side of src/db.js. There is no Turso account in the tests, so a libSQL
// client is faked on top of SQLite. The same SQL runs through the real client in
// development; here we check the adapter's shapes: plain-object rows, numeric ids.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { libsqlDriver, tursoHttpUrl, storage, get, run } from '../src/db.js';

function fakeClient() {
  const file = new DatabaseSync(':memory:');
  const seen = [];
  return {
    seen,
    async execute({ sql, args }) {
      seen.push({ sql, args });
      const stmt = file.prepare(sql);
      if (/^\s*select/i.test(sql)) {
        const rows = stmt.all(...args);
        return { columns: rows[0] ? Object.keys(rows[0]) : [], rows: rows.map((r) => Object.values(r)), rowsAffected: 0, lastInsertRowid: undefined };
      }
      const r = stmt.run(...args);
      // libSQL reports ids as bigint
      return { columns: [], rows: [], rowsAffected: r.changes, lastInsertRowid: BigInt(r.lastInsertRowid) };
    },
  };
}

test('without Turso settings the app uses a local file database', async () => {
  assert.equal(storage, 'file');
  const { lastInsertRowid } = await run("INSERT INTO chapters (token, name, storage) VALUES ('t', 'Local', 'local')");
  assert.equal(typeof lastInsertRowid, 'number');
  assert.equal((await get('SELECT name FROM chapters WHERE id = ?', lastInsertRowid)).name, 'Local');
  assert.equal(await get('SELECT * FROM chapters WHERE id = ?', 987654), undefined);
});

test('the Turso adapter returns plain objects and numeric ids, and passes the arguments through', async () => {
  const client = fakeClient();
  const db = libsqlDriver(client);
  await db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, note TEXT)', []);
  const { lastInsertRowid, changes } = await db.run('INSERT INTO t (name, note) VALUES (?, ?)', ['Maria', null]);
  assert.equal(lastInsertRowid, 1);
  assert.equal(typeof lastInsertRowid, 'number');
  assert.equal(changes, 1);
  assert.deepEqual(await db.all('SELECT id, name, note FROM t WHERE name = ?', ['Maria']), [{ id: 1, name: 'Maria', note: null }]);
  assert.deepEqual(await db.all('SELECT * FROM t WHERE name = ?', ['nobody']), []);
  assert.deepEqual(client.seen.at(-1).args, ['nobody']);
});

test('a libsql:// address is used over https, which needs no WebSocket', () => {
  assert.equal(tursoHttpUrl('libsql://eutaktos-me.turso.io'), 'https://eutaktos-me.turso.io');
  assert.equal(tursoHttpUrl('https://eutaktos-me.turso.io'), 'https://eutaktos-me.turso.io');
});
