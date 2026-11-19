import { expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { conversationList } from './fixtures';

/**
 * A throwaway account through the real email-first flow (FR-1.1): address → six-digit
 * code from the local Supabase's mail catcher → name. Nothing is sent anywhere real.
 *
 * For specs that need an account they may destroy — the seeded demo accounts are
 * shared by every other spec and must never be deleted.
 */
const MAIL_URL = process.env.INBUCKET_URL ?? 'http://127.0.0.1:54324';

/** The newest six-digit code mailed to `email` since `notBefore`, polled until it arrives. */
export async function codeFor(request: APIRequestContext, email: string, notBefore = 0): Promise<string> {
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

/** Signs a brand-new address up and in, with `displayName`, and lands on the conversation list. */
export async function signUpThrowaway(
  page: Page,
  request: APIRequestContext,
  email: string,
  displayName: string,
): Promise<void> {
  await page.goto('/');
  // Landing → password screen → the emailed code (D-155 put it behind the password screen).
  await page.getByRole('button', { name: 'Sign in with email and password' }).click();
  await page.getByRole('button', { name: 'Email me a one-time code' }).click();
  await page.getByLabel('Email').fill(email);
  const sentAt = Date.now() - 1000;
  const heading = page.getByRole('heading', { level: 1 });
  // A second code request inside Supabase's cooldown answers 429 and stays on screen 1: press again.
  await expect(async () => {
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(heading).toHaveText('Check your email', { timeout: 2500 });
  }).toPass({ timeout: 45_000, intervals: [1500] });

  await page.getByLabel('6-digit code').fill(await codeFor(request, email, sentAt));
  await page.getByLabel('Display name').fill(displayName);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(conversationList(page)).toBeVisible();
}
