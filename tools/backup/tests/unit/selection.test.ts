import { describe, expect, it } from 'vitest';
import {
  copyOutSql,
  isIncluded,
  parseTargets,
  quoteIdent,
  selectSequences,
  selectTables,
} from '@backup/selection';

const tbl = (schema: string, table: string) => ({ schema, table, columns: ['id'] });

describe('selectTables', () => {
  const all = [
    tbl('auth', 'users'),
    tbl('auth', 'identities'),
    tbl('auth', 'sessions'),
    tbl('identity', 'profiles'),
    tbl('storage', 'objects'),
    tbl('public', 'service_migrations'),
  ];

  it('takes a whole schema or one named table, nothing else', () => {
    const picked = selectTables(all, ['public', 'identity', 'auth.users', 'auth.identities']).map(
      (t) => `${t.schema}.${t.table}`,
    );
    expect(picked).toEqual([
      'auth.users',
      'auth.identities',
      'identity.profiles',
      'public.service_migrations',
    ]);
  });

  it('a table include does not pull in its schema', () => {
    expect(isIncluded('auth', 'sessions', ['auth.users'])).toBe(false);
  });

  it('sequences follow whole schemas only', () => {
    const seqs = [
      { schema: 'chat', name: 'a_seq', lastValue: '5' },
      { schema: 'auth', name: 'b_seq', lastValue: null },
    ];
    expect(selectSequences(seqs, ['chat', 'auth.users'])).toEqual([seqs[0]]);
  });
});

describe('SQL text', () => {
  it('quotes identifiers, doubling embedded quotes', () => {
    expect(quoteIdent('a"b')).toBe('"a""b"');
  });

  it('writes COPY with an explicit column list', () => {
    expect(copyOutSql({ schema: 'chat', table: 'messages', columns: ['id', 'body'] })).toBe(
      'copy "chat"."messages" ("id", "body") to stdout',
    );
  });
});

describe('parseTargets', () => {
  const ok = JSON.stringify([
    { name: 'chat', param: '/ott-chat/dev/neon/chat-database-url-direct', include: ['chat'] },
  ]);

  it('reads a target, holding the SSM name only', () => {
    expect(parseTargets(ok)).toEqual([
      { name: 'chat', param: '/ott-chat/dev/neon/chat-database-url-direct', include: ['chat'] },
    ]);
  });

  it('refuses an empty list, a value that is not an SSM name, and a name unsafe for a key', () => {
    expect(() => parseTargets(undefined)).toThrow();
    expect(() => parseTargets('[]')).toThrow();
    expect(() =>
      parseTargets(JSON.stringify([{ name: 'chat', param: 'postgresql://u:p@h/db', include: ['chat'] }])),
    ).toThrow(/SSM name/);
    expect(() => parseTargets(JSON.stringify([{ name: 'Chat/1', param: '/x', include: ['chat'] }]))).toThrow(
      /name/,
    );
  });
});
