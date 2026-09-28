import { tmpdir } from 'node:os';
import { test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { signedInPage, tokenOf, AN, BINH } from '@e2e/support/fixtures';

const OUT = tmpdir();

test('recon: capture tokens for both seeded accounts', async ({ browser }) => {
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anToken = await tokenOf(an);
  const binhToken = await tokenOf(binh);
  writeFileSync(`${OUT}/an.token`, anToken);
  writeFileSync(`${OUT}/binh.token`, binhToken);
  const store = await an.evaluate(() =>
    JSON.stringify(Object.fromEntries(Object.entries(localStorage)), null, 2),
  );
  writeFileSync(`${OUT}/an.localstorage.json`, store);
  console.log('AN localStorage keys:', Object.keys(JSON.parse(store)).join(', '));
});
