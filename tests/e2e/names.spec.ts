import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  AN,
  BINH,
  apiFor,
  conversationList,
  findUser,
  runId,
  signIn,
  thread,
  tokenOf,
} from './support/fixtures';

/**
 * T14 — the names have arrived, and something draws them.
 *
 * T10 put `directPeerDisplayName` on `ConversationDto`, `displayName` on
 * `MemberDto` and a `formerMembers` list beside `items`. Before T14 nothing
 * read any of them: a direct conversation was titled with the literal string
 * "Direct message" and a group run carried no sender label at all. These four
 * tests are what stops that regressing.
 *
 * The first two run against the **real stack** and create their own world, per
 * `support/fixtures.ts`. The last two — a 40-character name, and a name
 * identity could not resolve — stub `GET /api/v1/conversations` **in the
 * browser only**: both are about how a row survives data the seed does not
 * contain, and renaming a seeded user or writing a profile row would leave
 * every other spec on this database looking at it. Nothing here writes
 * anything the test did not create.
 */

/** A UUID anywhere a person's name belongs is the defect T10 and T14 exist to remove. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const MOBILE = { width: 390, height: 844 };

/** 40 characters, with the diacritics that clip at a line-height of 1.25. */
const LONG_VIETNAMESE_NAME = 'Nguyễn Hoàng Phú Trọng Đặng Thị Bích Hằng';

interface StubRow {
  readonly id: string;
  readonly directPeerUserId: string | null;
  readonly directPeerDisplayName: string | null;
}

/**
 * Answers `GET /api/v1/conversations` with one direct row and nothing else, so
 * the assertion is about that row rather than about whichever conversation a
 * previous run happened to leave at the top of the list.
 */
async function stubConversationList(page: Page, row: StubRow): Promise<void> {
  await page.route('**/api/v1/conversations', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: row.id,
          kind: 'direct',
          name: null,
          ownerId: null,
          createdAt: new Date().toISOString(),
          lastMessageAt: new Date().toISOString(),
          lastMessagePreview: 'Chiều nay mình gặp nhau ở thư viện nhé, khoảng ba giờ.',
          lastMessageSenderId: row.directPeerUserId,
          lastMessageSenderDisplayName: row.directPeerDisplayName,
          unreadCount: 4,
          directPeerUserId: row.directPeerUserId,
          directPeerDisplayName: row.directPeerDisplayName,
        },
      ]),
    });
  });
}

test('a direct conversation is titled by the person it is with, in the list and in the header', async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, AN);

  const api = apiFor(page.request, await tokenOf(page));
  const peer = await findUser(api, 'binh');
  expect(peer.displayName).not.toMatch(UUID);

  // A direct conversation is idempotent on the pair (FR-2.1), so re-running
  // this reuses the same row rather than piling up.
  const direct = (await api.post('/conversations', { kind: 'direct', userId: peer.id })) as {
    id: string;
  };

  await page.reload();
  await expect(conversationList(page)).toBeVisible();

  // By href, not by name: a *group* row's preview now reads "Bình Trần: …"
  // (which is the other half of this ticket working), so a name regex over the
  // list matches rows this test does not mean.
  const row = conversationList(page).locator(`a[href="/c/${direct.id}"]`);
  await expect(row).toBeVisible();
  await expect(row).toContainText(peer.displayName);
  // The literal that used to be the title of every direct row, gone from this one.
  await expect(row).not.toContainText('Direct message');
  // A direct row takes no sender prefix — two people, and the title says which.
  await expect(row).not.toContainText(`${peer.displayName}:`);

  await row.click();
  const header = thread(page).locator('header');
  await expect(header).toContainText(peer.displayName);
  await expect(header).not.toContainText('Direct message');

  // No id where a person belongs, in either pane.
  expect(await thread(page).innerText()).not.toMatch(UUID);
  expect(await conversationList(page).innerText()).not.toMatch(UUID);
});

test('a run of messages in a group says who sent it — once, above the run', async ({ browser }) => {
  const id = runId();

  const anPage = await (await browser.newContext()).newPage();
  await signIn(anPage, AN);
  const anApi = apiFor(anPage.request, await tokenOf(anPage));
  const binh = await findUser(anApi, 'binh');

  // Creating a group and adding a member still have no screen — those two go
  // through the same `/api/v1` surface the UI calls, exactly as
  // `chat-flow.spec.ts` does. Sending has a screen, so sending goes through it.
  const conversation = (await anApi.post('/conversations', {
    kind: 'group',
    name: `T14 group ${id}`,
    memberIds: [],
  })) as { id: string };
  await anApi.post(`/conversations/${conversation.id}/members`, { userId: binh.id });

  const binhPage = await (await browser.newContext()).newPage();
  await signIn(binhPage, BINH);

  // Two messages from one person, seconds apart: one run, so the name is
  // expected exactly once however many bubbles it covers.
  const bodies = [`first from binh ${id}`, `second from binh ${id}`];
  await binhPage.goto(`/c/${conversation.id}`);
  for (const body of bodies) {
    await binhPage.getByLabel('Message').fill(body);
    await binhPage.getByRole('button', { name: 'Send' }).click();
    await expect(thread(binhPage).getByText(body, { exact: true })).toBeVisible();
  }
  await expect(thread(binhPage).getByText('Failed to send')).toHaveCount(0);

  await anPage.goto(`/c/${conversation.id}`);
  const pane = thread(anPage);
  for (const body of bodies) await expect(pane.getByText(body, { exact: true })).toBeVisible();

  // Once — a label per bubble would be the noise the brief is against.
  await expect(pane.getByText(binh.displayName, { exact: true })).toHaveCount(1);
  expect((await pane.innerText()).trim()).not.toMatch(UUID);

  // A direct thread must not label runs: same two people, no name over the run.
  const direct = (await anApi.post('/conversations', { kind: 'direct', userId: binh.id })) as {
    id: string;
  };
  const directBody = `direct from binh ${id}`;
  await binhPage.goto(`/c/${direct.id}`);
  await binhPage.getByLabel('Message').fill(directBody);
  await binhPage.getByRole('button', { name: 'Send' }).click();
  await expect(thread(binhPage).getByText(directBody, { exact: true })).toBeVisible();

  await anPage.goto(`/c/${direct.id}`);
  await expect(thread(anPage).getByText(directBody, { exact: true })).toBeVisible();
  // The header names the peer; the run does not. One occurrence, in the header.
  await expect(thread(anPage).getByText(binh.displayName, { exact: true })).toHaveCount(1);
});

test('a 40-character Vietnamese name ellipses instead of pushing the time off the row', async ({
  browser,
}) => {
  const page = await (await browser.newContext({ viewport: MOBILE })).newPage();
  await stubConversationList(page, {
    id: '11111111-1111-4111-8111-111111111111',
    directPeerUserId: '22222222-2222-4222-8222-222222222222',
    directPeerDisplayName: LONG_VIETNAMESE_NAME,
  });
  await signIn(page, AN);

  const row = conversationList(page).getByRole('link').first();
  await expect(row).toBeVisible();

  const title = row.locator('[title]').first();
  await expect(title).toHaveAttribute('title', LONG_VIETNAMESE_NAME);

  // Truncated, not wrapped and not widened: the box is narrower than the text.
  const truncated = await title.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
  expect(truncated, 'the name should be clipped by its own box').toBe(true);

  // One line, with room for diacritics: `--leading-vn` (1.6) over a 15px name
  // is ~24px, and two lines would be ~48. Anything at or above 40 has wrapped.
  const titleHeight = (await title.boundingBox())?.height ?? 0;
  expect(titleHeight).toBeGreaterThan(0);
  expect(titleHeight).toBeLessThan(40);

  // The time and the unread badge stayed put, and stayed on screen.
  const time = row.locator('time');
  await expect(time).toBeVisible();
  const badge = row.getByLabel('4 unread');
  await expect(badge).toBeVisible();
  for (const control of [time, badge]) {
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(MOBILE.width);
  }

  // And the page itself did not grow sideways.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test('a peer identity has no name for falls back to one wording, never to an id', async ({ browser }) => {
  const peerId = '33333333-3333-4333-8333-333333333333';
  const page = await (await browser.newContext({ viewport: MOBILE })).newPage();
  await stubConversationList(page, {
    id: '44444444-4444-4444-8444-444444444444',
    directPeerUserId: peerId,
    directPeerDisplayName: null,
  });
  await signIn(page, AN);

  const list = conversationList(page);
  await expect(list.getByRole('link').first()).toBeVisible();

  const text = (await list.innerText()).trim();
  expect(text).not.toContain(peerId);
  expect(text).not.toMatch(UUID);
  expect(text).toContain('Unknown user');
});

/**
 * The thread, from a stubbed world (T14).
 *
 * Everything below is drawn from `MemberPageDto` — `items` **and**
 * `formerMembers` — rather than from the message, which is what the task asked
 * for and what `ReadIndicator` will still need after T13's `senderDisplayName`
 * lands. Every stubbed message therefore carries `senderDisplayName: null`: if
 * a name appears above a run, the lookup put it there and nothing else could
 * have. A live stack cannot stage the interesting half of this — a sender who
 * has since **left** the group — without removing a member and leaving the
 * database in that state for every other spec on it.
 */
const GROUP_ID = '55555555-5555-4555-8555-555555555555';
const DIRECT_ID = '66666666-6666-4666-8666-666666666666';
const PEER_ID = '77777777-7777-4777-8777-777777777777';
const DEPARTED_ID = '88888888-8888-4888-8888-888888888888';
const NAMELESS_ID = '99999999-9999-4999-8999-999999999999';

const PEER_NAME = 'Nguyễn Hoàng An';
const DEPARTED_NAME = 'Trần Thị Bình';

const member = (userId: string, displayName: string | null, lastReadSeq = 0) => ({
  userId,
  role: 'member',
  joinedAtSeq: 0,
  lastReadSeq,
  displayName,
});

const stubMessage = (conversationId: string, seq: number, senderId: string, body: string) => ({
  id: `${conversationId}-${seq}`,
  conversationId,
  senderId,
  // Deliberately null: the name on screen has to come from the members lookup.
  senderDisplayName: null,
  kind: 'text',
  body,
  clientMsgId: `${conversationId}-${seq}`,
  seq,
  createdAt: new Date(Date.now() - (10 - seq) * 60_000).toISOString(),
});

async function stubThreadWorld(page: Page, callerId: string): Promise<void> {
  const conversationRow = (id: string, kind: 'group' | 'direct') => ({
    id,
    kind,
    name: kind === 'group' ? 'Lớp CO5185' : null,
    ownerId: kind === 'group' ? PEER_ID : null,
    createdAt: new Date().toISOString(),
    lastMessageAt: new Date().toISOString(),
    lastMessagePreview: 'Chiều nay mình gặp nhau ở thư viện nhé.',
    lastMessageSenderId: PEER_ID,
    lastMessageSenderDisplayName: kind === 'group' ? PEER_NAME : null,
    unreadCount: 0,
    directPeerUserId: kind === 'direct' ? PEER_ID : null,
    directPeerDisplayName: kind === 'direct' ? PEER_NAME : null,
  });

  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/v1', '');
    const method = route.request().method();

    if (method === 'GET' && path === '/conversations') {
      return route.fulfill(json([conversationRow(GROUP_ID, 'group'), conversationRow(DIRECT_ID, 'direct')]));
    }
    if (method === 'GET' && path === `/conversations/${GROUP_ID}/messages`) {
      return route.fulfill(
        json({
          items: [
            // One run of two from the peer, then one from somebody who has
            // since left, then one from a user identity cannot name.
            stubMessage(GROUP_ID, 4, NAMELESS_ID, 'Mình mới vào lớp hôm nay.'),
            stubMessage(GROUP_ID, 3, DEPARTED_ID, 'Mình rời nhóm nhé, cảm ơn mọi người.'),
            stubMessage(GROUP_ID, 2, PEER_ID, 'Mang theo laptop nữa nhé.'),
            stubMessage(GROUP_ID, 1, PEER_ID, 'Chiều nay mình gặp nhau ở thư viện nhé.'),
          ],
          nextBeforeSeq: null,
        }),
      );
    }
    if (method === 'GET' && path === `/conversations/${DIRECT_ID}/messages`) {
      return route.fulfill(
        json({
          items: [
            stubMessage(DIRECT_ID, 2, PEER_ID, 'Ừ, hẹn gặp lại.'),
            stubMessage(DIRECT_ID, 1, callerId, 'Chào An, khoẻ không?'),
          ],
          nextBeforeSeq: null,
        }),
      );
    }
    if (method === 'GET' && path.endsWith('/members')) {
      return route.fulfill(
        json({
          items: [member(callerId, 'Bạn', 4), member(PEER_ID, PEER_NAME, 4), member(NAMELESS_ID, null, 0)],
          // Names only — never counted, never a reader.
          formerMembers: [member(DEPARTED_ID, DEPARTED_NAME, 99)],
        }),
      );
    }
    if (method === 'PUT' && path.endsWith('/read')) return route.fulfill({ status: 204, body: '' });
    return route.fallback();
  });
}

test('a group run is labelled by its sender — including a sender who has left', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: MOBILE })).newPage();
  await signIn(page, AN);
  const callerId = (await findUser(apiFor(page.request, await tokenOf(page)), 'an')).id;

  await stubThreadWorld(page, callerId);
  await page.goto(`/c/${GROUP_ID}`);
  const pane = thread(page);
  await expect(pane.getByText('Mang theo laptop nữa nhé.', { exact: true })).toBeVisible();

  // Once for the run of two, from `items`.
  await expect(pane.getByText(PEER_NAME, { exact: true })).toHaveCount(1);
  // And once for the message from somebody who has since left — the whole
  // reason the lookup spans `formerMembers`.
  await expect(pane.getByText(DEPARTED_NAME, { exact: true })).toHaveCount(1);
  // A member identity has no profile row for gets the one fallback wording.
  await expect(pane.getByText('Unknown user', { exact: true })).toHaveCount(1);

  const text = await pane.innerText();
  expect(text).not.toMatch(UUID);
  // "N members" counts `items` and only `items`: three, not four.
  await expect(pane.getByText('3 members')).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test('a direct thread names the person in its header and never above a run', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: MOBILE })).newPage();
  await signIn(page, AN);
  const callerId = (await findUser(apiFor(page.request, await tokenOf(page)), 'an')).id;

  await stubThreadWorld(page, callerId);
  await page.goto(`/c/${DIRECT_ID}`);
  const pane = thread(page);
  await expect(pane.getByText('Ừ, hẹn gặp lại.', { exact: true })).toBeVisible();

  // Exactly one occurrence, and it is the header — not a label over the run.
  await expect(pane.getByText(PEER_NAME, { exact: true })).toHaveCount(1);
  await expect(pane.getByRole('banner').or(pane.locator('header')).getByText(PEER_NAME)).toBeVisible();
  expect(await pane.innerText()).not.toContain('Direct message');
});
