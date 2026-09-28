import { test, expect } from '@playwright/test';
import { register, signInAs, raw, apiFor } from './r11-people-support';
import { direct, send } from './sweep-support';
import { uploadAvatar } from './avatar-support';

test('diag avatar visibility', async ({ browser, request }) => {
  const a = await register(request, 'qa');
  const b = await register(request, 'qb');
  const apiA = apiFor(request, a.token);
  const dm = await direct(apiA, b.id);
  await send(apiA, dm, 'diag-hello');
  const errs: string[] = [];
  const pa = await signInAs(browser, a.email, errs);
  await pa.goto('/profile');
  await uploadAvatar(pa);
  const g = (await apiA.post('/conversations', {
    kind: 'group',
    name: `diag-g-${Date.now()}`,
    memberIds: [b.id],
  })) as { id: string };
  await send(apiA, g.id, 'diag-group');
  const pb = await signInAs(browser, b.email, errs);
  const seen: string[] = [];
  pb.on('request', (r) => {
    if (r.url().includes('/avatars/')) seen.push(r.url());
  });
  pb.on('requestfailed', (r) => {
    if (r.url().includes('/avatars/')) seen.push('FAILED ' + r.url());
  });
  await pb.goto(`/c/${dm}`);
  await expect(pb.getByText('diag-hello', { exact: true }).last()).toBeVisible();
  await pb.waitForTimeout(3000);
  console.log('B conv list API', (await raw(request, b.token, 'GET', '/conversations')).body.slice(0, 800));
  console.log(
    'B msgs API',
    (await raw(request, b.token, 'GET', `/conversations/${dm}/messages?limit=5`)).body.slice(0, 800),
  );
  const html = await pb.getByRole('region', { name: 'Conversation' }).evaluate((e) => e.outerHTML);
  console.log('thread html', html.slice(0, 3000));
  const lhtml = await pb.getByRole('navigation', { name: 'Conversations' }).evaluate((e) => e.outerHTML);
  console.log('list html', lhtml.slice(0, 2000));
  await pb.goto(`/c/${g.id}`);
  await pb.waitForTimeout(2000);
  console.log(
    'group thread imgs',
    await pb.getByRole('region', { name: 'Conversation' }).locator('img').count(),
  );
  await pb.goto(`/u/${a.id}`);
  await pb.waitForTimeout(2000);
  console.log(
    'profile imgs',
    await pb
      .getByRole('main')
      .locator('img')
      .evaluateAll((e) => e.map((i) => (i as HTMLImageElement).src)),
  );
  console.log(
    'member list API',
    (await raw(request, b.token, 'GET', `/conversations/${g.id}/members`)).body.slice(0, 600),
  );
  console.log('avatar requests by B', seen);
  await pb.screenshot({ path: 'test-results/r11-people-99-b.png' });
});
