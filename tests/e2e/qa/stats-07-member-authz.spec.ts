import { test, expect } from '@playwright/test';
import { signedInPage, tokenOf, apiFor, groupWith, findUser, runId, AN, BINH } from '@e2e/support/fixtures';

test('FR-1.9 second clause: group admin endpoints reject a Member', async ({ browser, request }) => {
  const id = runId();
  const an = await signedInPage(browser, AN);
  const binh = await signedInPage(browser, BINH);
  const anApi = apiFor(request, await tokenOf(an));
  const binhApi = apiFor(request, await tokenOf(binh));

  const cid = await groupWith(anApi, `qa-authz-${id}`, [BINH]);
  const anUser = await findUser(binhApi, 'an@example.com');

  const results: Record<string, number> = {
    'PATCH /conversations/:id (rename — A3 only, FR-2.6)': await binhApi.status(
      'put',
      `/conversations/${cid}`,
      {
        name: 'hijacked',
      },
    ),
    'POST /conversations/:id/members (add — A3 only, FR-2.3)': await binhApi.status(
      'post',
      `/conversations/${cid}/members`,
      { userId: anUser.id },
    ),
    'DELETE /conversations/:id/members/:userId (remove — A3 only, FR-2.4)': await binhApi.status(
      'delete',
      `/conversations/${cid}/members/${anUser.id}`,
    ),
    'POST /conversations/:id/owner (transfer — A3 only, FR-2.5)': await binhApi.status(
      'post',
      `/conversations/${cid}/owner`,
      { userId: anUser.id },
    ),
  };

  // PATCH is not in the Api helper's verbs; do it by hand.
  const patch = await request.patch(`/api/v1/conversations/${cid}`, {
    headers: { Authorization: `Bearer ${await tokenOf(binh)}` },
    data: { name: `hijacked-${id}` },
  });
  results['PATCH /conversations/:id (rename)'] = patch.status();
  delete results['PATCH /conversations/:id (rename — A3 only, FR-2.6)'];

  for (const [k, v] of Object.entries(results)) console.log(`${v}  ${k}`);

  const allowed = Object.entries(results).filter(([, v]) => v < 400);
  expect(allowed, 'a Member must not be able to call any group admin endpoint').toEqual([]);
});
