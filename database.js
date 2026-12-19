import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { digest, seed } from './records.js';

export async function openDatabase({ url, file = 'data/milams.sqlite' } = {}) {
  const sqlite = !url;
  if (sqlite && file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const client = sqlite
    ? new DatabaseSync(file)
    : new (await import('pg')).Client({ connectionString: url });
  if (sqlite) client.exec('PRAGMA busy_timeout = 5000');
  else await client.connect();

  const run = async (sql, ...args) => sqlite
    ? client.prepare(sql.replace(/\$\d+/g, '?')).run(...args)
    : client.query(sql, args);
  const read = async sql => sqlite
    ? client.prepare(sql).all()
    : (await client.query(sql)).rows;

  await run(`CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY, previous TEXT NOT NULL, body TEXT NOT NULL, hash TEXT NOT NULL
  )`);
  let pending = Promise.resolve();
  function serial(task) {
    const next = pending.then(task);
    pending = next.catch(() => {});
    return next;
  }

  async function ledger() {
    const rows = await read('SELECT seq, previous, body, hash FROM events ORDER BY seq');
    let previous = '';
    const events = rows.map((row, index) => {
      if (row.seq !== index + 1 || row.previous !== previous || row.hash !== digest(previous, row.body)) {
        throw new Error('Ledger integrity check failed');
      }
      previous = row.hash;
      return JSON.parse(row.body);
    });
    return { events, previous };
  }

  function mutate(build) {
    return serial(async () => {
      await run(sqlite ? 'BEGIN IMMEDIATE' : 'BEGIN');
      try {
        if (!sqlite) await run('LOCK TABLE events IN EXCLUSIVE MODE');
        const { events, previous } = await ledger();
        let hash = previous;
        let seq = events.length;
        const additions = build(events);
        for (const event of additions) {
          const body = JSON.stringify(event);
          const nextHash = digest(hash, body);
          await run('INSERT INTO events (seq, previous, body, hash) VALUES ($1, $2, $3, $4)',
            ++seq, hash, body, nextHash);
          hash = nextHash;
        }
        await run('COMMIT');
        return additions;
      } catch (error) {
        await run('ROLLBACK');
        throw error;
      }
    });
  }
  await mutate(events => events.length ? [] : seed());
  return {
    read: () => serial(async () => (await ledger()).events),
    mutate,
    close: () => serial(() => sqlite ? client.close() : client.end()),
  };
}
