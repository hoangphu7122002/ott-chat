import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Manifest, TableEntry } from '@backup/dump';
import { copyInSql, truncateSql } from '@backup/postgres-sink';
import {
  loadOrder,
  pickRun,
  restoreLine,
  restoreTarget,
  tableError,
  type RestoreSink,
  type RestoreStore,
} from '@backup/restore';
import { parseRestoreTargets, runRestore } from '@backup/restore-handler';

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

function entry(schema: string, table: string, body: Buffer, rows = 1): TableEntry {
  return {
    schema,
    table,
    columns: ['id'],
    rows,
    bytes: body.length,
    rawBytes: body.length,
    sha256: sha(body),
    key: `daily/t/20261118T190000Z/${schema}.${table}.copy.gz`,
  };
}

/** A bucket holding one complete run, built from the entries given. */
function bucket(
  stamp: string,
  tables: TableEntry[],
  bodies: Map<string, Buffer>,
  sequences: Manifest['sequences'] = [],
) {
  const objects = new Map<string, Buffer>();
  const manifest: Manifest = {
    version: 1,
    target: 't',
    startedAt: '2026-11-18T19:00:00.000Z',
    finishedAt: '2026-11-18T19:00:05.000Z',
    durationMs: 5000,
    serverVersion: '17',
    tables: tables.map((t) => ({ ...t, key: t.key.replace('20261118T190000Z', stamp) })),
    sequences,
    totalRows: 0,
    totalBytes: 0,
  };
  for (const t of manifest.tables)
    objects.set(t.key, bodies.get(t.key.replace(stamp, '20261118T190000Z')) ?? Buffer.alloc(0));
  objects.set(`daily/t/${stamp}/manifest.json`, Buffer.from(JSON.stringify(manifest)));
  return objects;
}

function storeOf(objects: Map<string, Buffer>): RestoreStore {
  return {
    list: async (prefix) => [...objects.keys()].filter((k) => k.startsWith(prefix)),
    exists: async (key) => objects.has(key),
    get: async (key) => {
      const b = objects.get(key);
      if (!b) throw new Error(`no ${key}`);
      return b;
    },
  };
}

class FakeSink implements RestoreSink {
  loaded: string[] = [];
  sequences: string[] = [];
  closed = false;
  migrated: string[] = [];
  constructor(private failOn: Record<string, Error> = {}) {}
  serverVersion = async () => '17';
  async migrate(owners: readonly string[]) {
    this.migrated = [...owners];
    return owners.length;
  }
  async loadTable(t: TableEntry) {
    const name = `${t.schema}.${t.table}`;
    const err = this.failOn[name];
    if (err) throw err;
    this.loaded.push(name);
    return t.rows;
  }
  async setSequence(schema: string, name: string, v: string) {
    this.sequences.push(`${schema}.${name}=${v}`);
  }
  async close() {
    this.closed = true;
  }
}

const B = (s: string): Buffer => Buffer.from(s);
const far = { deadline: Date.now() + 60_000 };

describe('loadOrder', () => {
  it('loads auth.users before auth.identities, and never the migration ledger', () => {
    const t = (schema: string, table: string): TableEntry => entry(schema, table, B('x'));
    const order = loadOrder([
      t('auth', 'identities'),
      t('chat', 'messages'),
      t('public', 'service_migrations'),
      t('auth', 'users'),
    ]).map((x) => `${x.schema}.${x.table}`);
    expect(order).toEqual(['auth.users', 'auth.identities', 'chat.messages']);
  });
});

describe('pickRun', () => {
  const a = entry('chat', 'a', B('aa'));

  it('takes the newest run whose every table object has arrived', async () => {
    const objects = new Map<string, Buffer>();
    const older = bucket('20261117T190000Z', [a], new Map([[a.key, B('aa')]]));
    older.forEach((v, k) => objects.set(k, v));
    // The newest manifest replicated, its table did not (replication is not ordered).
    const newer = bucket('20261118T190000Z', [a], new Map([[a.key, B('aa')]]));
    objects.set(
      'daily/t/20261118T190000Z/manifest.json',
      newer.get('daily/t/20261118T190000Z/manifest.json') as Buffer,
    );
    const picked = await pickRun(storeOf(objects), 't');
    expect(picked?.run.stamp).toBe('20261117T190000Z');
  });

  it('is undefined when there is no complete run', async () => {
    expect(await pickRun(storeOf(new Map()), 't')).toBeUndefined();
  });
});

describe('restoreTarget', () => {
  const body = B('gz-bytes');
  const ok = entry('chat', 'messages', body, 3);
  const bad = entry('auth', 'users', body, 2);

  it('loads every table, advances the sequences and reports counts', async () => {
    const objects = bucket(
      '20261118T190000Z',
      [ok, bad],
      new Map([
        [ok.key, body],
        [bad.key, body],
      ]),
      [
        { schema: 'chat', name: 'seq', lastValue: '42' },
        { schema: 'chat', name: 'never', lastValue: null },
      ],
    );
    const sink = new FakeSink();
    const r = await restoreTarget('t', ['chat'], storeOf(objects), sink, far);
    expect(r.ok).toBe(true);
    expect(r.tablesLoaded).toBe(2);
    expect(r.rows).toBe(5);
    expect(sink.loaded).toEqual(['auth.users', 'chat.messages']);
    expect(sink.sequences).toEqual(['chat.seq=42']);
    expect(sink.migrated).toEqual(['chat']);
    expect(sink.closed).toBe(true);
    expect(r.stamp).toBe('20261118T190000Z');
  });

  it('records a table that cannot be written and still loads the rest', async () => {
    const objects = bucket(
      '20261118T190000Z',
      [ok, bad],
      new Map([
        [ok.key, body],
        [bad.key, body],
      ]),
    );
    const err = Object.assign(new Error('must be owner of table users'), { code: '42501' });
    const r = await restoreTarget('t', [], storeOf(objects), new FakeSink({ 'auth.users': err }), far);
    expect(r.ok).toBe(false);
    expect(r.tablesLoaded).toBe(1);
    expect(r.tablesFailed).toEqual([
      { table: 'auth.users', error: '42501 Error: must be owner of table users' },
    ]);
  });

  it('refuses a table whose bytes differ from the manifest', async () => {
    const objects = bucket('20261118T190000Z', [ok], new Map([[ok.key, body]]));
    objects.set(ok.key.replace('20261118T190000Z', '20261118T190000Z'), B('tampered'));
    const r = await restoreTarget('t', [], storeOf(objects), new FakeSink(), far);
    expect(r.tablesFailed[0]?.error).toContain('sha256');
    expect(r.tablesLoaded).toBe(0);
  });

  it('fails the target, touching nothing, when no complete dump exists', async () => {
    const sink = new FakeSink();
    const r = await restoreTarget('t', ['chat'], storeOf(new Map()), sink, far);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('no complete dump');
    expect(sink.migrated).toEqual([]);
    expect(sink.closed).toBe(true);
  });

  it('stops starting tables after the deadline', async () => {
    const objects = bucket('20261118T190000Z', [ok], new Map([[ok.key, body]]));
    const r = await restoreTarget('t', [], storeOf(objects), new FakeSink(), { deadline: 0 });
    expect(r.tablesFailed[0]?.error).toBe('time budget exhausted');
  });
});

describe('what reaches the log', () => {
  it('keeps the SQLSTATE and drops the row a Postgres message may quote', () => {
    const err = Object.assign(new Error('invalid input syntax for type uuid: "alice@example.com"'), {
      code: '22P02',
    });
    const line = tableError(err);
    expect(line).toContain('22P02');
    expect(line).not.toContain('alice');
  });

  it('is one JSON line without an _aws block (a custom metric is not free)', () => {
    const line = restoreLine({
      target: 't',
      ok: true,
      migrationsApplied: 0,
      tablesLoaded: 1,
      tablesFailed: [],
      tablesSkipped: [],
      rows: 1,
      counts: { 'chat.a': 1 },
      ms: 5,
    });
    expect(JSON.parse(line)).toMatchObject({ event: 'RestoreResult', ok: true, rows: 1 });
    expect(line).not.toContain('_aws');
  });
});

describe('runRestore', () => {
  it('runs every target, logs each, and throws at the end if one failed', async () => {
    const lines: string[] = [];
    const objects = bucket('20261118T190000Z', [], new Map());
    const deps = {
      resolve: async () => new Map([['/p/a', 'postgresql://u:pw@h/a']]),
      store: storeOf(objects),
      open: async () => new FakeSink(),
      log: (l: string) => void lines.push(l),
    };
    await expect(
      runRestore(
        [
          { name: 't', param: '/p/a', owners: ['chat'] },
          { name: 'u', param: '/p/missing', owners: ['chat'] },
        ],
        deps,
        Date.now() + 60_000,
      ),
    ).rejects.toThrow('restore failed: u');
    expect(lines).toHaveLength(2);
    expect(lines.join('\n')).not.toContain('pw@');
  });

  it('parses its targets strictly', () => {
    expect(() => parseRestoreTargets(undefined)).toThrow();
    expect(() => parseRestoreTargets('[{"name":"x","param":"nope","owners":["a"]}]')).toThrow('SSM name');
    expect(parseRestoreTargets('[{"name":"x","param":"/p","owners":["a"]}]')).toHaveLength(1);
  });
});

describe('sql', () => {
  const t = { schema: 'auth', table: 'users', columns: ['id', 'e"mail'] };
  it('quotes identifiers and cascades only inside auth', () => {
    expect(copyInSql(t)).toBe('copy "auth"."users" ("id", "e""mail") from stdin');
    expect(truncateSql(t)).toBe('truncate "auth"."users" cascade');
    expect(truncateSql({ schema: 'chat', table: 'messages' })).toBe('truncate "chat"."messages"');
  });
});
