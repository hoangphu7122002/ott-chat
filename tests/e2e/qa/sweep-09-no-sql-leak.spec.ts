import { test, expect } from '@playwright/test';
import { register, apiFor, direct, send } from './sweep-support';

/** W-14: malformed input must be 4xx, and no response body may carry SQL / driver text. */
const LEAK =
  /select |insert |update |delete from|where |relation |syntax|invalid input syntax|violates|constraint|column |pg_|postgres|sqlstate|duplicate key|22P02|23505|uuid:|at character|ECONN|stack|\.ts:\d+/i;

test('W-14 malformed inputs: 4xx, no SQL/driver text in any body', async ({ request }) => {
  const a = await register(request, 'leakA');
  const b = await register(request, 'leakB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const g = (await apiA.post('/conversations', { kind: 'group', name: 'leak', memberIds: [] })) as {
    id: string;
  };
  const m = await send(apiA, conv, 'x');
  const H = { Authorization: `Bearer ${a.token}` };
  const probes: [string, string, unknown?][] = [
    ['post', '/conversations', { kind: 'direct', userId: 'not-a-uuid' }],
    ['post', '/conversations', { kind: 'direct', userId: '00000000-0000-0000-0000-000000000000' }],
    ['post', '/conversations', { kind: 'group', name: 'x', memberIds: ['nope', 123] }],
    ['post', '/conversations', { kind: 'group', name: 'x'.repeat(10000), memberIds: [] }],
    ['post', `/conversations/${g.id}/members`, { userId: 'not-a-uuid' }],
    ['post', `/conversations/${g.id}/members`, { userId: '00000000-0000-0000-0000-000000000000' }],
    ['delete', `/conversations/${g.id}/members/not-a-uuid`],
    ['post', `/conversations/${g.id}/owner`, { userId: 'not-a-uuid' }],
    ['post', `/conversations/${conv}/messages`, { kind: 'text', body: 'x', clientMsgId: 'not-a-uuid' }],
    [
      'post',
      `/conversations/${conv}/messages`,
      { kind: 'bogus', body: 'x', clientMsgId: crypto.randomUUID() },
    ],
    [
      'post',
      `/conversations/${conv}/messages`,
      { kind: 'text', body: 'nul\u0000byte', clientMsgId: crypto.randomUUID() },
    ],
    ['get', `/conversations/${conv}/messages?before=abc&limit=xyz`],
    ['get', `/conversations/${conv}/messages?before=99999999999999999999999`],
    ['get', `/conversations/${conv}/messages?limit=-5`],
    ['patch', `/conversations/${conv}/messages/not-a-uuid`, {}],
    ['put', `/conversations/${conv}/messages/not-a-uuid/reactions`, { code: 'heart' }],
    ['put', `/conversations/${conv}/messages/${m.id}/reactions`, { code: "'; drop table x; --" }],
    ['delete', `/conversations/${conv}/messages/not-a-uuid/reactions`],
    ['put', `/conversations/${conv}/read`, { seq: 'abc' }],
    ['put', `/conversations/${conv}/read`, { seq: 1e30 }],
    ['patch', `/conversations/not-a-uuid`, { name: 'x' }],
    ['get', `/conversations/not-a-uuid/members`],
    ['get', `/presence/not-a-uuid`],
    ['get', `/sync?since=1e40`],
    ['post', '/contacts', { contactId: 'not-a-uuid' }],
    ['post', '/contacts', { userId: 'not-a-uuid' }],
    ['post', '/contacts', { userId: '00000000-0000-0000-0000-000000000000' }],
    ['delete', '/contacts/not-a-uuid'],
    ['get', `/users?q=${encodeURIComponent("%' OR 1=1 --")}`],
    ['get', `/users?q=${encodeURIComponent('\\')}`],
    ['patch', '/me', { displayName: 123 }],
    ['patch', '/me', { displayName: 'x'.repeat(100000) }],
    ['post', `/conversations/${conv}/media/upload-url`, { contentType: 'x/y', sizeBytes: 'big' }],
    ['get', `/conversations/${conv}/media/view-url?key=${encodeURIComponent("../../etc'")}`],
  ];
  const bad: string[] = [];
  const table: string[] = [];
  for (const [method, path, data] of probes) {
    const r = await request.fetch(`/api/v1${path}`, {
      method,
      headers: H,
      ...(data !== undefined && { data }),
    });
    const text = await r.text();
    table.push(`${r.status()} ${method} ${path.slice(0, 70)} :: ${text.slice(0, 120)}`);
    if (r.status() >= 500) bad.push(`5xx ${r.status()} ${method} ${path}: ${text.slice(0, 200)}`);
    if (LEAK.test(text)) bad.push(`LEAK ${r.status()} ${method} ${path}: ${text.slice(0, 300)}`);
  }
  console.log(table.join('\n'));
  console.log('BAD:\n' + bad.join('\n'));
  expect(bad).toEqual([]);
});
