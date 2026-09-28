import { test, expect } from '@playwright/test';
import { register, raw, apiFor } from './r11-people-support';

// D-122: the server stores an avatar URL only after HeadObject + prefix check on an avatarKey.
test('legacy free-text avatarUrl is refused on PATCH /me and PATCH /conversations/:id (owner and member)', async ({
  request,
}) => {
  const a = await register(request, 'la');
  const b = await register(request, 'lb');
  const g = (await apiFor(request, a.token).post('/conversations', {
    kind: 'group',
    name: `leg-${Date.now()}`,
    memberIds: [b.id],
  })) as { id: string };
  const evil = 'https://evil.example.com/track.png';
  const me = await raw(request, a.token, 'PATCH', '/me', { avatarUrl: evil });
  const seenByB = JSON.parse((await raw(request, b.token, 'GET', `/users/${a.id}`)).body).avatarUrl;
  const owner = await raw(request, a.token, 'PATCH', `/conversations/${g.id}`, { avatarUrl: evil });
  const member = await raw(request, b.token, 'PATCH', `/conversations/${g.id}`, {
    avatarUrl: evil + '?by=member',
  });
  const list = JSON.parse((await raw(request, b.token, 'GET', '/conversations')).body) as {
    id: string;
    avatarUrl: string | null;
  }[];
  console.log(
    JSON.stringify(
      {
        me: [me.status, me.body],
        seenByB,
        owner: [owner.status, owner.body],
        member: [member.status, member.body],
        groupAvatarNow: list.find((c) => c.id === g.id)!.avatarUrl,
      },
      null,
      1,
    ),
  );
  expect.soft(seenByB, 'PATCH /me avatarUrl free text stored and served to others').not.toBe(evil);
  expect
    .soft(String(list.find((c) => c.id === g.id)!.avatarUrl), 'group free-text avatarUrl stored')
    .not.toContain('evil.example.com');
  expect(member.status).toBeGreaterThanOrEqual(400);
  expect(me.status).toBeGreaterThanOrEqual(400);
  expect(owner.status).toBeGreaterThanOrEqual(400);
  // regression: rename + displayName still accepted
  expect((await raw(request, a.token, 'PATCH', '/me', { displayName: 'renamed-ok' })).status).toBeLessThan(
    300,
  );
  expect(
    (await raw(request, a.token, 'PATCH', `/conversations/${g.id}`, { name: 'renamed-group' })).status,
  ).toBeLessThan(300);
});
