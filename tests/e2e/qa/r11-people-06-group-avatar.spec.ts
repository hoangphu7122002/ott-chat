import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { register, signInAs, raw, apiFor } from './r11-people-support';
import { send } from './sweep-support';
import { solidPng } from './avatar-support';

const conv = (p: Page) => p.getByRole('region', { name: 'Conversation' });
const list = (p: Page) => p.getByRole('complementary', { name: 'Conversations' });
const imgs = (scope: Locator) =>
  scope
    .locator('img')
    .evaluateAll((els) =>
      (els as HTMLImageElement[])
        .filter((e) => e.src.includes('/avatars/'))
        .map((e) => ({ src: e.src, w: e.naturalWidth, h: e.naturalHeight })),
    );

test('group avatar: owner sets it from info drawer; member sees it; member has no control', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'ga');
  const b = await register(request, 'gb');
  const apiA = apiFor(request, a.token);
  const g = (await apiA.post('/conversations', {
    kind: 'group',
    name: `gav-${Date.now()}`,
    memberIds: [b.id],
  })) as { id: string };
  await send(apiA, g.id, 'gav-hello');
  const errs: string[] = [];
  const pa = await signInAs(browser, a.email, errs);
  await pa.goto(`/c/${g.id}/info`);
  const photo = pa.getByRole('region', { name: 'Group photo' });
  await photo
    .getByLabel('Choose a photo')
    .setInputFiles({ name: 'g.jpg', mimeType: 'image/png', buffer: solidPng(900, 1400, [200, 30, 150]) });
  await pa.getByRole('button', { name: 'Use photo' }).click();
  await expect(pa.getByRole('status').filter({ hasText: 'Photo updated.' })).toBeVisible({ timeout: 15000 });
  const conv1 = JSON.parse((await raw(request, b.token, 'GET', '/conversations')).body) as {
    id: string;
    avatarUrl: string | null;
  }[];
  const url = conv1.find((c) => c.id === g.id)!.avatarUrl;
  console.log('group avatarUrl', url);
  expect(url).toMatch(new RegExp(`/avatars/conversations/${g.id}/`));

  const pb = await signInAs(browser, b.email, errs);
  await pb.goto(`/c/${g.id}/info`);
  await expect(pb.getByRole('region', { name: 'Conversation info' })).toBeVisible();
  await pb.waitForTimeout(3000);
  await expect(pb.getByRole('region', { name: 'Group photo' })).toHaveCount(0);
  await expect(
    pb.getByRole('region', { name: 'Conversation info' }).getByLabel('Choose a photo'),
  ).toHaveCount(0);
  await expect(
    pb
      .getByRole('region', { name: 'Conversation info' })
      .getByRole('button', { name: /Change photo|Remove photo/ }),
  ).toHaveCount(0);
  const where = { list: await imgs(list(pb)), thread: await imgs(conv(pb)) };
  console.log('member sees group avatar', JSON.stringify(where));
  await pb.screenshot({ path: 'test-results/r11-people-06-member.png' });
  expect(where.list.length + where.thread.length).toBeGreaterThan(0);
  for (const i of [...where.list, ...where.thread]) {
    expect(i.src).toBe(url);
    expect(Math.max(i.w, i.h)).toBeLessThanOrEqual(512);
    expect(i.w).toBe(i.h);
  }
  // system line?
  console.log(
    'member thread text',
    (await conv(pb).getByRole('region', { name: 'Chat history' }).innerText()).replace(/\n/g, ' | '),
  );
});

test('group avatar API: member upload-url 403; PATCH with other group key / user key / foreign prefix refused', async ({
  request,
}) => {
  const a = await register(request, 'ha');
  const b = await register(request, 'hb');
  const apiA = apiFor(request, a.token);
  const g1 = (await apiA.post('/conversations', {
    kind: 'group',
    name: `g1-${Date.now()}`,
    memberIds: [b.id],
  })) as { id: string };
  const g2 = (await apiA.post('/conversations', {
    kind: 'group',
    name: `g2-${Date.now()}`,
    memberIds: [],
  })) as { id: string };
  const png = solidPng(16, 16, [1, 100, 1]);
  const body = { contentType: 'image/png', sizeBytes: png.length };

  const member = await raw(request, b.token, 'POST', `/conversations/${g1.id}/avatar/upload-url`, body);
  console.log('member upload-url', member.status, member.body);
  expect(member.status).toBe(403);

  const upload = async (token: string, path: string) => {
    const r = await raw(request, token, 'POST', path, body);
    expect(r.status, r.body).toBeLessThan(300);
    const u = JSON.parse(r.body) as { url: string; fields: Record<string, string>; key: string };
    const s3 = await request.post(u.url, {
      multipart: { ...u.fields, file: { name: 'x.png', mimeType: 'image/png', buffer: png } },
    });
    expect(s3.status()).toBeLessThan(300);
    return u.key;
  };
  const g2key = await upload(a.token, `/conversations/${g2.id}/avatar/upload-url`);
  const g1key = await upload(a.token, `/conversations/${g1.id}/avatar/upload-url`);
  const userKey = await upload(a.token, '/me/avatar/upload-url');
  const bUserKey = await upload(b.token, '/me/avatar/upload-url');
  const r1 = await raw(request, a.token, 'PATCH', `/conversations/${g1.id}`, { avatarKey: g2key });
  const r2 = await raw(request, a.token, 'PATCH', `/conversations/${g1.id}`, { avatarKey: userKey });
  const r3 = await raw(request, a.token, 'PATCH', `/conversations/${g1.id}`, { avatarKey: bUserKey });
  const r4 = await raw(request, a.token, 'PATCH', `/conversations/${g1.id}`, {
    avatarKey: `avatars/conversations/${g1.id}/../../users/${b.id}/x.webp`,
  });
  const r5 = await raw(request, b.token, 'PATCH', `/conversations/${g1.id}`, { avatarKey: g1key });
  const r6 = await raw(request, a.token, 'PATCH', `/conversations/${g1.id}`, {
    avatarKey: `avatars/conversations/${g1.id}/does-not-exist.webp`,
  });
  const r7 = await raw(request, a.token, 'PATCH', `/conversations/${g1.id}`, {
    avatarUrl: 'https://evil.example.com/g.png',
  });
  const r8 = await raw(request, a.token, 'PATCH', '/me', { avatarKey: g1key });
  for (const [n, r] of Object.entries({
    otherGroupKey: r1,
    ownUserKey: r2,
    otherUserKey: r3,
    traversal: r4,
    memberPatch: r5,
    missingObject: r6,
    freeTextUrl: r7,
    groupKeyOnMe: r8,
  }))
    console.log(n, r.status, r.body);
  for (const r of [r1, r2, r3, r4, r5, r6, r8]) expect(r.status).toBeGreaterThanOrEqual(400);
  const after = JSON.parse((await raw(request, a.token, 'GET', '/conversations')).body) as {
    id: string;
    avatarUrl: string | null;
  }[];
  console.log('g1 avatar after probes', after.find((c) => c.id === g1.id)!.avatarUrl);
  // sanity: the valid key works
  const ok = await raw(request, a.token, 'PATCH', `/conversations/${g1.id}`, { avatarKey: g1key });
  console.log('valid', ok.status, ok.body.slice(0, 200));
  expect(ok.status).toBeLessThan(300);
});
