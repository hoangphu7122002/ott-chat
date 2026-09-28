import { test } from '@playwright/test';
import { AN, apiFor, findUser, signIn, tokenOf, runId } from '@e2e/support/fixtures';

test('recon', async ({ page, request }) => {
  await signIn(page, AN);
  const api = apiFor(request, await tokenOf(page));
  const conv = (await api.post('/conversations', {
    kind: 'group',
    name: `rb recon ${runId()}`,
    memberIds: [],
  })) as { id: string };
  const binh = await findUser(api, 'binh');
  console.log('binh', JSON.stringify(binh));
  console.log('add', await api.status('post', `/conversations/${conv.id}/members`, { userId: binh.id }));
  for (const b of ['Trần Văn', 'Nguyễn Thị', 'hello'])
    await api.post(`/conversations/${conv.id}/messages`, {
      clientMsgId: crypto.randomUUID(),
      kind: 'text',
      body: b,
    });
  for (const q of ['tran', 'nguyen', 'ngu', 'x'.repeat(101), '']) {
    const r = await request.get(
      `/api/v1/conversations/${conv.id}/messages/search?q=${encodeURIComponent(q)}`,
      { headers: { Authorization: `Bearer ${await tokenOf(page)}` } },
    );
    console.log('search', q.slice(0, 10), r.status(), (await r.text()).slice(0, 400));
  }
  const m = await request.get(`/api/v1/conversations/${conv.id}/media?kind=media`, {
    headers: { Authorization: `Bearer ${await tokenOf(page)}` },
  });
  console.log('media', m.status(), await m.text());
  const m2 = await request.get(`/api/v1/conversations/${conv.id}/media`, {
    headers: { Authorization: `Bearer ${await tokenOf(page)}` },
  });
  console.log('media2', m2.status(), await m2.text());
});
