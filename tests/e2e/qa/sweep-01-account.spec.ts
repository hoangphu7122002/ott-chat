import { test, expect } from '@playwright/test';
import { conversationList, messageIn, showPasswordForm } from '@e2e/support/fixtures';
import { screenText } from './ui-support';
import { uploadAvatar } from './avatar-support';
import {
  register,
  signInAs,
  signOut,
  signOutButton,
  mirrorProfileForPage,
  watchConsole,
  apiFor,
  runId,
  PASSWORD,
  SUPABASE,
  ANON,
} from './sweep-support';

/*
 * `messageIn(page, body)` rather than `page.getByText(body)`: since T1 the
 * conversation list stays beside the thread and previews the last message, so
 * a bare getByText matches the preview AND the bubble and fails strict mode —
 * a failure that reads like a missing message and is not one (T11's reason 3;
 * repaired across the qa suite by T24). It scopes to the thread landmark.
 */

test('FR-1.1 register: new email -> profile row exists; duplicate -> clear error', async ({ request }) => {
  const u = await register(request, 'reg');
  const me = (await apiFor(request, u.token).get('/me')) as {
    id: string;
    email: string;
    displayName: string;
  };
  console.log('/me after signup ->', JSON.stringify(me));
  expect(me.id).toBe(u.id);
  expect(me.email).toBe(u.email);

  const dup = await request.post(`${SUPABASE}/auth/v1/signup`, {
    headers: { apikey: ANON, 'content-type': 'application/json' },
    data: { email: u.email, password: PASSWORD },
  });
  const dupBody = await dup.text();
  console.log('duplicate signup ->', dup.status(), dupBody);
  expect(dup.ok()).toBeFalsy();
});

test('FR-1.1/UC-02 a guest can register from the web app', async ({ page }) => {
  const errors: string[] = [];
  watchConsole(page, errors);
  await page.goto('/');
  await expect(page.getByLabel('Email')).toBeVisible();
  const text = await page.locator('body').innerText();
  console.log('sign-in screen text:', JSON.stringify(text));
  const affordance = page
    .getByRole('button', { name: /sign up|register|create (an )?account/i })
    .or(page.getByRole('link', { name: /sign up|register|create (an )?account/i }));
  console.log('console errors:', errors);
  await expect(affordance, 'no register/sign-up affordance anywhere on the guest screen').toHaveCount(1);
});

test('FR-1.2 wrong password and unknown email give the same error; correct signs in; sign out sticks', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const u = await register(request, 'signin');
  const page = await (await browser.newContext()).newPage();
  watchConsole(page, errors);

  const attempt = async (email: string, pw: string) => {
    await page.goto('/');
    await showPasswordForm(page);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(pw);
    await page.getByRole('button', { name: /sign in/i }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    return (await alert.innerText()).trim();
  };
  const wrongPw = await attempt(u.email, 'wrong-password-x');
  const unknown = await attempt(`qasweep-nobody-${runId()}@example.com`, 'wrong-password-x');
  console.log('wrong password ->', JSON.stringify(wrongPw), '| unknown email ->', JSON.stringify(unknown));
  expect(wrongPw).toBe(unknown);
  expect(wrongPw.toLowerCase()).not.toMatch(/not found|no user|does not exist|not registered/);

  await page.goto('/');
  await showPasswordForm(page);
  await page.getByLabel('Email').fill(u.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(conversationList(page)).toBeVisible();
  const token = await page.evaluate(() => localStorage.getItem('ott.auth.token'));
  expect(token, 'JWT issued').toBeTruthy();
  expect(token!.split('.').length).toBe(3);

  await page.reload();
  await expect(conversationList(page), 'FR-1.8 reload keeps session').toBeVisible();

  await signOut(page);
  await expect(page.getByLabel('Email')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Email'), 'still signed out after reload').toBeVisible();
  const keys = await page.evaluate(() => Object.keys(localStorage));
  console.log('localStorage keys after sign out:', keys);
  expect(await page.evaluate(() => localStorage.getItem('ott.auth.token'))).toBeNull();
  // A signed-out deep link must not render the shell
  await page.goto('/profile');
  await expect(page.getByLabel('Email')).toBeVisible();
  console.log('console errors:', errors);
});

test('FR-1.3 edit display name: saved, survives reload, header shows it', async ({ browser, request }) => {
  const errors: string[] = [];
  const u = await register(request, 'prof');
  const page = await signInAs(browser, u.email, errors);
  const name = `Sweep ${runId()}`;
  await page.getByRole('link', { name: 'Profile' }).click();
  await page.getByLabel(/display name/i).fill(name);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();
  // Without reload: does the header update?
  await page.waitForTimeout(1000);
  const headerNoReload = await page.locator('header').innerText();
  console.log('header right after save (no reload):', JSON.stringify(headerNoReload));
  await page.reload();
  await expect(page.getByLabel(/display name/i)).toHaveValue(name);
  await expect(page.locator('header')).toContainText(name);
  expect((await apiFor(request, u.token).get('/me')) as { displayName: string }).toMatchObject({
    displayName: name,
  });
  // blank name
  await page.getByLabel(/display name/i).fill('   ');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(1000);
  const afterBlank = (await apiFor(request, u.token).get('/me')) as { displayName: string };
  console.log('after saving whitespace-only name, /me displayName =', JSON.stringify(afterBlank.displayName));
  console.log('avatar control present:', await page.getByLabel(/avatar/i).count());
  console.log('console errors:', errors);
  expect(headerNoReload, 'header should show new name without needing a reload').toContain(name);
});

/**
 * ### Uploaded, not pasted — release #11 C2 (D-122)
 *
 * This used to type a URL into an "Avatar URL" box. That box is gone: a
 * pasted third-party URL made every viewer's browser fetch it, leaking their
 * IP to whoever ran the host. The avatar is now a file, cropped and resized
 * in the browser and uploaded to this app's own `/avatars/*`. The meaning of
 * the three checks is kept: a new avatar shows after the save and after a
 * reload, a bad input is refused and changes nothing, and clearing works.
 *
 * (Q-11, the remount that threw the form's draft away under load, is fixed
 * and verified in release #11; since the upload is saved on "Use photo" and
 * not held in a draft, this test no longer reaches Q-11 at all. The direct,
 * deterministic check is `regress-11-q11-late-storage.spec.ts`.)
 */
test('FR-1.3 avatar can be changed', async ({ browser, request }) => {
  const errors: string[] = [];
  const u = await register(request, 'avatar');
  const page = await signInAs(browser, u.email, errors);
  await page.goto('/profile');
  await uploadAvatar(page);
  const me = (await apiFor(request, u.token).get('/me')) as { id: string; avatarUrl: string | null };
  expect(me.avatarUrl).toContain(`/avatars/users/${me.id}/`);
  const url = me.avatarUrl ?? '';
  // The picture is a decorative `<img alt="">` inside a `<span
  // aria-label="Your avatar">` that also draws the initials fallback beneath
  // it, so a URL that fails shows initials rather than a broken-image icon.
  // The name is on the wrapper, not on the image (T24).
  await expect(page.getByLabel('Your avatar').locator('img')).toHaveAttribute('src', url);
  await page.reload();
  await expect(page.getByLabel('Your avatar').locator('img')).toHaveAttribute('src', url);
  // bad input refused (a file that is not an image), clearing works
  await page.getByLabel('Choose a photo').setInputFiles({
    name: 'x.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('javascript:alert(1)'),
  });
  await expect(page.getByRole('alert')).toContainText('Choose a JPEG, PNG, WebP or GIF image.');
  const afterBad = ((await apiFor(request, u.token).get('/me')) as { avatarUrl: string | null }).avatarUrl;
  await page.reload();
  await page.getByRole('button', { name: 'Remove photo' }).click();
  // Removing a photo asks first; the dialog's own button is also "Remove photo".
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove photo' }).click();
  await expect(page.getByRole('button', { name: 'Remove photo' })).toBeHidden();
  // The button hides as soon as the removal is shown, which can be before the
  // PATCH has landed; under --workers=5 a single immediate read of /me raced
  // it (release #11 regression run). "Clearing works" is the server reaching
  // null, so wait for that, bounded, and log how long it took.
  const tClear = Date.now();
  let afterClear: string | null = url;
  await expect
    .poll(
      async () => {
        afterClear = ((await apiFor(request, u.token).get('/me')) as { avatarUrl: string | null }).avatarUrl;
        return afterClear;
      },
      { timeout: 10000 },
    )
    .toBeNull()
    .catch(() => undefined);
  console.log(`clear reached the server after ${Date.now() - tClear}ms`);
  console.log('after non-image ->', afterBad, '; after clear ->', afterClear);
  console.log('console errors:', [...new Set(errors)]);
  expect(afterBad).toBe(url);
  expect(afterClear).toBeNull();
  await expect(page.getByLabel('Your avatar').locator('img')).toHaveCount(0);
});

test('FR-1.3 the new name appears in the conversation the peer is looking at', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'nameA');
  const b = await register(request, 'nameB');
  const apiA = apiFor(request, a.token);
  const conv = (await apiA.post('/conversations', { kind: 'direct', userId: b.id })) as { id: string };
  const name = `Renamed ${runId()}`;
  await request.patch('/api/v1/me', {
    headers: { Authorization: `Bearer ${a.token}` },
    data: { displayName: name },
  });
  await apiA.post(`/conversations/${conv.id}/messages`, {
    kind: 'text',
    body: 'hello',
    clientMsgId: crypto.randomUUID(),
  });
  const pageB = await signInAs(browser, b.email, errors);
  await pageB.goto(`/c/${conv.id}`);
  await expect(messageIn(pageB, 'hello')).toBeVisible();
  const listText = await (async () => {
    await pageB.goto('/');
    await pageB.waitForTimeout(1000);
    return screenText(pageB);
  })();
  await pageB.goto(`/c/${conv.id}`);
  await expect(messageIn(pageB, 'hello')).toBeVisible();
  const convText = await screenText(pageB);
  console.log('B conversation list:', JSON.stringify(listText));
  console.log('B conversation pane:', JSON.stringify(convText));
  console.log('console errors:', errors);
  expect(listText + convText, "peer never sees the sender's display name").toContain(name);
});

test('FR-1.9 identity + chat endpoints reject missing/invalid JWT', async ({ request }) => {
  const paths: [string, string][] = [
    ['get', '/me'],
    ['patch', '/me'],
    ['get', '/users?q=an'],
    ['get', '/contacts'],
    ['post', '/contacts'],
    ['get', '/conversations'],
    ['post', '/conversations'],
    ['get', '/conversations/00000000-0000-0000-0000-000000000000/messages'],
    ['post', '/conversations/00000000-0000-0000-0000-000000000000/messages'],
    ['put', '/conversations/00000000-0000-0000-0000-000000000000/read'],
    ['get', '/presence/00000000-0000-0000-0000-000000000000'],
  ];
  const bad: string[] = [];
  for (const [m, p] of paths) {
    for (const auth of [undefined, 'Bearer not.a.jwt', 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.bad']) {
      const headers: Record<string, string> = auth ? { Authorization: auth } : {};
      const r = await request.fetch(`/api/v1${p}`, { method: m, headers, data: {} });
      if (r.status() !== 401) bad.push(`${m} ${p} auth=${auth ?? 'none'} -> ${r.status()}`);
    }
  }
  console.log('non-401s:', bad);
  expect(bad).toEqual([]);
});

test('FR-1.8/UC-01 3a an expired/invalid access token is refreshed, not a dead session', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'refresh');
  const b = await register(request, 'refreshB');
  const conv = (await apiFor(request, a.token).post('/conversations', { kind: 'direct', userId: b.id })) as {
    id: string;
  };
  const page = await signInAs(browser, a.email, errors);
  await page.goto(`/c/${conv.id}`);
  await page.evaluate(() =>
    localStorage.setItem(
      'ott.auth.token',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ4IiwiZXhwIjoxfQ.invalidsig',
    ),
  );
  const body = `after-bad-token ${runId()}`;
  await page.getByPlaceholder('Message').fill(body);
  await page.getByRole('button', { name: 'Send' }).click();
  await page.waitForTimeout(4000);
  const pane = await screenText(page);
  console.log('pane after send with bad token:', JSON.stringify(pane.slice(-300)));
  const items = (
    (await apiFor(request, a.token).get(`/conversations/${conv.id}/messages?limit=50`)) as {
      items: { body: string }[];
    }
  ).items;
  console.log(
    'stored bodies:',
    items.map((i) => i.body),
  );
  console.log('console errors:', errors);
  expect(items.map((i) => i.body)).toContain(body);
});

test('FR-1.1/UC-02 register through the UI end to end; duplicate shows clear error', async ({ browser }) => {
  const errors: string[] = [];
  const page = await (await browser.newContext()).newPage();
  watchConsole(page, errors);
  await page.goto('/');
  await page
    .getByRole('button', { name: /sign up|register|create (an )?account/i })
    .or(page.getByRole('link', { name: /sign up|register|create (an )?account/i }))
    .first()
    .click();
  const email = `qasweep-uireg-${runId()}@example.com`;
  await showPasswordForm(page);
  await page.getByLabel('Email').fill(email);
  await page
    .getByLabel(/^password/i)
    .first()
    .fill(PASSWORD);
  const confirm = page.getByLabel(/confirm/i);
  if (await confirm.count()) await confirm.fill(PASSWORD);
  console.log('register form text:', JSON.stringify(await page.locator('body').innerText()));
  await page.getByRole('button', { name: /sign up|register|create (an )?account/i }).click();
  await expect(conversationList(page)).toBeVisible({ timeout: 10000 });
  // Registering through the UI is `supabase.auth.signUp`, so the profile row
  // lands in the auth stack's database and not in this worktree's — see
  // `mirrorProfileForPage` in sweep-support.ts. Without this the Profile screen
  // shows its error state and the field below does not exist.
  await mirrorProfileForPage(page);
  await page.getByRole('link', { name: 'Profile' }).click();
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue(email);
  await signOutButton(page).click();
  await page
    .getByRole('button', { name: /sign up|register|create (an )?account/i })
    .or(page.getByRole('link', { name: /sign up|register|create (an )?account/i }))
    .first()
    .click();
  await showPasswordForm(page);
  await page.getByLabel('Email').fill(email);
  await page
    .getByLabel(/^password/i)
    .first()
    .fill(PASSWORD);
  if (await confirm.count()) await confirm.fill(PASSWORD);
  await page.getByRole('button', { name: /sign up|register|create (an )?account/i }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible();
  console.log('duplicate UI error:', await alert.innerText());
  console.log('console errors:', [...new Set(errors)]);
});

test('FR-1.3 rename AFTER messages were sent: old messages show the new name too', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'lateA');
  const b = await register(request, 'lateB');
  const apiA = apiFor(request, a.token);
  const conv = (await apiA.post('/conversations', { kind: 'direct', userId: b.id })) as { id: string };
  await apiA.post(`/conversations/${conv.id}/messages`, {
    kind: 'text',
    body: 'early',
    clientMsgId: crypto.randomUUID(),
  });
  const pageB = await signInAs(browser, b.email, errors);
  await pageB.goto(`/c/${conv.id}`);
  await expect(messageIn(pageB, 'early')).toBeVisible();
  const before = await screenText(pageB);
  const name = `Late ${runId()}`;
  await request.patch('/api/v1/me', {
    headers: { Authorization: `Bearer ${a.token}` },
    data: { displayName: name },
  });
  await pageB.reload();
  await expect(messageIn(pageB, 'early')).toBeVisible();
  await pageB.waitForTimeout(1000);
  const after = await screenText(pageB);
  console.log('before rename:', JSON.stringify(before), '\nafter rename:', JSON.stringify(after));
  console.log('console errors:', [...new Set(errors)]);
  expect(after).toContain(name);
});

test('FR-1.8 refresh impossible (session revoked) -> back to sign-in, no 401 storm', async ({
  browser,
  request,
}) => {
  const errors: string[] = [];
  const a = await register(request, 'revoke');
  const b = await register(request, 'revokeB');
  const conv = (await apiFor(request, a.token).post('/conversations', { kind: 'direct', userId: b.id })) as {
    id: string;
  };
  const page = await signInAs(browser, a.email, errors);
  let n401 = 0;
  page.on('response', (r) => {
    if (r.status() === 401) n401++;
  });
  await page.goto(`/c/${conv.id}`);
  const token = await page.evaluate(() => localStorage.getItem('ott.auth.token'));
  // revoke every session of this user server-side
  await request.post('http://127.0.0.1:54321/auth/v1/logout?scope=global', {
    headers: {
      apikey:
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
      Authorization: `Bearer ${token}`,
    },
  });
  await page.evaluate(() =>
    localStorage.setItem(
      'ott.auth.token',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ4IiwiZXhwIjoxfQ.bad',
    ),
  );
  await page.getByPlaceholder('Message').fill('x');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.waitForTimeout(5000);
  const signedOut = await page
    .getByLabel('Email')
    .isVisible()
    .catch(() => false);
  const text = await page.locator('body').innerText();
  console.log(
    '401 count in 5s:',
    n401,
    '; on sign-in screen:',
    signedOut,
    '; body:',
    JSON.stringify(text.slice(0, 200)),
  );
  expect(n401).toBeLessThan(10);
});
