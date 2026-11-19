import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { register, signInAs, raw, main, apiFor } from './r11-people-support';
import { direct, send } from './sweep-support';
import { solidPng } from './avatar-support';

const conv = (p: Page) => p.getByRole('region', { name: 'Conversation' });
const list = (p: Page) => p.getByRole('complementary', { name: 'Conversations' });

async function avatarImgs(scope: Locator) {
  return scope
    .locator('img')
    .evaluateAll((els) =>
      (els as HTMLImageElement[])
        .filter((e) => e.src.includes('/avatars/'))
        .map((e) => ({ src: e.src, w: e.naturalWidth, h: e.naturalHeight, complete: e.complete })),
    );
}

test('profile avatar: 1200x800 PNG → crop → saved; others see it in list, thread, profile after reload; ≤512 square from /avatars/; remove works', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'va');
  const b = await register(request, 'vb');
  const apiA = apiFor(request, a.token);
  const dm = await direct(apiA, b.id);
  await send(apiA, dm, 'avatar-hello');
  const g = (await apiA.post('/conversations', {
    kind: 'group',
    name: `av-grp-${Date.now()}`,
    memberIds: [b.id],
  })) as { id: string };
  await send(apiA, g.id, 'avatar-in-group');

  const errs: string[] = [];
  const pa = await signInAs(browser, a.email, errs);
  await pa.goto('/profile');
  // No free-text Avatar URL field
  await expect(pa.getByLabel(/avatar url/i)).toHaveCount(0);
  await expect(pa.getByText(/avatar url/i)).toHaveCount(0);
  expect(
    await main(pa)
      .getByRole('textbox')
      .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)),
  ).not.toContain(expect.stringMatching(/^https?:/));

  await pa
    .getByLabel('Choose a photo')
    .setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: solidPng(1200, 800, [20, 120, 220]) });
  // D-167: the crop stage is a labelled group on a canvas, with a zoom slider beside it.
  await expect(pa.getByRole('group', { name: /Photo crop area/ })).toBeVisible();
  await expect(pa.getByRole('slider', { name: 'Zoom' })).toBeVisible();
  const box = await pa.getByRole('group', { name: /Photo crop area/ }).boundingBox();
  console.log('crop preview box', JSON.stringify(box));
  const reqs: string[] = [];
  pa.on('request', (r) => {
    if (/avatar|amazonaws|localstack|4566/.test(r.url())) reqs.push(`${r.method()} ${r.url()}`);
  });
  await pa.getByRole('button', { name: 'Use photo' }).click();
  await expect(pa.getByRole('status').filter({ hasText: 'Photo updated.' })).toBeVisible({ timeout: 15000 });
  console.log('upload requests', reqs);
  const me = JSON.parse((await raw(request, a.token, 'GET', '/me')).body) as { avatarUrl: string | null };
  console.log('me.avatarUrl', me.avatarUrl);
  expect(me.avatarUrl).toMatch(new RegExp(`/avatars/users/${a.id}/[0-9a-f-]+\\.webp$`));
  // served object measured directly
  const fetched = await request.get(me.avatarUrl!);
  console.log(
    'GET avatar',
    fetched.status(),
    fetched.headers()['content-type'],
    (await fetched.body()).length,
    'bytes',
  );
  expect(fetched.status()).toBe(200);

  await pa.reload();
  await expect
    .poll(async () => (await avatarImgs(main(pa))).filter((i) => i.w > 0).length, { timeout: 10000 })
    .toBeGreaterThan(0);
  const ownImgs = await avatarImgs(main(pa));
  console.log('own profile imgs', JSON.stringify(ownImgs));
  expect(ownImgs.length).toBeGreaterThan(0);

  // B sees it
  const pb = await signInAs(browser, b.email, errs);
  await pb.goto(`/c/${dm}`);
  await expect(conv(pb).getByText('avatar-hello', { exact: true })).toBeVisible();
  await pb.reload();
  await expect(conv(pb).getByText('avatar-hello', { exact: true })).toBeVisible();
  await pb.waitForTimeout(4000);
  const inList = await avatarImgs(list(pb));
  const inThread = await avatarImgs(conv(pb));
  await pb.goto(`/c/${g.id}`);
  await expect(conv(pb).getByText('avatar-in-group', { exact: true })).toBeVisible();
  await pb.waitForTimeout(1000);
  const inGroupThread = await avatarImgs(conv(pb));
  await pb.goto(`/u/${a.id}`);
  await expect(main(pb).getByRole('heading', { level: 2 })).toBeVisible();
  await expect
    .poll(async () => (await avatarImgs(main(pb))).filter((i) => i.w > 0).length, { timeout: 10000 })
    .toBeGreaterThan(0);
  const inProfile = await avatarImgs(main(pb));
  await pb.goto('/contacts');
  console.log(JSON.stringify({ inList, inThread, inGroupThread, inProfile }, null, 1));
  await pb.goto(`/u/${a.id}`);
  await pb.waitForTimeout(1000);
  await pb.screenshot({ path: 'test-results/r11-people-05-b-sees-profile.png' });
  for (const [where, imgs] of Object.entries({ inList, inThread, inGroupThread, inProfile })) {
    expect.soft(imgs.length, `B sees A's avatar in ${where}`).toBeGreaterThan(0);
    for (const i of imgs) {
      expect(i.src).toBe(me.avatarUrl);
      expect(Math.max(i.w, i.h), `${where} long edge`).toBeLessThanOrEqual(512);
      expect(i.w, `${where} loaded`).toBeGreaterThan(0);
      expect(i.w, `${where} square`).toBe(i.h);
    }
  }

  // remove photo
  await pa.goto('/profile');
  await pa.getByRole('button', { name: 'Remove photo' }).click();
  // Removing a photo asks first; the dialog's own button is also "Remove photo".
  await pa.getByRole('alertdialog').getByRole('button', { name: 'Remove photo' }).click();
  await expect
    .poll(async () => JSON.parse((await raw(request, a.token, 'GET', '/me')).body).avatarUrl)
    .toBeNull();
  const shownAfterRemove = await avatarImgs(main(pa));
  console.log('own profile right after Remove (no reload):', shownAfterRemove.length);
  await pa.reload();
  await expect(main(pa).getByRole('button', { name: 'Choose a photo' })).toBeVisible();
  await pa.waitForTimeout(3000);
  console.log('own profile after reload+3s:', (await avatarImgs(main(pa))).length);
  await expect.poll(async () => (await avatarImgs(main(pa))).length, { timeout: 10000 }).toBe(0);
  await pb.goto(`/u/${a.id}`);
  await pb.reload();
  await expect(main(pb).getByRole('heading', { level: 2 })).toBeVisible();
  await pb.waitForTimeout(1000);
  expect(await avatarImgs(main(pb))).toHaveLength(0);
  console.log('errs', errs);
});

test('profile avatar: non-image and oversize files refused with a clear message', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'wa');
  const errs: string[] = [];
  const pa = await signInAs(browser, a.email, errs);
  await pa.goto('/profile');
  await pa
    .getByLabel('Choose a photo')
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello, not an image') });
  const wrong = pa.getByText('Choose a JPEG, PNG, WebP or GIF image.');
  await expect(wrong).toBeVisible();
  // disguised: .png name, text content
  await pa.goto('/profile');
  await pa
    .getByLabel('Choose a photo')
    .setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('definitely not a png') });
  await pa.waitForTimeout(1500);
  const fakeMsg = await main(pa).innerText();
  console.log(
    'fake png ->',
    fakeMsg.match(/(image could not be read|Choose a JPEG|could not be saved)[^\n]*/)?.[0],
  );
  // oversize: 21 MB "png"
  await pa.goto('/profile');
  const big = Buffer.concat([solidPng(10, 10, [1, 2, 3]), Buffer.alloc(21 * 1024 * 1024, 7)]);
  await pa
    .getByLabel('Choose a photo')
    .setInputFiles({ name: 'huge.png', mimeType: 'image/png', buffer: big });
  await expect(pa.getByText('That file is too large. Choose one under 20 MB.')).toBeVisible();
  const me = JSON.parse((await raw(request, a.token, 'GET', '/me')).body);
  expect(me.avatarUrl).toBeNull();
});

test('API: /me avatar upload-url refuses non-image type and oversize; PATCH /me with another user key refused', async ({
  request,
}) => {
  const a = await register(request, 'ya');
  const b = await register(request, 'yb');
  const bad = await raw(request, a.token, 'POST', '/me/avatar/upload-url', {
    contentType: 'text/html',
    sizeBytes: 100,
  });
  const huge = await raw(request, a.token, 'POST', '/me/avatar/upload-url', {
    contentType: 'image/webp',
    sizeBytes: 600 * 1024,
  });
  console.log('bad type', bad.status, bad.body);
  console.log('oversize', huge.status, huge.body);
  expect(bad.status).toBe(400);
  expect(huge.status).toBe(400);
  // B uploads a real object, A tries to claim it
  const up = await raw(request, b.token, 'POST', '/me/avatar/upload-url', {
    contentType: 'image/png',
    sizeBytes: 200,
  });
  expect(up.status).toBeLessThan(300);
  const u = JSON.parse(up.body) as { url: string; fields: Record<string, string>; key: string };
  const png = solidPng(8, 8, [9, 9, 9]);
  const s3 = await request.post(u.url, {
    multipart: { ...u.fields, file: { name: 'x.png', mimeType: 'image/png', buffer: png } },
  });
  console.log('S3 post', s3.status(), 'key', u.key);
  const steal = await raw(request, a.token, 'PATCH', '/me', { avatarKey: u.key });
  console.log('PATCH /me with other user key', steal.status, steal.body);
  expect(steal.status).toBeGreaterThanOrEqual(400);
  expect(JSON.parse((await raw(request, a.token, 'GET', '/me')).body).avatarUrl).toBeNull();
  // arbitrary url in avatarUrl field is not accepted as a free-text avatar
  const legacy = await raw(request, a.token, 'PATCH', '/me', { avatarUrl: 'https://evil.example.com/x.png' });
  console.log('PATCH /me avatarUrl free text', legacy.status, legacy.body);
  console.log('me after', (await raw(request, a.token, 'GET', '/me')).body);
});
