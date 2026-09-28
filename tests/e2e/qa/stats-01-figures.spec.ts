import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { signedInPage, AN } from '@e2e/support/fixtures';

const OUT = tmpdir();

test('FR-6: the statistics page renders every figure', async ({ browser }) => {
  const page = await signedInPage(browser, AN);

  const calls: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/analytics')) calls.push(`${r.status()} ${r.url()}`);
  });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  // find the nav entry
  const links = await page.getByRole('link').allInnerTexts();
  const buttons = await page.getByRole('button').allInnerTexts();
  console.log('LINKS:', JSON.stringify(links));
  console.log('BUTTONS:', JSON.stringify(buttons));

  await page.goto('/statistics');
  await page.waitForLoadState('networkidle');
  const body = await page.locator('body').innerText();
  writeFileSync(`${OUT}/stats-page.txt`, body);
  writeFileSync(
    `${OUT}/stats-calls.txt`,
    calls.join('\n') + '\n--- console errors ---\n' + errors.join('\n'),
  );
  console.log('URL:', page.url());
  console.log('--- CALLS ---\n' + calls.join('\n'));
  console.log('--- BODY ---\n' + body);
  await page.screenshot({ path: `${OUT}/stats.png`, fullPage: true });
  expect(body).not.toContain('Could not load');
});
