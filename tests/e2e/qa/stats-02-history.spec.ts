import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { signedInPage, tokenOf, apiFor, groupWith, runId, AN, BINH } from '@e2e/support/fixtures';
import type { Api } from '@e2e/support/fixtures';

const OUT = tmpdir();

interface Msg {
  readonly id: string;
  readonly body: string;
  readonly seq: number;
  readonly clientMsgId?: string;
}
interface Page_ {
  readonly items: Msg[];
  readonly nextBeforeSeq?: number | null;
}

async function send(api: Api, cid: string, body: string, clientMsgId: string): Promise<Msg> {
  return (await api.post(`/conversations/${cid}/messages`, { kind: 'text', body, clientMsgId })) as Msg;
}

test('FR-3.2: scrolling up loads the previous 50, keyed by seq — nothing skipped or repeated', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const cid = await groupWith(api, `qa-hist-${id}`, [BINH]);

  const sent: Msg[] = [];
  for (let i = 0; i < 65; i++) {
    sent.push(await send(api, cid, `m-${id}-${String(i).padStart(3, '0')}`, crypto.randomUUID()));
  }
  const sentSeqs = sent.map((m) => m.seq);

  // FR-3.3: the server assigns a strictly increasing seq in the order it accepted the writes.
  expect([...sentSeqs].sort((a, b) => a - b)).toEqual(sentSeqs);
  expect(new Set(sentSeqs).size).toBe(65);

  // FR-3.2: page backwards, 50 at a time, keyed by seq.
  const collected: number[] = [];
  const pages: Page_[] = [];
  let cursor: number | null | undefined;
  for (let p = 0; p < 6; p++) {
    // The response advertises the cursor as `nextBeforeSeq`; the query parameter
    // the server actually honours is `before` (see stats-04 for that mismatch).
    const q = cursor === undefined || cursor === null ? '' : `&before=${cursor}`;
    const page = (await api.get(`/conversations/${cid}/messages?limit=50${q}`)) as Page_;
    pages.push(page);
    collected.push(...page.items.map((m) => m.seq));
    console.log(
      `page ${p}: n=${page.items.length} hi=${page.items[0]?.seq} lo=${page.items.at(-1)?.seq} nextBeforeSeq=${String(page.nextBeforeSeq)}`,
    );
    cursor = page.nextBeforeSeq;
    if (cursor === undefined || cursor === null) break;
  }
  writeFileSync(`${OUT}/history-pages.json`, JSON.stringify(pages, null, 2));

  const mine = collected.filter((s) => sentSeqs.includes(s));
  const dupes = mine.filter((s, i) => mine.indexOf(s) !== i);
  const missing = sentSeqs.filter((s) => !collected.includes(s));

  console.log('collected total:', collected.length, 'mine:', mine.length);
  console.log('REPEATED seqs:', JSON.stringify([...new Set(dupes)]));
  console.log('SKIPPED seqs:', JSON.stringify(missing));

  expect({ repeated: [...new Set(dupes)], skipped: missing }).toEqual({ repeated: [], skipped: [] });
});

test('FR-3.3: order is by server seq, not arrival — concurrent sends still read back sorted', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const cid = await groupWith(api, `qa-order-${id}`, [BINH]);

  // Fire 20 in parallel so arrival order at the DB is not the request order.
  const acks = (await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      send(api, cid, `p-${id}-${String(i).padStart(2, '0')}`, crypto.randomUUID()),
    ),
  )) as Msg[];

  const page = (await api.get(`/conversations/${cid}/messages?limit=50`)) as Page_;
  const read = page.items;
  const seqs = read.map((m) => m.seq);
  console.log('read seqs:', seqs.join(','));

  // Whatever order they arrived in, every ack's seq must be unique and the
  // page must be sorted by seq (descending newest-first, as page 1 showed).
  expect(new Set(acks.map((a) => a.seq)).size).toBe(20);
  const sortedDesc = [...seqs].sort((a, b) => b - a);
  expect(seqs).toEqual(sortedDesc);
  // every ack's seq must be present exactly once in the page the server returns
  const acked = acks.map((a) => a.seq).sort((a, b) => a - b);
  expect(seqs.filter((s) => acked.includes(s)).sort((a, b) => a - b)).toEqual(acked);
});

test('FR-3.8: a resend with the same clientMsgId does not create a second message', async ({
  browser,
  request,
}) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const api = apiFor(request, await tokenOf(an));
  const cid = await groupWith(api, `qa-dupe-${id}`, [BINH]);

  const clientMsgId = crypto.randomUUID();
  const body = `dupe-${id}`;
  const first = await send(api, cid, body, clientMsgId);
  const second = await send(api, cid, body, clientMsgId);
  const third = (await api.post(`/conversations/${cid}/messages`, {
    kind: 'text',
    body: `${body}-DIFFERENT-BODY-SAME-ID`,
    clientMsgId,
  })) as Msg;

  console.log('first :', JSON.stringify(first));
  console.log('second:', JSON.stringify(second));
  console.log('third :', JSON.stringify(third));

  const page = (await api.get(`/conversations/${cid}/messages?limit=50`)) as Page_;
  const rows = page.items.filter((m) => m.body.startsWith(`dupe-${id}`));
  console.log('rows in conversation:', rows.length, JSON.stringify(rows.map((m) => [m.seq, m.body])));

  expect(second.seq).toBe(first.seq);
  expect(second.id).toBe(first.id);
  expect(third.seq).toBe(first.seq);
  expect(rows.length).toBe(1);
});
