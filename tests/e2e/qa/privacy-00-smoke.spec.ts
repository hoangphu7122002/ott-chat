import { test } from '@playwright/test';
import { PASSWORD, showPasswordForm } from '@e2e/support/fixtures';

test('P0 smoke: seeded an signs in, shell renders', async ({ page }) => {
  const urls: string[] = [];
  page.on('request', (r) => {
    if (/react-query|tanstack/.test(r.url())) urls.push(r.url());
  });
  await page.goto('/');
  await showPasswordForm(page);
  await page.getByLabel('Email').fill('an@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForTimeout(4000);
  console.log('BODY:', JSON.stringify((await page.locator('body').innerText()).slice(0, 200)));
  console.log('URLS:', [...new Set(urls)].join('\n'));
});
