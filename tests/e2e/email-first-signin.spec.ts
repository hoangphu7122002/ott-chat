import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { apiFor, conversationList, runId, tokenOf } from './support/fixtures';

/**
 * The emailed-code sign-in (FR-1.1, FR-1.2, D-146): landing → *Sign in with
 * email and password* → *Email me a one-time code* → an address → a six-digit code
 * → (new accounts only) a name. D-155 moved it behind the password screen; Google
 * also ends on the code screen but cannot be driven here (real Google account).
 *
 * Needs the local stack with mocks off, like every spec here, and reads the
 * code from the local Supabase's mail catcher (Mailpit, the `inbucket` port in
 * `supabase/config.toml`). `INBUCKET_URL` overrides it. Nothing here sends a
 * real email: real delivery needs custom SMTP and is checked by hand.
 *
 * The password path is not repeated here: every other spec signs in through it
 * (`support/fixtures.ts`), and `shell-sign-in.spec.ts` watches that.
 */

const MAIL_URL = process.env.INBUCKET_URL ?? 'http://127.0.0.1:54324';

/** A fresh address per test: the account it makes is new, and nothing else shares it. */
const freshEmail = (label: string) => `ef-${label}-${runId()}@example.com`;

/** The newest six-digit code mailed to `email`, polled until it arrives. */
async function codeFor(request: APIRequestContext, email: string, notBefore = 0): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      async () => {
        const search = await request.get(
          `${MAIL_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
        );
        if (!search.ok()) return null;
        const { messages } = (await search.json()) as { messages: { ID: string; Created: string }[] };
        const newest = messages
          .filter((message) => Date.parse(message.Created) >= notBefore)
          .sort((a, b) => Date.parse(b.Created) - Date.parse(a.Created))[0];
        if (newest === undefined) return null;
        const mail = await request.get(`${MAIL_URL}/api/v1/message/${newest.ID}`);
        const { Text, HTML } = (await mail.json()) as { Text: string; HTML: string };
        code = /\b(\d{6})\b/.exec(`${Text}\n${HTML}`)?.[1];
        return code ?? null;
      },
      { message: `a code mailed to ${email}`, timeout: 15_000 },
    )
    .not.toBeNull();
  return code as string;
}

const emailField = (page: Page) => page.getByLabel('Email');
const codeField = (page: Page) => page.getByLabel('6-digit code');
const nameField = (page: Page) => page.getByLabel('Display name');
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/**
 * Screen 1 → screen 2: type an address, Continue.
 *
 * Supabase answers a second code request for the same address within its
 * cooldown with a 429 (`over_email_send_rate_limit`), which the page shows as a
 * rate-limit alert and stays on screen 1 — that is the right behaviour, and what
 * a returning person who asks twice in a row meets. So this presses Continue
 * again until the code screen opens.
 */
async function requestCode(page: Page, email: string): Promise<number> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in with email and password' }).click();
  await page.getByRole('button', { name: 'Email me a one-time code' }).click();
  await emailField(page).fill(email);
  const sentAt = Date.now() - 1000;
  await expect(async () => {
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(heading(page)).toHaveText('Check your email', { timeout: 2500 });
  }).toPass({ timeout: 45_000, intervals: [1500] });
  return sentAt;
}

test.describe('email-first sign-in', () => {
  test('the landing offers two choices; the code is behind the password screen', async ({ page }) => {
    await page.goto('/');
    await expect(heading(page)).toHaveText('Sign in');
    await expect(page.getByRole('button', { name: 'Sign in with email and password' })).toBeVisible();
    // No fields, no code link and no register button on the landing.
    await expect(emailField(page)).toHaveCount(0);
    await expect(page.getByLabel('Password')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Email me a one-time code' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /create a new account/i })).toHaveCount(0);
    await expect(heading(page)).toHaveCount(1);

    await page.getByRole('button', { name: 'Sign in with email and password' }).click();
    await page.getByRole('button', { name: 'Email me a one-time code' }).click();
    await expect(heading(page)).toHaveText('Sign in with a code');
    await expect(emailField(page)).toBeVisible();
    await expect(emailField(page)).toHaveAttribute('autocomplete', 'email');
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
    await expect(page.getByText(/By continuing, you agree/)).toBeVisible();
  });

  test('a new person: address → code → name → in, with the name saved', async ({ page, request }) => {
    const email = freshEmail('new');
    const sentAt = await requestCode(page, email);

    // Screen 2: one code field, no email asked again, the address masked.
    await expect(page.getByLabel('Email')).toHaveCount(0);
    await expect(page.getByText(`${email[0]}***@example.com`)).toBeVisible();
    await expect(codeField(page)).toBeFocused();
    await expect(codeField(page)).toHaveAttribute('autocomplete', 'one-time-code');
    await expect(codeField(page)).toHaveAttribute('inputmode', 'numeric');

    // Typing the sixth digit submits by itself: there is no Verify click here.
    await codeField(page).fill(await codeFor(request, email, sentAt));

    // Screen 3, only because this account has no name yet.
    await expect(heading(page)).toHaveText('What should we call you?');
    await expect(page.getByRole('heading', { name: 'Profile photo (optional)' })).toBeVisible();
    await expect(conversationList(page)).toHaveCount(0);

    // The name is required.
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(nameField(page)).toHaveAttribute('aria-invalid', 'true');

    const name = `Fresh ${runId().slice(-6)}`;
    await nameField(page).fill(name);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(conversationList(page)).toBeVisible();

    // The server profile — what other people see — carries the name too.
    const me = (await apiFor(page.request, await tokenOf(page)).get('/me')) as { displayName: string };
    expect(me.displayName).toBe(name);
  });

  test('the name step survives a reload: a new account is not let in nameless', async ({ page, request }) => {
    const email = freshEmail('reload');
    const sentAt = await requestCode(page, email);
    await codeField(page).fill(await codeFor(request, email, sentAt));
    await expect(heading(page)).toHaveText('What should we call you?');

    await page.reload();
    await expect(heading(page)).toHaveText('What should we call you?');
    await expect(conversationList(page)).toHaveCount(0);

    await nameField(page).fill('After Reload');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(conversationList(page)).toBeVisible();
  });

  test('a returning person goes straight in: no name step', async ({ browser, request }) => {
    const email = freshEmail('again');

    // First visit: make the account and name it.
    const first = await (await browser.newContext()).newPage();
    try {
      const sentAt = await requestCode(first, email);
      await codeField(first).fill(await codeFor(request, email, sentAt));
      await nameField(first).fill('Returning Person');
      await first.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(conversationList(first)).toBeVisible();
    } finally {
      await first.context().close();
    }

    // Second visit, a clean browser: the same address, the new code, and in.
    const second = await (await browser.newContext()).newPage();
    try {
      const sentAt = await requestCode(second, email);
      await codeField(second).fill(await codeFor(request, email, sentAt));
      await expect(conversationList(second)).toBeVisible();
      await expect(second.getByRole('heading', { name: 'What should we call you?' })).toHaveCount(0);
    } finally {
      await second.context().close();
    }
  });

  test('nothing before the code says whether an account exists', async ({ browser }) => {
    const seen: string[] = [];
    // The seeded demo account and an address nobody has used.
    for (const email of ['an@example.com', freshEmail('ghost')]) {
      const page = await (await browser.newContext()).newPage();
      try {
        await requestCode(page, email);
        const text = (await page.locator('main').innerText()).replace(/\S+@example\.com/g, '<masked>');
        seen.push(text.replace(/\S\*\*\*@example\.com/g, '<masked>'));
      } finally {
        await page.context().close();
      }
    }
    expect(seen[0]).toBe(seen[1]);
  });

  test('a wrong code says so, keeps the field to retry, and does not sign in', async ({ page, request }) => {
    const email = freshEmail('wrong');
    const sentAt = await requestCode(page, email);
    const real = await codeFor(request, email, sentAt);
    const wrong = real === '000000' ? '111111' : '000000';

    await codeField(page).fill(wrong);
    await expect(page.getByRole('alert')).toContainText(/wrong or has expired/i);
    await expect(heading(page)).toHaveText('Check your email');
    await expect(codeField(page)).toBeFocused();
    await expect(conversationList(page)).toHaveCount(0);

    // Typing again clears the stale message, and the right code gets through.
    await codeField(page).fill(real);
    await expect(heading(page)).toHaveText('What should we call you?');
  });

  test('a short code is not sent: Verify says what is missing', async ({ page }) => {
    await requestCode(page, freshEmail('short'));
    await codeField(page).fill('123');
    await page.getByRole('button', { name: 'Verify code' }).click();
    await expect(page.getByRole('alert')).toContainText(/6-digit code/i);
    await expect(heading(page)).toHaveText('Check your email');
  });

  test('a pasted code with a space in it works', async ({ page, request }) => {
    const email = freshEmail('paste');
    const sentAt = await requestCode(page, email);
    const code = await codeFor(request, email, sentAt);
    await codeField(page).fill(`${code.slice(0, 3)} ${code.slice(3)}`);
    await expect(heading(page)).toHaveText('What should we call you?');
  });

  test('resend counts down, and "Use a different email" keeps the address to edit', async ({ page }) => {
    const email = freshEmail('resend');
    await requestCode(page, email);

    const resend = page.getByRole('button', { name: /Send a new code in 0:\d\d|Send a new code in 1:00/ });
    await expect(resend).toBeDisabled();

    await page.getByRole('button', { name: 'Use a different email' }).click();
    await expect(heading(page)).toHaveText('Sign in with a code');
    await expect(emailField(page)).toHaveValue(email);
    await expect(emailField(page)).toBeFocused();
  });

  test('the password screen has forgot password, the code link and registration', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign in with email and password' }).click();
    await expect(heading(page)).toHaveText('Sign in with your password');
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.getByRole('button', { name: /forgot password/i })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Email me a one-time code' })).toBeVisible();
    await page.getByRole('button', { name: 'Create a new account' }).click();
    await expect(heading(page)).toHaveText('Create your account');
    await expect(page.getByLabel('Confirm new password')).toBeVisible();
  });
});
