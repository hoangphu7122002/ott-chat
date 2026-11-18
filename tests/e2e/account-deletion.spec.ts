import { expect, test } from '@playwright/test';
import {
  AN,
  apiFor,
  groupWith,
  history,
  runId,
  signIn,
  tokenOf,
  type Api,
  type MessageDto,
} from './support/fixtures';
import { signUpThrowaway } from './support/email-code';

/**
 * Account deletion (FR-1.10, FR-1.11, FR-1.12, D-147): a user deletes their own
 * account from Profile settings, and the saga runs across the services.
 *
 * Needs the local stack with mocks off, like every spec here, **and the dev server's
 * in-process bus** (`make dev`): the outbox relay, one queue per consumer, identity's
 * consumer removing the sign-in last. The account is a throwaway made through the real
 * email-first flow. The seeded demo accounts are shared by every other spec and are
 * never deleted: An joins the throwaway's group, as the person who inherits it.
 */

interface AdminUser {
  readonly userId: string;
  readonly deleted: boolean;
  readonly deletion: null | {
    readonly status: string;
    readonly steps: Record<string, string>;
    readonly requestedBy: string;
  };
}

test.describe('delete my account (FR-1.10)', () => {
  test('the dialog names what is lost and needs the email; the saga then finishes in every service', async ({
    browser,
    request,
  }) => {
    test.setTimeout(150_000);
    const id = runId();
    const email = `del-${id}@example.com`;

    // ── An, the admin, who will be in the throwaway's group and who watches the saga.
    const anPage = await (await browser.newContext()).newPage();
    await signIn(anPage, AN);
    const an = apiFor(anPage.request, await tokenOf(anPage));

    // ── The throwaway: a group they own with An in it, and one message.
    const page = await (await browser.newContext()).newPage();
    await signUpThrowaway(page, request, email, `Leaver ${id.slice(-6)}`);
    const token = await tokenOf(page);
    const mine = apiFor(page.request, token);
    const me = (await mine.get('/me')) as { id: string; email: string };
    const groupId = await groupWith(mine, `Leaving ${id}`, [AN]);
    await mine.post(`/conversations/${groupId}/messages`, {
      kind: 'text',
      body: `see you ${id}`,
      clientMsgId: crypto.randomUUID(),
    });

    // ── The section, the dialog, and the guard.
    await page.goto('/profile');
    await page.getByTestId('delete-account-open').click();
    const dialog = page.getByTestId('delete-account-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Deleted user');
    const confirm = page.getByTestId('delete-account-confirm');
    await expect(confirm).toHaveAttribute('aria-disabled', 'true');

    await page.getByTestId('delete-account-email').fill('someone.else@example.com');
    await expect(confirm).toHaveAttribute('aria-disabled', 'true');

    // Case and spaces do not matter; the address does.
    await page.getByTestId('delete-account-email').fill(`  ${email.toUpperCase()} `);
    await expect(confirm).not.toHaveAttribute('aria-disabled', 'true');
    await confirm.click();

    // ── Signed out at once.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in or create an account');

    // ── Their sign-in stops working immediately: the profile is gone for any token still in flight.
    const stale = await page.request.get('/api/v1/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(stale.status()).toBe(404);

    // ── The saga finishes: every service reports, and the sign-in is removed last.
    let account: AdminUser | undefined;
    await expect
      .poll(
        async () => {
          account = await accountOf(an, me.id);
          return account?.deletion?.status;
        },
        { message: 'the deletion saga to complete', timeout: 90_000, intervals: [1000] },
      )
      .toBe('completed');
    expect(account?.deleted).toBe(true);
    expect(account?.deletion?.steps).toEqual({
      chat: 'done',
      analytics: 'done',
      notification: 'done',
      media: 'done',
    });
    expect(account?.deletion?.requestedBy).toBe('self');

    // ── What the others see: the group is An's now, the leaver is not in it, and their words stay.
    const members = (await an.get(`/conversations/${groupId}/members`)) as {
      items: { userId: string; role: string }[];
    };
    expect(members.items.map((m) => m.userId)).not.toContain(me.id);
    const anId = ((await an.get('/me')) as { id: string }).id;
    expect(members.items.find((m) => m.role === 'owner')?.userId).toBe(anId);
    expect(members.items.filter((m) => m.role === 'owner')).toHaveLength(1);

    const messages: MessageDto[] = await history(an, groupId);
    const said = messages.find((m) => m.body === `see you ${id}`) as
      (MessageDto & { senderDisplayName: string | null }) | undefined;
    expect(said?.senderDisplayName).toBe('Deleted user');

    await anPage.context().close();
    await page.context().close();
  });
});

/** The admin list entry for one user, found by id among the newest accounts. */
async function accountOf(admin: Api, userId: string): Promise<AdminUser | undefined> {
  const page = (await admin.get('/admin/users?limit=20')) as { items: AdminUser[] };
  return page.items.find((account) => account.userId === userId);
}
