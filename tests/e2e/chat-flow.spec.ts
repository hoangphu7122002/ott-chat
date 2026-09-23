import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * T5's e2e proof (ADR-005, D-89, D-91): sign in → create a group → add a
 * member → send a message → the member reads it — against the real chat and
 * identity services, `VITE_USE_MOCK_*=false`. Tagged `@smoke` because it is
 * also the scenario ADR-005 names for the post-deploy subset.
 *
 * "Create a group" and "add a member" have no screen yet — T6's file scope
 * was the conversation list, message view and composer only (the plan calls
 * this out: `docs/plan/release-3-chat-http.md` §T6). Rather than quietly
 * routing around that gap, this test names it: those two steps go through
 * the same `/api/v1` HTTP surface the UI itself calls, authenticated with
 * the token the real sign-in above just produced. Every step a screen
 * exists for — signing in, sending, reading — goes through the UI.
 *
 * Seed accounts and password are `supabase/seed.sql`. The group name and
 * message body are unique per run (D-90's discipline, even though this
 * layer is e2e rather than integration) so parallel or repeated runs never
 * collide on state a previous run left behind.
 */

const PASSWORD = 'correct-horse-8';
const OWNER_EMAIL = 'an@example.com';
const MEMBER_EMAIL = 'binh@example.com';
const MEMBER_SEARCH_QUERY = 'binh';

interface ConversationDto {
  readonly id: string;
}

interface UserSearchResultDto {
  readonly id: string;
  readonly displayName: string;
}

async function signIn(page: Page, email: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  // The shell only renders once AuthContext has a signed-in user (App.tsx) —
  // this is the wait, not an arbitrary timeout.
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

/**
 * `ott.auth.token` (`tokenStorage.ts`, D-97) is the same token `httpClient`
 * attaches to every `/api/v1` call this page makes — reading it back is what
 * lets this test call the two routes with no screen yet as the signed-in
 * owner, rather than re-deriving a session a second way.
 */
async function accessToken(page: Page): Promise<string> {
  const token = await page.evaluate(() => window.localStorage.getItem('ott.auth.token'));
  if (token === null) throw new Error('expected an access token in localStorage after sign-in');
  return token;
}

test('@smoke sign in, create a group, add a member, send a message, the member reads it', async ({
  browser,
}) => {
  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();

  await test.step('owner signs in', () => signIn(ownerPage, OWNER_EMAIL));

  const token = await accessToken(ownerPage);
  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const conversation = await test.step('create a group (API — no screen for this yet)', async () => {
    const response = await ownerPage.request.post('/api/v1/conversations', {
      headers: { Authorization: `Bearer ${token}` },
      data: { kind: 'group', name: `e2e group ${runId}`, memberIds: [] },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()) as ConversationDto;
  });

  await test.step('add a member (API — no screen for this yet)', async () => {
    const search = await ownerPage.request.get(`/api/v1/users?q=${MEMBER_SEARCH_QUERY}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(search.ok(), await search.text()).toBeTruthy();
    const results = (await search.json()) as UserSearchResultDto[];
    const match = results[0];
    if (match === undefined) {
      throw new Error(`no user matched "${MEMBER_SEARCH_QUERY}" — is supabase/seed.sql loaded?`);
    }

    const response = await ownerPage.request.post(`/api/v1/conversations/${conversation.id}/members`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { userId: match.id },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  });

  const messageBody = `hello from the e2e suite — ${runId}`;

  await test.step('owner sends a message', async () => {
    await ownerPage.goto(`/c/${conversation.id}`);
    await ownerPage.getByPlaceholder('Message').fill(messageBody);
    await ownerPage.getByRole('button', { name: 'Send' }).click();

    await expect(ownerPage.getByText(messageBody)).toBeVisible();
    // Confirmed by the server, not just drawn optimistically (FR-3.3): the
    // bubble's status line stops reading "Sending…" once a real seq lands.
    await expect(ownerPage.getByText('Sending…')).toHaveCount(0);
  });

  await test.step('the member reads it', async () => {
    const memberContext = await browser.newContext();
    const memberPage = await memberContext.newPage();
    try {
      await signIn(memberPage, MEMBER_EMAIL);
      // No realtime yet (release #4) — a fresh navigation is what "reads it"
      // means at this layer: `useMessages` loads history once, on mount.
      await memberPage.goto(`/c/${conversation.id}`);
      await expect(memberPage.getByText(messageBody)).toBeVisible();
    } finally {
      await memberContext.close();
    }
  });

  await ownerContext.close();
});
