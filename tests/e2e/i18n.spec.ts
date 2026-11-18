import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { vi } from '@web/shared/i18n/vi';
import { en } from '@web/shared/i18n/en';
import { AN, PASSWORD, thread, tokenOf } from './support/fixtures';

/**
 * # The suite runs in English. This file runs in Vietnamese.
 *
 * `playwright.config.ts` pins the whole browser gate to `en-US`, in two places,
 * with the reasoning written out there: 34 spec files select by English
 * accessible name, and the alternative — teaching every one of them to ask the
 * catalogue — would have been machinery in 34 files to test a decision made in
 * one. **A switch nothing tests is a switch that will break**, so this file is
 * the other half of that bargain: `test.use({ locale: 'vi-VN' })` overrides the
 * launch flag per context (measured, not assumed — a per-context `locale` wins
 * over `--lang`), and everything below runs against a Vietnamese app.
 *
 * ### Why it selects through the catalogue
 *
 * Every selector here is `vi['some.key']`, never a Vietnamese string typed into
 * the test. Two reasons, and the second is the one that matters:
 *
 * 1. a copied string drifts — the test and the app would each hold a word;
 * 2. a literal would let a test pass against the *wrong* language. If the
 *    locale pin broke and the app came up English, `getByRole('button', {
 *    name: 'Gửi' })` would fail, but so would a genuine translation bug, and
 *    the two would be indistinguishable. Asking for `vi['composer.send']` and
 *    separately asserting `<html lang="vi">` says which is which.
 *
 * The one exception is the language switch's own labels, which are endonyms
 * and identical in both catalogues — that is what makes it findable either way.
 */

test.use({ locale: 'vi-VN' });

/** Vietnamese sign-in. `support/fixtures.ts`'s `signIn` asks for English labels. */
async function signInVi(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: vi['auth.usePasswordInstead'] }).click();
  await page.getByLabel(vi['auth.email']).fill(AN);
  await page.getByLabel(vi['auth.password']).fill(PASSWORD);
  await page.getByRole('button', { name: vi['auth.signIn'], exact: true }).click();
  await expect(page.getByRole('complementary', { name: vi['list.landmark'] })).toBeVisible();
}

/**
 * The thread pane, by its **Vietnamese** landmark name. `thread()` in
 * `support/fixtures.ts` asks for `region`/"Conversation", which is the same
 * element under the English catalogue and nothing at all under this one — the
 * landmark contract T11 wrote down is a role plus a name, and the name is now
 * a translated string.
 */
const threadVi = (page: Page) => page.getByRole('region', { name: vi['thread.landmark'] });

/** The conversation rows, by the Vietnamese name of the `<nav>` that holds them. */
const conversationRowsVi = (page: Page) =>
  page.getByRole('navigation', { name: vi['list.landmark'] }).getByRole('link');

const runId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** A group, through the same `/api/v1` surface the UI calls — there is no screen for it. */
async function groupNamed(page: Page, name: string): Promise<string> {
  const response = await page.request.post('/api/v1/conversations', {
    headers: { Authorization: `Bearer ${await tokenOf(page)}` },
    data: { kind: 'group', name, memberIds: [] },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return ((await response.json()) as { id: string }).id;
}

test('the app comes up in Vietnamese, and says so in <html lang>', async ({ page }) => {
  await signInVi(page);

  // Not decoration: a screen reader picks its pronunciation from it, and
  // `--leading-vn` exists because Vietnamese diacritics clip at tighter line
  // heights. Asserted separately from the words, so a locale pin that broke
  // reads differently from a translation that is wrong.
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');

  // A landmark, a heading and a nav label — three different positions.
  await expect(page.getByRole('complementary', { name: vi['list.landmark'] })).toBeVisible();
  await expect(page.getByRole('heading', { name: vi['list.title'], exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: vi['nav.landmark'] }).first()).toBeAttached();

  // And nothing English is left on the screen the app opens on.
  const pane = page.getByRole('complementary', { name: vi['list.landmark'] });
  await expect(pane).not.toContainText(en['list.newMessage']);
});

test('a Vietnamese message typed into a Vietnamese composer sends and renders with its diacritics', async ({
  page,
}) => {
  await signInVi(page);
  const id = await groupNamed(page, `t22-vi-${runId()}`);

  // Every tone mark, đ, and the three vowels English does not have. If the
  // composer, the wire or the bubble mangled the encoding anywhere, this is
  // where it shows.
  const body = `Chào bạn — đã gửi lúc ${runId()}: ăn cơm chưa, Nguyễn Thị Hoàng Phương?`;

  await page.goto(`/c/${id}`);
  await page.getByPlaceholder(vi['composer.placeholder']).fill(body);
  await page.getByRole('button', { name: vi['composer.send'], exact: true }).click();

  await expect(threadVi(page).getByText(body, { exact: true })).toBeVisible();
  // Confirmed by the server, not merely drawn optimistically: the Vietnamese
  // "Đang gửi…" has cleared. The English assertion is `Sending…`, in the same
  // position, in `chat-flow.spec.ts`.
  await expect(threadVi(page).getByText(vi['bubble.sending'])).toHaveCount(0);

  // The thread's chrome is Vietnamese too, not just the message.
  await expect(page.getByRole('button', { name: vi['composer.send'], exact: true })).toBeVisible();
  await expect(page.getByPlaceholder(vi['composer.placeholder'])).toBeVisible();
});

test('a long Vietnamese name still truncates the list row rather than widening it', async ({ page }) => {
  await signInVi(page);
  // Every syllable accented, and as long as the domain allows: a group name is
  // capped at 60 characters after trimming (`services/chat`'s `group-name`), so
  // the run id goes first and the sentence fills what is left.
  const name = `${runId()} Đồ Án Kiến Trúc Phần Mềm Của Nguyễn Thị Hoàng`.slice(0, 60);
  await groupNamed(page, name);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  const row = conversationRowsVi(page)
    .filter({ hasText: name.slice(0, 30) })
    .first();
  await expect(row).toBeVisible();

  const title = row.locator('[title]').first();
  const measured = await title.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    textOverflow: getComputedStyle(element).textOverflow,
    whiteSpace: getComputedStyle(element).whiteSpace,
  }));

  // Truncated, not wrapped: the text is wider than its box, the box clips it
  // with an ellipsis, and the box is still inside the pane.
  expect(measured.scrollWidth).toBeGreaterThan(measured.clientWidth);
  expect(measured.textOverflow).toBe('ellipsis');
  expect(measured.whiteSpace).toBe('nowrap');

  // …and the page itself did not grow sideways to fit it.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test('the switch changes language in place, keeps the thread, and survives a reload', async ({ page }) => {
  await signInVi(page);
  const id = await groupNamed(page, `t22-switch-${runId()}`);
  const body = `giữ nguyên cuộc trò chuyện ${runId()}`;

  await page.goto(`/c/${id}`);
  await page.getByPlaceholder(vi['composer.placeholder']).fill(body);
  await page.getByRole('button', { name: vi['composer.send'], exact: true }).click();
  await expect(threadVi(page).getByText(body, { exact: true })).toBeVisible();

  // The switch lives on /profile. Its labels are endonyms, so this one selector
  // works whichever language is on screen.
  await page.goto('/profile');
  await page.getByRole('button', { name: en['settings.languageEn'], exact: true }).click();

  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('button', { name: en['nav.signOut'] })).toBeVisible();

  // Back to the thread, still there, now in English. No reload happened: the
  // switch is React state, so the message is still in the store.
  await page.goBack();
  // English now, so the English landmark — the same element, renamed.
  await expect(thread(page).getByText(body, { exact: true })).toBeVisible();
  await expect(page.getByPlaceholder(en['composer.placeholder'])).toBeVisible();

  // And the choice persists: a full reload comes back English even though the
  // browser is still asking for vi-VN.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(await page.evaluate(() => window.localStorage.getItem('ott.locale'))).toBe('en');
  await expect(page.getByPlaceholder(en['composer.placeholder'])).toBeVisible();
});
