import { expect, test } from '@playwright/test';
import { messageIn, signIn, thread, tokenOf } from './support/fixtures';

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

/*
 * Sign-in and the token read are `support/fixtures.ts`'s, not this file's.
 *
 * They used to be copied here, and the copy is why the redesign cost two files
 * instead of one: both waited for a `Sign out` button that T1 moved behind the
 * Profile entry, and both had to be found before the gate could go green. A
 * helper duplicated into the spec that uses it is a selector written twice —
 * the same shape as `docs/ops/servant-findings.md` F-16, one layer up.
 *
 * `tokenOf` reads `ott.auth.token` (`tokenStorage.ts`, D-97), the same token
 * `httpClient` attaches to every `/api/v1` call this page makes — which is what
 * lets the two steps with no screen yet run as the signed-in owner rather than
 * re-deriving a session a second way.
 */

test('@smoke sign in, create a group, add a member, send a message, the member reads it', async ({
  browser,
}) => {
  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();

  await test.step('owner signs in', () => signIn(ownerPage, OWNER_EMAIL));

  const token = await tokenOf(ownerPage);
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

    // Scoped to the thread pane: since T1 the conversation list stays on screen
    // beside the thread at >=768px and previews the last message, so the body
    // this test sent is on the page twice and an unscoped `getByText` is a
    // strict-mode violation. The pane, not the preview, is what "sent" means.
    await expect(messageIn(ownerPage, messageBody)).toBeVisible();
    // Confirmed by the server, not just drawn optimistically (FR-3.3): the
    // bubble's status line stops reading "Sending…" once the send is
    // acknowledged. (`#{seq}` no longer reaches the DOM at all — the redesign
    // replaced it with a time, which is what every messenger prints there, and
    // the seq stays in the model. Nothing here asserted on it, and nothing
    // should: it was an internal ordering number on screen, i.e. the defect.)
    await expect(thread(ownerPage).getByText('Sending…')).toHaveCount(0);
  });

  await test.step('the member reads it', async () => {
    const memberContext = await browser.newContext();
    const memberPage = await memberContext.newPage();
    try {
      await signIn(memberPage, MEMBER_EMAIL);
      // No realtime yet (release #4) — a fresh navigation is what "reads it"
      // means at this layer: `useMessages` loads history once, on mount.
      await memberPage.goto(`/c/${conversation.id}`);
      await expect(messageIn(memberPage, messageBody)).toBeVisible();
    } finally {
      await memberContext.close();
    }
  });

  await ownerContext.close();
});
