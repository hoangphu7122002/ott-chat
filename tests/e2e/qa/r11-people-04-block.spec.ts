import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { register, signInAs, raw, main, apiFor, contactIds } from './r11-people-support';
import { direct, send } from './sweep-support';

const nameOf = (email: string) => email.split('@')[0]!;
const conv = (p: Page) => p.getByRole('region', { name: 'Conversation' });
const norm = (s: string) => s.replace(/"(id|clientMsgId|requestId|traceId)":"[^"]*"/g, '"$1":"*"');

async function tryUiSend(p: Page, dm: string, body: string): Promise<string> {
  await p.goto(`/c/${dm}`);
  await expect(conv(p)).toBeVisible();
  await p.waitForTimeout(1500);
  const before = (await conv(p).innerText()).replace(/\n+/g, ' | ');
  const box = conv(p).getByRole('textbox', { name: 'Message' });
  if ((await box.count()) > 0 && (await box.isEditable())) {
    await box.fill(body);
    await box.press('Enter');
    await p.waitForTimeout(2500);
  }
  const after = (await conv(p).innerText()).replace(/\n+/g, ' | ');
  return `BEFORE: ${before}\nAFTER: ${after}`;
}

test('block: neutral, symmetric refusal in DM (UI + API); groups keep working; unblock restores DM not friendship', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'ka');
  const b = await register(request, 'kb');
  const apiA = apiFor(request, a.token);
  const apiB = apiFor(request, b.token);
  await raw(request, a.token, 'POST', '/friend-requests', { userId: b.id });
  await raw(request, b.token, 'POST', '/friend-requests', { userId: a.id });
  const dm = await direct(apiA, b.id);
  await send(apiA, dm, 'pre-block-a');
  await send(apiB, dm, 'pre-block-b');
  const g = (await apiA.post('/conversations', {
    kind: 'group',
    name: `blk-grp-${Date.now()}`,
    memberIds: [b.id],
  })) as { id: string };

  const errs: string[] = [];
  const pa = await signInAs(browser, a.email, errs);
  const pb = await signInAs(browser, b.email, errs);
  await pa.goto(`/u/${b.id}`);
  await main(pa).getByRole('button', { name: 'Block' }).click();
  await pa.getByRole('alertdialog').getByRole('button', { name: 'Block' }).click();
  await expect(main(pa).getByText('You blocked this person')).toBeVisible();

  // friendship ended
  expect(await contactIds(request, a.token)).not.toContain(b.id);
  expect(await contactIds(request, b.token)).not.toContain(a.id);

  // UI both directions
  const uiA = await tryUiSend(pa, dm, 'after-block-from-blocker');
  const uiB = await tryUiSend(pb, dm, 'after-block-from-blocked');
  console.log('UI blocker:\n' + uiA + '\nUI blocked:\n' + uiB);
  await pa.screenshot({ path: 'test-results/r11-people-04-blocker.png' });
  await pb.screenshot({ path: 'test-results/r11-people-04-blocked.png' });

  // API: send both directions
  const sA = await raw(request, a.token, 'POST', `/conversations/${dm}/messages`, {
    kind: 'text',
    body: 'x',
    clientMsgId: crypto.randomUUID(),
  });
  const sB = await raw(request, b.token, 'POST', `/conversations/${dm}/messages`, {
    kind: 'text',
    body: 'x',
    clientMsgId: crypto.randomUUID(),
  });
  console.log('API send blocker', sA.status, sA.body);
  console.log('API send blocked', sB.status, sB.body);
  // API: open DM both directions
  const oA = await raw(request, a.token, 'POST', '/conversations', { kind: 'direct', userId: b.id });
  const oB = await raw(request, b.token, 'POST', '/conversations', { kind: 'direct', userId: a.id });
  console.log('API open blocker', oA.status, oA.body);
  console.log('API open blocked', oB.status, oB.body);
  // friend request both directions
  const fA = await raw(request, a.token, 'POST', '/friend-requests', { userId: b.id });
  const fB = await raw(request, b.token, 'POST', '/friend-requests', { userId: a.id });
  console.log('API friend blocker', fA.status, fA.body);
  console.log('API friend blocked', fB.status, fB.body);
  // reading history of DM
  const hA = await raw(request, a.token, 'GET', `/conversations/${dm}/messages?limit=10`);
  const hB = await raw(request, b.token, 'GET', `/conversations/${dm}/messages?limit=10`);
  console.log('API history', hA.status, hB.status);

  // messages never stored
  expect(uiA + uiB).not.toMatch(/after-block-from-(blocker|blocked) \|[^|]*\d\d:\d\d/);

  // Groups keep working both ways
  expect(
    (
      await raw(request, a.token, 'POST', `/conversations/${g.id}/messages`, {
        kind: 'text',
        body: 'grp-a',
        clientMsgId: crypto.randomUUID(),
      })
    ).status,
  ).toBe(201);
  expect(
    (
      await raw(request, b.token, 'POST', `/conversations/${g.id}/messages`, {
        kind: 'text',
        body: 'grp-b',
        clientMsgId: crypto.randomUUID(),
      })
    ).status,
  ).toBe(201);
  await pb.goto(`/c/${g.id}`);
  await conv(pb).getByRole('textbox', { name: 'Message' }).fill('grp-ui-b');
  await conv(pb).getByRole('textbox', { name: 'Message' }).press('Enter');
  await pa.goto(`/c/${g.id}`);
  await expect(conv(pa).getByText('grp-ui-b', { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(conv(pa).getByText('grp-b', { exact: true })).toBeVisible();

  const results = { sA, sB, oA, oB, fA, fB };
  // symmetric
  expect(sA.status).toBe(403);
  expect(sB.status).toBe(403);
  expect(norm(sA.body)).toBe(norm(sB.body));
  expect(oA.status).toBe(oB.status);
  expect(norm(oA.body)).toBe(norm(oB.body));
  expect(fA.status).toBe(fB.status);
  expect(norm(fA.body)).toBe(norm(fB.body));
  expect(JSON.stringify(results)).not.toMatch(/blocked you|you were blocked|blocker/i);

  // Unblock (UI) — DM restored, friendship not
  await pa.goto(`/u/${b.id}`);
  await main(pa).getByRole('button', { name: 'Unblock' }).click();
  await expect(main(pa).getByRole('button', { name: 'Add friend' })).toBeVisible();
  expect(
    (
      await raw(request, a.token, 'POST', `/conversations/${dm}/messages`, {
        kind: 'text',
        body: 'unblocked-a',
        clientMsgId: crypto.randomUUID(),
      })
    ).status,
  ).toBe(201);
  await pb.goto(`/c/${dm}`);
  await conv(pb).getByRole('textbox', { name: 'Message' }).fill('unblocked-ui-b');
  await conv(pb).getByRole('textbox', { name: 'Message' }).press('Enter');
  await pa.goto(`/c/${dm}`);
  await expect(conv(pa).getByText('unblocked-ui-b', { exact: true })).toBeVisible({ timeout: 10000 });
  expect(await contactIds(request, a.token)).not.toContain(b.id);
  expect(await contactIds(request, b.token)).not.toContain(a.id);
  const pr = JSON.parse((await raw(request, a.token, 'GET', `/users/${b.id}`)).body);
  expect(pr.friendship).toBe('none');
  console.log('errs', errs);
});

test('block: UI messages shown to blocker vs blocked are identical', async ({ browser, request }) => {
  const a = await register(request, 'na');
  const b = await register(request, 'nb');
  const apiA = apiFor(request, a.token);
  const dm = await direct(apiA, b.id);
  await send(apiA, dm, 'hi-before');
  expect((await raw(request, a.token, 'PUT', `/blocks/${b.id}`)).status).toBeLessThan(300);
  const errs: string[] = [];
  const pa = await signInAs(browser, a.email, errs);
  const pb = await signInAs(browser, b.email, errs);
  const noticeOf = async (p: Page, body: string) => {
    await p.goto(`/c/${dm}`);
    await expect(conv(p).getByText('hi-before', { exact: true })).toBeVisible();
    await p.waitForTimeout(1000);
    const box = conv(p).getByRole('textbox', { name: 'Message' });
    const editable = (await box.count()) > 0 && (await box.isEditable());
    if (editable) {
      await box.fill(body);
      await box.press('Enter');
      await p.waitForTimeout(2500);
    }
    const alerts = await p.getByRole('alert').allInnerTexts();
    const statuses = await p.getByRole('status').allInnerTexts();
    const notice = await p.getByText('You can’t message this person right now.').count();
    return { editable, alerts, statuses: statuses.filter((s) => s.trim()), notice };
  };
  const nA = await noticeOf(pa, 'blk-a');
  const nB = await noticeOf(pb, 'blk-b');
  console.log('blocker notices', JSON.stringify(nA));
  console.log('blocked notices', JSON.stringify(nB));
  expect(nA.editable).toBe(nB.editable);
  expect(nA.notice).toBe(nB.notice);
  expect(nA.alerts.map((s) => s.replace(/blk-a/g, 'X'))).toEqual(
    nB.alerts.map((s) => s.replace(/blk-b/g, 'X')),
  );
  expect(nA.notice + nA.alerts.length).toBeGreaterThan(0);
  // B's view must not show "blocked"
  const bText = await conv(pb).innerText();
  expect(bText).not.toMatch(/blocked/i);
  // B tries Add friend on A's profile
  await pb.goto(`/u/${a.id}`);
  await main(pb).getByRole('button', { name: 'Add friend' }).click();
  await pb.waitForTimeout(2000);
  const after = await main(pb).innerText();
  console.log('blocked person pressing Add friend →', after.replace(/\n/g, ' | '));
  expect(after).not.toMatch(/blocked/i);
});

test('block: "Message" from search (open DM) — same neutral text both directions', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'oa');
  const b = await register(request, 'ob');
  expect((await raw(request, a.token, 'PUT', `/blocks/${b.id}`)).status).toBeLessThan(300);
  const errs: string[] = [];
  const out: string[] = [];
  for (const [me, other] of [
    [a, b],
    [b, a],
  ] as const) {
    const p = await signInAs(browser, me.email, errs);
    await p.goto('/contacts');
    await p.getByRole('searchbox', { name: 'Find people' }).fill(nameOf(other.email));
    const row = main(p)
      .getByRole('listitem')
      .filter({ hasText: nameOf(other.email) });
    await row.getByRole('button', { name: /^message/ }).click();
    await p.waitForTimeout(2500);
    const txt = [...(await p.getByRole('alert').allInnerTexts()), p.url().replace(/.*5173/, '')].join(' || ');
    out.push(txt.replaceAll(nameOf(other.email), 'OTHER'));
  }
  console.log('blocker:', out[0]);
  console.log('blocked:', out[1]);
  expect(out[0]).toBe(out[1]);
  expect(out.join()).not.toMatch(/blocked/i);
});
