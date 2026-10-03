import { test, expect } from '@playwright/test';
import { dropAdmins, freshAccount, freshAdmin } from '@e2e/qa/r13-admin-support';
import { groupWith } from '@e2e/support/fixtures';
import { call, dropMessages, rid, seedModeration, seedSenderRetracted } from '@e2e/qa/r14-admin-support';
import type { ModPage, ModEntry } from '@e2e/qa/r14-admin-support';

/** Plan §2 item 3: exactly the moderation retractions, newest first, original text, paging. */

const admins: string[] = [];
const msgs: string[] = [];
test.afterAll(() => {
  dropAdmins(admins);
  dropMessages(msgs);
});

async function page(request: Parameters<typeof call>[0], token: string, qs: string): Promise<ModPage> {
  const r = await call(request, 'GET', `/admin/moderation${qs}`, token);
  expect(r.status(), await r.text()).toBe(200);
  return (await r.json()) as ModPage;
}

test('item 3: only moderation retractions, newest first, original text, no dupes across pages', async ({
  request,
}) => {
  test.setTimeout(120000);
  const id = rid();
  const tag = `MOD${id}`;
  const admin = await freshAdmin(request, `r14a${id}`);
  const sender = await freshAccount(request, `r14m${id}`);
  admins.push(admin.id);
  const groupName = `r14grp${id}`;
  const cid = await groupWith(sender.api, groupName, []);
  const dm = (await sender.api.post('/conversations', { kind: 'direct', userId: admin.id })) as {
    id: string;
  };

  const modIds = seedModeration(cid, sender.id, tag, 11);
  const dmIds = seedModeration(dm.id, sender.id, `${tag}dm`, 1, 1);
  const own = seedSenderRetracted(cid, sender.id, tag);
  msgs.push(...modIds, ...dmIds, own);

  // Collect every page with a small limit.
  const seen: ModEntry[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const p: ModPage = await page(
      request,
      admin.token,
      `?limit=4${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    expect(p.items.length).toBeLessThanOrEqual(4);
    seen.push(...p.items);
    cursor = p.nextCursor;
    pages++;
  } while (cursor !== null && pages < 200);

  const ids = seen.map((e) => e.messageId);
  expect(new Set(ids).size, 'no duplicates across pages').toBe(ids.length);
  expect(ids, 'sender-retracted must not be listed').not.toContain(own);
  const mine = seen.filter((e) => modIds.includes(e.messageId) || dmIds.includes(e.messageId));
  expect(mine.length).toBe(12);
  // Newest first overall and our rows in seeded order (index 0 newest).
  const times = seen.map((e) => new Date(e.retractedAt).getTime());
  expect(times).toEqual([...times].sort((x, y) => y - x));
  expect(mine.filter((e) => modIds.includes(e.messageId)).map((e) => e.messageId)).toEqual(modIds);
  // Original text, reason, names.
  const first = seen.find((e) => e.messageId === modIds[0])!;
  expect(first.body).toBe(`${tag} original 0`);
  expect(first.reason).toBe(`${tag} reason 0`);
  expect(first.conversationName).toBe(groupName);
  expect(first.conversationId).toBe(cid);
  expect(first.senderId).toBe(sender.id);
  expect(first.senderName.length).toBeGreaterThan(0);
  const direct = seen.find((e) => e.messageId === dmIds[0])!;
  expect(direct.conversationName).toBeNull();
  // Nothing without a reason or with a sender retraction anywhere in the log.
  for (const e of seen) expect(e.reason.length).toBeGreaterThan(0);
  // The sender-retracted text is not anywhere.
  expect(JSON.stringify(seen)).not.toContain('SENDER-OWN');
});
