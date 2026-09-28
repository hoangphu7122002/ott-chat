import { test, expect } from '@playwright/test';
import { register, apiFor, runId, direct, send } from './sweep-support';

type Page = {
  items: { id: string; seq: number; conversationId: string; body: string }[];
  nextSince: number;
  hasMore: boolean;
};

test('FR-9.3 delta sync: only newer, only mine, pages, rejects bad input', async ({ request }) => {
  const a = await register(request, 'dsA');
  const b = await register(request, 'dsB');
  const c = await register(request, 'dsC');
  const apiA = apiFor(request, a.token);
  const apiB = apiFor(request, b.token);
  const conv = await direct(apiA, b.id);
  const other = await direct(apiFor(request, c.token), a.id); // B is not in this one
  const first = await send(apiA, conv, 'before');
  const tag = runId();
  const later: { id: string; seq: number }[] = [];
  for (let i = 0; i < 5; i++) later.push(await send(i % 2 ? apiB : apiA, conv, `after-${tag}-${i}`));
  const secret = await send(apiFor(request, c.token), other, `secret-${tag}`);

  const get = async (q: string, token = b.token) =>
    request.get(`/api/v1/sync?${q}`, { headers: { Authorization: `Bearer ${token}` } });
  const p = (await (await get(`since=${first.seq}`)).json()) as Page;
  console.log(
    'sync since first ->',
    JSON.stringify({
      n: p.items.length,
      seqs: p.items.map((i) => i.seq),
      nextSince: p.nextSince,
      hasMore: p.hasMore,
    }),
  );
  expect(p.items.map((i) => i.id)).toEqual(later.map((l) => l.id));
  expect(p.items.some((i) => i.id === first.id)).toBe(false);
  expect(JSON.stringify(p)).not.toContain(secret.id);
  expect(p.hasMore).toBe(false);

  // paging
  const p1 = (await (await get(`since=${first.seq}&limit=2`)).json()) as Page;
  const p2 = (await (await get(`since=${p1.nextSince}&limit=2`)).json()) as Page;
  const p3 = (await (await get(`since=${p2.nextSince}&limit=2`)).json()) as Page;
  console.log(
    'pages',
    p1.items.map((i) => i.seq),
    p1.hasMore,
    p2.items.map((i) => i.seq),
    p2.hasMore,
    p3.items.map((i) => i.seq),
    p3.hasMore,
  );
  expect([...p1.items, ...p2.items, ...p3.items].map((i) => i.id)).toEqual(later.map((l) => l.id));
  expect(p1.hasMore && p2.hasMore).toBe(true);
  expect(p3.hasMore).toBe(false);

  // C sees secret, and A sees both conversations
  const pc = (await (await get(`since=0`, c.token)).json()) as Page;
  expect(pc.items.map((i) => i.id)).toContain(secret.id);
  expect(pc.items.some((i) => i.conversationId === conv)).toBe(false);

  // caught up: since = last -> empty
  const pe = (await (await get(`since=${later[4]!.seq}`)).json()) as Page;
  expect(pe.items).toEqual([]);

  const statuses = {
    noAuth: (await request.get(`/api/v1/sync?since=0`)).status(),
    noSince: (await get('')).status(),
    badSince: (await get('since=abc')).status(),
    negLimit: (await get('since=0&limit=-1')).status(),
    hugeLimit: (await get('since=0&limit=100000')).status(),
  };
  console.log('statuses', statuses);
  expect(statuses.noAuth).toBe(401);
  expect(statuses.badSince).toBe(400);
  expect(statuses.negLimit).toBe(400);
  expect([200, 400]).toContain(statuses.hugeLimit);
  expect(statuses.noSince).toBeLessThan(500);
});

test('FR-9.3 "everything changed since": a retraction of an older message shows up in sync', async ({
  request,
}) => {
  const a = await register(request, 'dsrA');
  const b = await register(request, 'dsrB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const old = await send(apiA, conv, `old ${runId()}`);
  const mark = await send(apiA, conv, `mark ${runId()}`);
  const r = await request.patch(`/api/v1/conversations/${conv}/messages/${old.id}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  console.log('retract ->', r.status());
  expect(r.ok()).toBeTruthy();
  const p = (await (
    await request.get(`/api/v1/sync?since=${mark.seq}`, { headers: { Authorization: `Bearer ${b.token}` } })
  ).json()) as { items: { id: string; retractedAt?: string }[] };
  console.log('sync after retract ->', JSON.stringify(p.items));
  expect(
    p.items.find((i) => i.id === old.id)?.retractedAt,
    'retraction of old message is a change since mark',
  ).toBeTruthy();
});

test('FR-9.3 a reaction on an older message shows up in sync; cursor advances past it', async ({
  request,
}) => {
  const a = await register(request, 'dsxA');
  const b = await register(request, 'dsxB');
  const apiA = apiFor(request, a.token);
  const conv = await direct(apiA, b.id);
  const old = await send(apiA, conv, `old ${runId()}`);
  const mark = await send(apiA, conv, `mark ${runId()}`);
  const H = { headers: { Authorization: `Bearer ${b.token}` } };
  const cursor0 = (
    (await (await request.get(`/api/v1/sync?since=${mark.seq}`, H)).json()) as { nextSince: number }
  ).nextSince;
  const r = await request.put(`/api/v1/conversations/${conv}/messages/${old.id}/reactions`, {
    ...H,
    data: { code: 'heart' },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const p = (await (await request.get(`/api/v1/sync?since=${cursor0}`, H)).json()) as {
    items: { id: string; reactions?: unknown[] }[];
    nextSince: number;
  };
  console.log('cursor0', cursor0, 'sync after reaction ->', JSON.stringify(p).slice(0, 400));
  const again = (await (await request.get(`/api/v1/sync?since=${p.nextSince}`, H)).json()) as {
    items: unknown[];
  };
  console.log('sync from new cursor ->', JSON.stringify(again.items));
  expect(JSON.stringify(p.items.find((i) => i.id === old.id)?.reactions ?? [])).toContain('heart');
  expect(again.items).toEqual([]);
});
