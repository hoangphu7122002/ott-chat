import { expect, test } from '@playwright/test';
import { mainOf, nameOf, openAs, person, befriend, directOf } from './bug-support';
import { thread } from '@e2e/support/fixtures';

/**
 * QA bug sheet — BUG-001 and BUG-006, both on the Contacts search (see `bug-support.ts`).
 * Every test here states the EXPECTED behaviour: it fails while the bug is open.
 */

test.describe('contacts search', () => {
  test('[BUG-001] API: a non-friend cannot open a direct conversation (403), a friend can', async ({
    request,
  }) => {
    const a = await person(request, 'b1a');
    const b = await person(request, 'b1b');

    // Strangers: refused, and nothing is created for either of them.
    const refused = await a.api.status('post', '/conversations', { kind: 'direct', userId: b.id });
    expect(refused, 'POST /conversations kind=direct to a non-friend must be 403 (e.g. NOT_FRIENDS)').toBe(
      403,
    );
    const theirs = (await b.api.get('/conversations')) as { id: string }[];
    expect(theirs, 'a refused open leaves no membership behind').toHaveLength(0);

    // Control: after an accepted friendship the same call works, so the 403 above is the rule, not a broken route.
    await befriend(a, b);
    expect(await a.api.status('post', '/conversations', { kind: 'direct', userId: b.id })).toBeLessThan(300);
  });

  test('[BUG-001] UI: from Contacts search, a non-friend row cannot lead to a usable thread', async ({
    browser,
    request,
  }) => {
    const a = await person(request, 'b1ua');
    const b = await person(request, 'b1ub');
    const { page } = await openAs(browser, a.email);

    await page.goto('/contacts');
    await page.getByRole('searchbox', { name: 'Find people' }).fill(nameOf(b.email));
    const row = mainOf(page)
      .getByRole('listitem')
      .filter({ hasText: nameOf(b.email) });
    await expect(row).toBeVisible();
    // Control: the stranger is offered as someone to add.
    await expect(row.getByRole('button', { name: 'Add' })).toBeVisible();

    // Expected: either no Message action at all for a non-friend…
    const message = row.getByRole('button', { name: /^message/i });
    if ((await message.count()) > 0) {
      // …or, if it is offered, it must not give a thread you can type and send in.
      await message.click();
      await page.waitForTimeout(2500);
      const composer = thread(page).getByRole('textbox', { name: 'Message' });
      const usable = (await composer.count()) > 0 && (await composer.isEditable());
      expect(usable, 'a non-friend must not get an enabled composer').toBe(false);
    }
  });

  test('[BUG-001] API: the refusal is symmetric, so no thread id exists to send into', async ({
    request,
  }) => {
    const a = await person(request, 'b1sa');
    const b = await person(request, 'b1sb');
    // Whoever managed to open a thread (the bug) can send; with the rule, there is no id to send into.
    const open = await a.api.status('post', '/conversations', { kind: 'direct', userId: b.id });
    expect(open).toBe(403);
    // Control for the other direction: B cannot open one to A either.
    expect(await b.api.status('post', '/conversations', { kind: 'direct', userId: a.id })).toBe(403);
    // Sanity: once friends, a direct exists and is the same one from both sides.
    await befriend(a, b);
    expect(await directOf(a, b)).toBe(await directOf(b, a));
  });

  test('[BUG-006] searching for yourself: no Message / Add on your own row', async ({ browser, request }) => {
    const me = await person(request, 'b6me');
    const other = await person(request, 'b6ot');
    const { page } = await openAs(browser, me.email);
    await page.goto('/contacts');
    const box = page.getByRole('searchbox', { name: 'Find people' });

    // Control: a stranger's row has Message and Add, so the selectors below can see them.
    await box.fill(nameOf(other.email));
    const strangerRow = mainOf(page)
      .getByRole('listitem')
      .filter({ hasText: nameOf(other.email) });
    await expect(strangerRow.getByRole('button', { name: 'Add' })).toBeVisible();
    await expect(strangerRow.getByRole('button', { name: /^message/i })).toBeVisible();

    // Now yourself. Wait for the search to answer, then judge the row (if any is left).
    const answered = page.waitForResponse((r) => r.url().includes('/api/v1/users?q=') && r.ok());
    await box.fill(nameOf(me.email));
    await answered;
    await page.waitForTimeout(800);
    const own = mainOf(page)
      .getByRole('listitem')
      .filter({ hasText: nameOf(me.email) });
    await expect(own.getByRole('button', { name: /^message/i })).toHaveCount(0);
    await expect(own.getByRole('button', { name: 'Add' })).toHaveCount(0);
  });
});
