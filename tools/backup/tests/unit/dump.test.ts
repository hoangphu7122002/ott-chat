import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  dumpTarget,
  gzipCopy,
  metricLine,
  safeMessage,
  type BackupStore,
  type DumpSource,
  type Manifest,
} from '@backup/dump';
import { runBackup } from '@backup/handler';
import type { TableRef } from '@backup/selection';

const URL_A = 'postgresql://chat_owner:s3cretpw@ep-x.ap-southeast-1.aws.neon.tech/chat?sslmode=require';

class MemoryStore implements BackupStore {
  objects = new Map<string, Buffer>();
  async put(key: string, body: Buffer): Promise<void> {
    this.objects.set(key, body);
  }
  async copy(from: string, to: string): Promise<void> {
    const body = this.objects.get(from);
    if (!body) throw new Error(`no ${from}`);
    this.objects.set(to, body);
  }
}

function fakeSource(
  data: Record<string, string>,
  opts: { failOn?: string } = {},
): DumpSource & { closed: boolean } {
  const tables: TableRef[] = Object.keys(data).map((name) => ({
    schema: 'chat',
    table: name,
    columns: ['id', 'body'],
  }));
  return {
    closed: false,
    serverVersion: async () => '17.5',
    tables: async () => tables,
    sequences: async () => [{ schema: 'chat', name: 'seq', lastValue: '42' }],
    copyOut: async (t) => {
      if (t.table === opts.failOn) throw new Error(`connection to ${URL_A} lost`);
      return Readable.from([Buffer.from(data[t.table] ?? '')]);
    },
    async close() {
      this.closed = true;
    },
  };
}

const opts = (at: string) => ({ maxTableBytes: 1e6, deadline: Date.now() + 60_000, now: () => new Date(at) });

describe('gzipCopy', () => {
  it('counts one row per newline and round-trips the bytes', async () => {
    const text = '1\thello\n2\tworld\\nwith newline\n3\t\\N\n';
    const { body, rows, rawBytes } = await gzipCopy(Readable.from([Buffer.from(text)]), 1e6);
    expect(rows).toBe(3);
    expect(rawBytes).toBe(Buffer.byteLength(text));
    expect(gunzipSync(body).toString()).toBe(text);
  });

  it('counts across chunk boundaries', async () => {
    const { rows } = await gzipCopy(Readable.from([Buffer.from('a\nb'), Buffer.from('\nc\n')]), 1e6);
    expect(rows).toBe(3);
  });

  it('an empty table is zero rows, not an error', async () => {
    const { rows, body } = await gzipCopy(Readable.from([]), 1e6);
    expect(rows).toBe(0);
    expect(gunzipSync(body).length).toBe(0);
  });

  it('refuses a table past the memory cap instead of running out of memory', async () => {
    const big = Buffer.from(Array.from({ length: 20_000 }, (_, i) => `${i}-${Math.random()}\n`).join(''));
    await expect(gzipCopy(Readable.from([big]), 100)).rejects.toThrow(/exceeds/);
  });
});

describe('dumpTarget', () => {
  it('writes one object per table and the manifest last, with row counts', async () => {
    const store = new MemoryStore();
    const order: string[] = [];
    const put = store.put.bind(store);
    store.put = async (k, b) => {
      order.push(k);
      return put(k, b);
    };
    const source = fakeSource({ messages: '1\ta\n2\tb\n', reactions: '' });
    const r = await dumpTarget('chat', source, store, opts('2026-11-18T19:00:00Z')); // Wednesday

    expect(r).toMatchObject({ ok: true, tiers: ['daily'], tables: 2, rows: 2 });
    expect(order.at(-1)).toBe('daily/chat/20261118T190000Z/manifest.json');
    expect([...store.objects.keys()].some((k) => k.startsWith('weekly/'))).toBe(false);

    const manifest = JSON.parse(store.objects.get(order.at(-1) as string)?.toString() ?? '') as Manifest;
    expect(manifest.tables.map((t) => [t.table, t.rows])).toEqual([
      ['messages', 2],
      ['reactions', 0],
    ]);
    expect(manifest.sequences).toEqual([{ schema: 'chat', name: 'seq', lastValue: '42' }]);
    expect(manifest.serverVersion).toBe('17.5');
    expect(source.closed).toBe(true);
  });

  it('keeps a weekly copy of everything on a Sunday', async () => {
    const store = new MemoryStore();
    await dumpTarget('chat', fakeSource({ messages: '1\ta\n' }), store, opts('2026-11-15T19:00:00Z'));
    const keys = [...store.objects.keys()].sort();
    expect(keys).toEqual([
      'daily/chat/20261115T190000Z/chat.messages.copy.gz',
      'daily/chat/20261115T190000Z/manifest.json',
      'weekly/chat/20261115T190000Z/chat.messages.copy.gz',
      'weekly/chat/20261115T190000Z/manifest.json',
    ]);
  });

  it('a failed table leaves no manifest, so it never counts as a backup, and the error carries no URL', async () => {
    const store = new MemoryStore();
    const source = fakeSource({ messages: '1\ta\n', reactions: '2\tb\n' }, { failOn: 'reactions' });
    const r = await dumpTarget('chat', source, store, opts('2026-11-18T19:00:00Z'));

    expect(r.ok).toBe(false);
    expect([...store.objects.keys()].some((k) => k.endsWith('manifest.json'))).toBe(false);
    expect(r.error).not.toContain('s3cretpw');
    expect(r.error).not.toContain('neon.tech');
    expect(source.closed).toBe(true);
  });

  it('stops before the Lambda is killed when the time budget is gone', async () => {
    const store = new MemoryStore();
    const r = await dumpTarget('chat', fakeSource({ messages: '1\ta\n' }), store, {
      ...opts('2026-11-18T19:00:00Z'),
      deadline: Date.now() - 1,
    });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/time budget/);
  });
});

describe('metrics and logs', () => {
  it('emits Embedded Metric Format with the target as the only dimension', () => {
    const line = JSON.parse(
      metricLine({ target: 'chat', ok: true, tiers: ['daily'], tables: 9, rows: 10, bytes: 99, ms: 1234 }),
    );
    expect(line._aws.CloudWatchMetrics[0].Namespace).toBe('Ott/Backup');
    expect(line._aws.CloudWatchMetrics[0].Dimensions).toEqual([['Target']]);
    expect(line).toMatchObject({
      Target: 'chat',
      BackupSuccess: 1,
      BackupBytes: 99,
      BackupRows: 10,
      BackupDurationMs: 1234,
    });
  });

  it('a failure is BackupSuccess 0, which is what the alarm counts', () => {
    const line = JSON.parse(
      metricLine({ target: 'chat', ok: false, tiers: [], tables: 0, rows: 0, bytes: 0, ms: 5, error: 'x' }),
    );
    expect(line.BackupSuccess).toBe(0);
  });

  it('safeMessage strips connection strings', () => {
    expect(safeMessage(new Error(`connect failed ${URL_A} after 3s`))).toBe(
      'Error: connect failed <url> after 3s',
    );
  });
});

describe('runBackup', () => {
  const targets = [
    { name: 'supabase', param: '/ott-chat/dev/database-url', include: ['identity'] },
    { name: 'chat', param: '/ott-chat/dev/neon/chat-database-url-direct', include: ['chat'] },
  ];

  it('backs up the others when one database is unreachable, then fails the run', async () => {
    const store = new MemoryStore();
    const lines: string[] = [];
    const opened: string[] = [];
    const run = runBackup(
      targets,
      {
        resolve: async (names) => new Map(names.map((n) => [n, URL_A])),
        store,
        open: async (_url, include) => {
          opened.push(include.join());
          if (include[0] === 'identity') throw new Error(`could not connect to ${URL_A}`);
          return fakeSource({ messages: '1\ta\n' });
        },
        log: (l) => lines.push(l),
      },
      Date.now() + 60_000,
    );
    await expect(run).rejects.toThrow('backup failed: supabase');
    expect(opened).toEqual(['identity', 'chat']);
    expect(
      [...store.objects.keys()].some((k) => k.startsWith('daily/chat/') && k.endsWith('manifest.json')),
    ).toBe(true);
    expect(lines).toHaveLength(2);
    expect(lines.join('\n')).not.toContain('s3cretpw');
    expect(JSON.parse(lines[0] as string).BackupSuccess).toBe(0);
    expect(JSON.parse(lines[1] as string).BackupSuccess).toBe(1);
  });

  it('fails a target whose parameter is not in SSM, without logging a URL', async () => {
    const lines: string[] = [];
    await expect(
      runBackup(
        targets,
        {
          resolve: async () => new Map(),
          store: new MemoryStore(),
          open: async () => fakeSource({}),
          log: (l) => lines.push(l),
        },
        Date.now() + 60_000,
      ),
    ).rejects.toThrow('backup failed: supabase, chat');
    expect(lines.join('\n')).toContain('not found in SSM');
  });
});
