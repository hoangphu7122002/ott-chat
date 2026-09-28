import { expect, test } from '@playwright/test';
import { AN, apiFor, findUser, runId, signIn, tokenOf } from '@e2e/support/fixtures';
import { retract } from './ui-support';
import { openInfo, results, searchBox, sendText } from './r11-browse-support';

test.setTimeout(240_000);

test('search: accents, prefix, highlight, paging, no results, retracted, limits', async ({
  page,
  request,
}) => {
  const id = runId();
  const tag = id.replace(/[^a-z0-9]/gi, '').slice(-8);
  await signIn(page, AN);
  const token = await tokenOf(page);
  const api = apiFor(request, token);
  const binh = await findUser(api, 'binh');
  const conv = (
    (await api.post('/conversations', { kind: 'group', name: `rb04 ${id}`, memberIds: [binh.id] })) as {
      id: string;
    }
  ).id;
  const other = (
    (await api.post('/conversations', { kind: 'group', name: `rb04o ${id}`, memberIds: [binh.id] })) as {
      id: string;
    }
  ).id;
  await sendText(api, other, `Trần in other conversation ${tag}`);
  await sendText(api, conv, `Gặp anh Trần hôm nay ${tag}`);
  await sendText(api, conv, `Chị Nguyễn đến rồi ${tag}`);
  await sendText(api, conv, `Nothing here ${tag}`);
  await sendText(api, conv, `Xin chào Phương ${tag}`);
  const retractMe = `Trần retract me ${tag}`;
  await sendText(api, conv, retractMe);
  for (let i = 0; i < 70; i++) await sendText(api, conv, `bulk Đặng ${i} ${tag}`);

  await page.goto(`/c/${conv}`);
  await expect(page.getByPlaceholder('Message')).toBeVisible();

  // retract via UI
  const { bubble } = await import('./ui-support');
  await expect(bubble(page, retractMe))
    .toBeVisible({ timeout: 15_000 })
    .catch(async () => {
      // may be scrolled off; load older via scroll
    });
  if ((await bubble(page, retractMe).count()) === 0) {
    for (let i = 0; i < 5 && (await bubble(page, retractMe).count()) === 0; i++) {
      await page
        .getByRole('button', { name: /Load older/i })
        .click()
        .catch(() => {});
      await page.waitForTimeout(800);
    }
  }
  await bubble(page, retractMe).scrollIntoViewIfNeeded();
  await retract(page, retractMe);
  await expect(page.getByText('Message retracted').first()).toBeVisible({ timeout: 10_000 });

  await openInfo(page);
  const box = searchBox(page);

  // accent-insensitive
  await box.fill('tran');
  await expect(results(page)).toHaveCount(1, { timeout: 10_000 });
  await expect(results(page).first()).toContainText(`Gặp anh Trần hôm nay`);
  await expect(results(page).first().locator('mark')).toHaveText('Trần');
  await box.fill('nguyen');
  await expect(results(page)).toHaveCount(1, { timeout: 10_000 });
  await expect(results(page).first().locator('mark')).toHaveText('Nguyễn');
  // uppercase + accented query
  await box.fill('TRẦN');
  await expect(results(page)).toHaveCount(1, { timeout: 10_000 });
  // prefix
  await box.fill('phuo');
  await expect(results(page)).toHaveCount(1, { timeout: 10_000 });
  await expect(results(page).first().locator('mark')).toHaveText('Phươ');
  await box.fill('ngu');
  await expect(results(page)).toHaveCount(1, { timeout: 10_000 });
  // no results
  await box.fill(`zzqx${tag}`);
  await expect(page.getByText(`No messages match “zzqx${tag}”.`)).toBeVisible({ timeout: 10_000 });
  // retracted never appears
  await box.fill('retract');
  await expect(page.getByText('No messages match “retract”.')).toBeVisible({ timeout: 10_000 });

  // paging: 70 "Đặng" messages
  await box.fill('dang');
  await expect(results(page).first()).toBeVisible({ timeout: 10_000 });
  const initial = await results(page).count();
  console.log('search initial page', initial);
  expect(initial).toBeLessThan(70);
  let last = -1;
  for (let i = 0; i < 15; i++) {
    const n = await results(page).count();
    if (n === last && n >= 70) break;
    last = n;
    await results(page).last().scrollIntoViewIfNeeded();
    const more = page.getByRole('button', { name: 'More results' });
    if (await more.count()) await more.scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(800);
  }
  const texts = await results(page).allInnerTexts();
  console.log('search total', texts.length);
  expect(texts.length).toBe(70);
  const nums = texts.map((t) => Number(/Đặng (\d+)/.exec(t)?.[1]));
  expect(nums).toEqual([...Array(70).keys()].reverse());

  // limits: input caps at 100
  await box.fill('');
  const long = 'a'.repeat(120);
  await box.pressSequentially(long.slice(0, 101), { delay: 0 });
  const v = await box.inputValue();
  console.log('input length after typing 101', v.length);
  expect(v.length).toBeLessThanOrEqual(100);
  await box.fill('a'.repeat(100));
  await page.waitForTimeout(1200);
  await expect(page.getByRole('alert')).toHaveCount(0);
  // single char
  await box.fill('x');
  await page.waitForTimeout(1200);
  const oneCharAlert = await page.getByRole('alert').count();
  console.log('1-char alert count', oneCharAlert, 'results', await results(page).count());
  // whitespace only
  await box.fill('   ');
  await page.waitForTimeout(1200);
  console.log(
    'whitespace-only: alerts',
    await page.getByRole('alert').count(),
    'noResults',
    await page.getByText(/No messages match/).count(),
  );
  const h = { Authorization: `Bearer ${token}` };
  const st = async (q: string) =>
    (
      await request.get(`/api/v1/conversations/${conv}/messages/search?q=${encodeURIComponent(q)}`, {
        headers: h,
      })
    ).status();
  expect(await st('a')).toBe(200);
  expect(await st('a'.repeat(100))).toBe(200);
  expect(await st('a'.repeat(101))).toBe(400);
  expect(await st('')).toBe(400);
  console.log(
    'api whitespace-only',
    await st('   '),
    '100 vietnamese chars',
    await st('ầ'.repeat(100)),
    '101 vi',
    await st('ầ'.repeat(101)),
  );
  // other conversation isolation
  const s = (await api.get(`/conversations/${conv}/messages/search?q=other`)) as { items: unknown[] };
  expect(s.items.length).toBe(0);
});
