import { expect, test } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import { adminSettled, dropAdmins, freshAdmin, navItem } from './r13-admin-support';
import { adminSignInPassword, analyticsSql, openAs, person } from './bug-support';

/**
 * QA bug sheet — BUG-011: opening the Statistics tab is a fresh read. Both apps cache
 * every query for 30 s (`staleTime`), so a second visit inside that window serves the old
 * numbers and sends no request. These tests change the rolled-up figures straight in the
 * analytics database (the local stack has no analytics consumer, ENV-2), visit another
 * tab, come back **inside the 30 s window without reloading**, and expect the new figure.
 */

const AMOUNT = '[.,\\s\\u00a0\\u202f]?'; // a thousands separator, in any locale
const figure = (n: number): RegExp => new RegExp(String(n).replace(/(\d)(?=(\d{3})+$)/g, `$1${AMOUNT}`));

test('[BUG-011] web app: coming back to Statistics shows the figures as they are now, no F5', async ({
  browser,
  request,
}) => {
  test.setTimeout(60_000);
  const u = await person(request, 'b11w');
  const seed = (messages: number): void =>
    void analyticsSql(`insert into analytics.daily_user_activity
         (day, user_id, messages_sent, text_count, image_count, video_count, document_count, reactions_given)
       values (current_date, '${u.id}', ${messages}, ${messages}, 0, 0, 0, 3)
       on conflict (day, user_id) do update set messages_sent = excluded.messages_sent, text_count = excluded.text_count`);
  try {
    seed(7111);
    const { page } = await openAs(browser, u.email);
    const nav = page.getByRole('navigation', { name: 'Main' });

    await nav.getByRole('link', { name: 'Statistics' }).click();
    await expect(page.getByRole('main'), 'precondition: the seeded figure is shown').toContainText(
      figure(7111),
      { timeout: 15_000 },
    );

    // The numbers move; we leave the tab and come back, well inside 30 s.
    seed(7222);
    await nav.getByRole('link', { name: 'Chats' }).click();
    await nav.getByRole('link', { name: 'Statistics' }).click();

    await expect(page.getByRole('main'), 'opening the tab must re-read, not serve the cache').toContainText(
      figure(7222),
      { timeout: 10_000 },
    );
  } finally {
    analyticsSql(`delete from analytics.daily_user_activity where user_id = '${u.id}'`);
  }
});

test('[BUG-011] admin app: coming back to Dashboard shows the figures as they are now, no F5', async ({
  browser,
  request,
}) => {
  test.setTimeout(60_000);
  const id = runId();
  const admin = await freshAdmin(request, `b11ad${id}`);
  // analytics keeps its own copy of the admin flag (D-129, fed by an event the local stack never delivers).
  analyticsSql(`insert into analytics.users (id, email, is_admin) values ('${admin.id}', '${admin.email}', true)
                on conflict (id) do update set is_admin = true`);
  const subject = await person(request, 'b11su');
  const seed = (n: number): void =>
    void analyticsSql(`insert into analytics.daily_user_activity
         (day, user_id, messages_sent, text_count, image_count, video_count, document_count, reactions_given)
       values (current_date, '${subject.id}', ${n}, ${n}, 0, 0, 0, 0)
       on conflict (day, user_id) do update set messages_sent = excluded.messages_sent, text_count = excluded.text_count`);
  // The "Messages" tile is the 30-day sum over every user, so expect the sum as the database holds it.
  const total = (): number =>
    Number(
      analyticsSql(
        `select coalesce(sum(messages_sent), 0) from analytics.daily_user_activity where day between current_date - 29 and current_date`,
      ),
    );
  try {
    seed(6100123);
    const page = await (await browser.newContext()).newPage();
    await adminSignInPassword(page, admin.email);
    await adminSettled(page);
    const dashboard = navItem(page, /dashboard/i);
    if ((await dashboard.count()) > 0) await dashboard.click();
    await expect(page.locator('body'), 'precondition: the dashboard shows the current total').toContainText(
      figure(total()),
      { timeout: 15_000 },
    );

    seed(6100456);
    await navItem(page, /users/i).click();
    await dashboard.click();

    await expect(page.locator('body'), 'opening the tab must re-read, not serve the cache').toContainText(
      figure(total()),
      { timeout: 10_000 },
    );
  } finally {
    analyticsSql(`delete from analytics.daily_user_activity where user_id = '${subject.id}'`);
    analyticsSql(`delete from analytics.users where id = '${admin.id}'`);
    dropAdmins([admin.id]);
  }
});
