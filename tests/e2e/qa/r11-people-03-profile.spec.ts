import { test, expect } from '@playwright/test';
import { register, signInAs, raw, main, apiFor } from './r11-people-support';
import { direct, send } from './sweep-support';

const nameOf = (email: string) => email.split('@')[0]!;

test('profile /u/<id>: name, avatar slot, groups in common, never email; reachable from DM header, members, contacts, search', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'pa');
  const b = await register(request, 'pb');
  const c = await register(request, 'pc');
  const api = apiFor(request, a.token);
  const g1 = (await api.post('/conversations', {
    kind: 'group',
    name: `common-one-${Date.now()}`,
    memberIds: [b.id],
  })) as { id: string; name: string };
  const g2 = (await api.post('/conversations', {
    kind: 'group',
    name: `common-two-${Date.now()}`,
    memberIds: [b.id, c.id],
  })) as { id: string; name: string };
  const g3 = (await api.post('/conversations', {
    kind: 'group',
    name: `notcommon-${Date.now()}`,
    memberIds: [c.id],
  })) as { id: string; name: string };
  // friends so B appears in contacts
  await raw(request, a.token, 'POST', '/friend-requests', { userId: b.id });
  await raw(request, b.token, 'POST', '/friend-requests', { userId: a.id });
  const dm = await direct(api, b.id);
  await send(api, dm, 'profile-hello');

  // API: profile body never carries email
  const prof = await raw(request, a.token, 'GET', `/users/${b.id}`);
  expect(prof.status).toBe(200);
  expect(prof.body).not.toContain('@');
  expect(prof.body).not.toContain(b.email);
  const search = await raw(request, a.token, 'GET', `/users?q=${nameOf(b.email)}`);
  expect(search.body).not.toContain(b.email);

  const errs: string[] = [];
  const pa = await signInAs(browser, a.email, errs);
  const checkProfile = async (how: string) => {
    await expect(pa).toHaveURL(new RegExp(`/u/${b.id}$`));
    const region = main(pa).getByRole('region', { name: nameOf(b.email) });
    await expect(region.getByRole('heading', { name: nameOf(b.email) })).toBeVisible();
    const common = main(pa).getByRole('region', { name: 'Groups in common' });
    await expect(common.getByText(g1.name)).toBeVisible();
    await expect(common.getByText(g2.name)).toBeVisible();
    await expect(common.getByText(g3.name)).toHaveCount(0);
    const html = await pa.content();
    expect(html, `email leaked on profile reached via ${how}`).not.toContain(b.email);
    console.log(`reached via ${how}: OK`);
  };

  // from DM header
  await pa.goto(`/c/${dm}`);
  await pa
    .getByRole('region', { name: 'Conversation' })
    .getByRole('link', { name: `view profile of ${nameOf(b.email)}` })
    .click();
  await checkProfile('DM header');
  // avatar placeholder (initial) rendered
  await pa.screenshot({ path: 'test-results/r11-people-03-profile.png' });

  // from member row in group info drawer
  await pa.goto(`/c/${g1.id}/info`);
  await pa
    .getByRole('region', { name: /Members/ })
    .getByRole('link', { name: nameOf(b.email) })
    .click();
  await checkProfile('member row');

  // from contacts
  await pa.goto('/contacts');
  await main(pa)
    .getByRole('link', { name: new RegExp(nameOf(b.email)) })
    .first()
    .click();
  await checkProfile('contacts');

  // from search
  await pa.goto('/contacts');
  await pa.getByRole('searchbox', { name: 'Find people' }).fill(nameOf(b.email));
  await main(pa)
    .getByRole('list')
    .first()
    .getByRole('link', { name: nameOf(b.email) })
    .click();
  await checkProfile('search');

  // group in common links to the group
  const link = main(pa)
    .getByRole('region', { name: 'Groups in common' })
    .getByRole('link', { name: new RegExp(g1.name) });
  console.log('common group is link:', await link.count());

  // own profile
  await pa.goto(`/u/${a.id}`);
  await expect(main(pa).getByText('This is you.')).toBeVisible();
  console.log('own /u:', (await main(pa).innerText()).replace(/\n/g, ' | '));
  expect(await pa.content()).not.toContain(a.email);
  // nonexistent
  await pa.goto('/u/00000000-0000-4000-8000-0000deadbeef');
  await expect(main(pa).getByText(/does not exist|Could not load/)).toBeVisible();
  console.log('errs', errs);
});

test('profile actions per friendship state (none/outgoing/incoming/friends/blocked_by_me) + blocked person sees no hint', async ({
  browser,
  request,
}) => {
  const a = await register(request, 'sa');
  const b = await register(request, 'sb');
  const errs: string[] = [];
  const pa = await signInAs(browser, a.email, errs);
  const pb = await signInAs(browser, b.email, errs);
  const buttons = async (p: typeof pa, id: string) => {
    await p.goto(`/u/${id}`);
    await expect(main(p).getByRole('heading', { level: 2 })).toBeVisible();
    await p.waitForTimeout(500);
    return (await main(p).getByRole('region').first().getByRole('button').allInnerTexts()).sort();
  };
  const log: Record<string, string[]> = {};
  log.none = await buttons(pa, b.id);
  await raw(request, a.token, 'POST', '/friend-requests', { userId: b.id });
  log.outgoing = await buttons(pa, b.id);
  log.incoming = await buttons(pb, a.id);
  await raw(request, b.token, 'POST', '/friend-requests', { userId: a.id });
  log.friends = await buttons(pa, b.id);
  // Block from UI
  await pa.goto(`/u/${b.id}`);
  await main(pa).getByRole('button', { name: 'Block' }).click();
  const dlg = pa.getByRole('alertdialog');
  await expect(dlg).toBeVisible();
  console.log('block dialog:', (await dlg.innerText()).replace(/\n/g, ' | '));
  await dlg.getByRole('button', { name: 'Block' }).click();
  await expect(main(pa).getByText('You blocked this person')).toBeVisible();
  log.blocked_by_me = await buttons(pa, b.id);
  log.blocked_viewer = await buttons(pb, a.id);
  const bView = await main(pb).innerText();
  console.log(JSON.stringify(log, null, 1));
  console.log('blocked person view of blocker:', bView.replace(/\n/g, ' | '));
  const bApi = await raw(request, b.token, 'GET', `/users/${a.id}`);
  console.log('blocked person API view:', bApi.body);
  expect(log.none).toEqual(['Add friend', 'Block']);
  expect(log.outgoing).toContain('Cancel request');
  expect(log.outgoing).not.toContain('Add friend');
  expect(log.incoming).toEqual(expect.arrayContaining(['Accept', 'Decline']));
  expect(log.friends).toEqual(expect.arrayContaining(['Message', 'Unfriend', 'Block']));
  expect(log.blocked_by_me).toContain('Unblock');
  expect(log.blocked_by_me).not.toContain('Message');
  expect(bView).not.toMatch(/blocked|can.t message/i);
  expect(JSON.parse(bApi.body).friendship).toBe('none');
});
