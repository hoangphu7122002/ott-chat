import { test, expect } from '@playwright/test';
import { register, signInAs, apiFor, runId } from './sweep-support';

test('W-13 start a 1:1 purely from the UI; rows name the peer; same DM reused', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'dmA');
  const b = await register(request, 'dmB');
  const c = await register(request, 'dmC');
  const bName = `Binh ${runId()}`;
  const cName = `Chi ${runId()}`;
  await request.patch('/api/v1/me', {
    headers: { Authorization: `Bearer ${b.token}` },
    data: { displayName: bName },
  });
  await request.patch('/api/v1/me', {
    headers: { Authorization: `Bearer ${c.token}` },
    data: { displayName: cName },
  });
  const pageA = await signInAs(browser, a.email, errors);

  // from / via "New message" -> search result -> Message
  await pageA.getByRole('link', { name: /new message/i }).click();
  await pageA.getByPlaceholder('Search by name or email').fill(bName);
  await pageA.getByRole('button', { name: `message ${bName}` }).click();
  await expect(pageA).toHaveURL(/\/c\//);
  const convB = new URL(pageA.url()).pathname.split('/').pop()!;
  const body = `hi from ui ${runId()}`;
  await pageA.getByPlaceholder('Message').fill(body);
  await pageA.getByRole('button', { name: 'Send' }).click();
  await expect(pageA.locator('div.max-w-xs', { hasText: body })).toContainText(/#\d+/);

  // second DM via contact list "Message"
  await pageA.goto('/contacts');
  await pageA.getByPlaceholder('Search by name or email').fill(cName);
  await pageA.locator('li', { hasText: cName }).getByRole('button', { name: 'Add' }).click();
  await pageA.reload();
  await pageA
    .getByRole('button', { name: `message ${cName}` })
    .first()
    .click();
  await expect(pageA).toHaveURL(/\/c\//);
  const convC = new URL(pageA.url()).pathname.split('/').pop()!;
  expect(convC).not.toBe(convB);

  // again to B -> same conversation
  await pageA.goto('/contacts');
  await pageA.getByPlaceholder('Search by name or email').fill(bName);
  await pageA.getByRole('button', { name: `message ${bName}` }).click();
  await expect(pageA).toHaveURL(new RegExp(convB));
  await expect(pageA.getByText(body)).toBeVisible();

  // list rows distinguish the two DMs; B sees A's name and the message
  await pageA.goto('/');
  const early = await pageA.locator('main').innerText();
  await pageA.waitForTimeout(2000);
  console.log('A list immediately after goto:', JSON.stringify(early));
  const listA = await pageA.locator('main').innerText();
  const pageB = await signInAs(browser, b.email, errors);
  await pageB.waitForTimeout(2000);
  const listB = await pageB.locator('main').innerText();
  const meA = (await apiFor(request, a.token).get('/me')) as { displayName: string };
  await pageB.getByRole('link', { name: new RegExp(meA.displayName) }).click();
  await expect(pageB.getByText(body)).toBeVisible();
  console.log('A list:', JSON.stringify(listA), '\nB list:', JSON.stringify(listB));
  console.log('console errors:', [...new Set(errors)]);
  expect(listA).toContain(bName);
  expect(listA).toContain(cName);
  expect(listA).not.toContain('Direct message');
  expect(listB).toContain(meA.displayName);
});
