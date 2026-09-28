import { expect, test } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import {
  UUID_RE,
  befriend,
  fresh,
  groupByApi,
  lineTexts,
  messageRows,
  openThread,
  pageFor,
  send,
  shot,
  switchLocale,
  systemRows,
} from '@e2e/qa/r11-groups-support';
import type { User } from '@e2e/qa/r11-groups-support';

async function rename(u: User, conv: string, name: string, request: APIRequestContext) {
  const r = await request.patch(`/api/v1/conversations/${conv}`, {
    headers: { Authorization: `Bearer ${u.token}` },
    data: { name },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
}

/** §4: receipt under the newest NON-system message; a system line never starts/continues a run. */
test('C-receipt-run: receipt sits under the newest user message, never a system line; system line breaks the run', async ({
  browser,
  request,
}) => {
  const id = runId();
  const tag = id.slice(-4);
  const owner = await fresh(request, `Oda ${tag}`);
  const bea = await fresh(request, `Bea ${tag}`);
  const cy = await fresh(request, `Cy ${tag}`);
  await befriend(owner, bea);
  await befriend(owner, cy);
  const conv = await groupByApi(owner, `qa11 rr ${id}`, [bea, cy]);
  await send(bea, conv, `b1-${id}`);
  await send(bea, conv, `b2-${id}`);
  await rename(owner, conv, `qa11 rr2 ${id}`, request);
  await send(bea, conv, `b3-${id}`);

  // Cy reads everything
  const pcy = await pageFor(browser, cy);
  await openThread(pcy, conv);
  await expect(pcy.getByText(`b3-${id}`, { exact: true })).toBeVisible();
  await pcy.waitForTimeout(1500);
  // now a system line becomes the newest message
  await rename(owner, conv, `qa11 rr3 ${id}`, request);

  const pb = await pageFor(browser, bea);
  await openThread(pb, conv);
  await expect(systemRows(pb)).toHaveCount(3, { timeout: 10_000 });
  const receipts = pb.getByTestId('thread-scroll').getByLabel(/seen by/i);
  await expect(receipts, 'exactly one receipt').toHaveCount(1, { timeout: 10_000 });
  const inSystem = await receipts.first().evaluate((el) => el.closest('[data-system="true"]') !== null);
  expect(inSystem, 'receipt not under a system line').toBe(false);
  const receiptRowText = await receipts
    .first()
    .evaluate(
      (el) => (el.closest('[data-message="true"]') ?? el.parentElement?.parentElement)?.textContent ?? '',
    );
  expect(receiptRowText, 'receipt belongs to b3 (newest non-system)').toContain(`b3-${id}`);
  await shot(pb, 'receipt-bea');

  // Run: in Cy's view, Bea's b1,b2 are a run; b3 after the system line must start a new run
  await pcy.reload();
  await expect(systemRows(pcy)).toHaveCount(3, { timeout: 10_000 });
  const rowsWithLabel = await messageRows(pcy).evaluateAll(
    (rows, who) =>
      rows.filter((r) => (r.textContent ?? '').includes(who as string)).map((r) => r.textContent ?? ''),
    bea.name,
  );
  await shot(pcy, 'run-cy');
  console.log(`[C-run] rows carrying the sender label: ${JSON.stringify(rowsWithLabel)}`);
  expect(rowsWithLabel.length, 'b1 starts a run; b3 after the system line starts another').toBe(2);
  expect(
    rowsWithLabel.some((t) => t.includes(`b3-${id}`)),
    'b3 carries the run label',
  ).toBe(true);
});

/** §4: members_added caps at "A, B and N others" client-side. The real add API is one person per call, so the multi-id event is injected into the history response. */
test('C-cap: members_added with 2/3/5 people → "A and B", "A, B and 1 other", "A, B and 3 others" (en + vi)', async ({
  browser,
  request,
}) => {
  const id = runId();
  const tag = id.slice(-4);
  const owner = await fresh(request, `Ola ${tag}`);
  const ppl: User[] = [];
  for (const n of ['Ana', 'Ben', 'Cat', 'Dan', 'Eve']) {
    const u = await fresh(request, `${n} ${tag}`);
    await befriend(owner, u);
    ppl.push(u);
  }
  const conv = await groupByApi(owner, `qa11 cap ${id}`, ppl);
  const viewer = ppl[0]!;
  const page = await pageFor(browser, viewer);
  const fixed = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const mk = (seq: number, ids: string[]) => ({
    id: fixed[seq % 3]!, // same seq → same id across a StrictMode double fetch
    conversationId: conv,
    senderId: owner.id,
    kind: 'system',
    body: '',
    clientMsgId: fixed[seq % 3]!,
    seq,
    createdAt: new Date().toISOString(),
    system: { type: 'members_added', actorId: owner.id, userIds: ids },
  });
  await page.route(new RegExp(`/api/v1/conversations/${conv}/messages\\?`), async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { items: { seq: number }[] };
    const top = Math.max(...body.items.map((m) => m.seq));
    const ids = ppl.map((p) => p.id).filter((x) => x !== viewer.id); // 4 others
    body.items.push(mk(top + 1, ids.slice(0, 2)) as never);
    body.items.push(mk(top + 2, ids.slice(0, 3)) as never);
    body.items.push(mk(top + 3, [...ids, viewer.id]) as never); // 5 incl. viewer
    body.items.sort((a, b) => b.seq - a.seq);
    await route.fulfill({ response: res, json: body });
  });
  await openThread(page, conv);
  await expect(systemRows(page)).toHaveCount(4, { timeout: 10_000 });
  const lines = await lineTexts(page);
  console.log(`[C-cap en] ${JSON.stringify(lines)}`);
  await shot(page, 'cap-en');
  const [, two, three, five] = lines;
  expect(two).toMatch(new RegExp(`^${owner.name} added \\S+ ${tag} and \\S+ ${tag}$`));
  expect(three).toMatch(new RegExp(`^${owner.name} added \\S+ ${tag}, \\S+ ${tag} and 1 other$`));
  expect(five).toMatch(new RegExp(`^${owner.name} added .+, .+ and 3 others$`));
  for (const l of lines) expect(l).not.toMatch(UUID_RE);

  await switchLocale(page, 'vi');
  await openThread(page, conv);
  await expect(systemRows(page)).toHaveCount(4, { timeout: 10_000 });
  const vi = await lineTexts(page);
  console.log(`[C-cap vi] ${JSON.stringify(vi)}`);
  await shot(page, 'cap-vi');
  expect(vi[1]).toMatch(/ và /);
  expect(vi[3]).toMatch(/ và 3 người khác/);
  expect(vi.join('\n')).not.toMatch(/ added | others| other\b/);
});

/** Both languages, switched in the app; list row of a system-last group; no sender prefix. */
test('C-i18n-list: Vietnamese lines + list row after switching in Profile; actor row has no "You:" prefix', async ({
  browser,
  request,
}) => {
  const id = runId();
  const tag = id.slice(-4);
  const owner = await fresh(request, `Oanh ${tag}`);
  const ann = await fresh(request, `Ánh ${tag}`);
  const bea = await fresh(request, `Bảo ${tag}`);
  await befriend(owner, ann);
  await befriend(owner, bea);
  const conv = await groupByApi(owner, `qa11 vi ${id}`, [ann, bea]);
  await owner.api.del(`/conversations/${conv}/members/${ann.id}`);
  await rename(owner, conv, `qa11 vi2 ${id}`, request);
  await owner.api.post(`/conversations/${conv}/owner`, { userId: bea.id });

  // actor's list row (English): localized sentence with "You", no "You:" prefix
  const po = await pageFor(browser, owner);
  const orow = po
    .getByRole('navigation', { name: 'Conversations' })
    .getByRole('link', { name: new RegExp(`qa11 vi2 ${id}`) });
  await expect(orow).toContainText(/You made .+ the group owner/, { timeout: 20_000 }); // name resolution: see C-list-names
  expect(await orow.innerText()).not.toContain('You:');
  await shot(po, 'list-actor-en');

  await owner.api.del(`/conversations/${conv}/members/${owner.id}`); // leave (after transfer)

  const pb = await pageFor(browser, bea);
  await switchLocale(pb, 'vi');
  await pb.goto('/');
  const row = pb
    .getByRole('navigation')
    .last()
    .getByRole('link', { name: new RegExp(`qa11 vi2 ${id}`) });
  await expect(row).toContainText(`${owner.name} đã rời nhóm`, { timeout: 10_000 });
  expect(await row.innerText()).not.toMatch(new RegExp(`${owner.name}: |Bạn: |You`));
  await shot(pb, 'list-vi');

  await openThread(pb, conv);
  await expect(systemRows(pb)).toHaveCount(5, { timeout: 10_000 });
  await shot(pb, 'lines-vi');
  await expect
    .poll(() => lineTexts(pb), { timeout: 15_000 })
    .toEqual([
      `${owner.name} đã tạo nhóm “qa11 vi ${id}”`,
      `${owner.name} đã mời ${ann.name} ra khỏi nhóm`,
      `${owner.name} đã đổi tên nhóm thành “qa11 vi2 ${id}”`,
      `${owner.name} đã chuyển quyền trưởng nhóm cho bạn`,
      `${owner.name} đã rời nhóm`,
    ]);

  // and back to English, same thread, in-app
  await switchLocale(pb, 'en');
  await openThread(pb, conv);
  await expect(systemRows(pb)).toHaveCount(5, { timeout: 10_000 });
  await expect
    .poll(async () => (await lineTexts(pb))[4], { timeout: 15_000 })
    .toBe(`${owner.name} left the group`);
});

/** FR-2.4 / FR-4.3: removed member loses the group; re-added sees history only from re-join. */
test('C-removed-readd: removed member loses access; re-added member sees only from re-join', async ({
  browser,
  request,
}) => {
  const id = runId();
  const tag = id.slice(-4);
  const owner = await fresh(request, `Ong ${tag}`);
  const ann = await fresh(request, `Anh ${tag}`);
  const bea = await fresh(request, `Ba ${tag}`);
  await befriend(owner, ann);
  await befriend(owner, bea);
  const name = `qa11 rm ${id}`;
  const conv = await groupByApi(owner, name, [ann, bea]);
  await send(owner, conv, `before-remove-${id}`);

  const pa = await pageFor(browser, ann);
  await openThread(pa, conv);
  await expect(pa.getByText(`before-remove-${id}`, { exact: true })).toBeVisible();

  // owner removes Ann from the UI
  const po = await pageFor(browser, owner);
  await po.goto(`/c/${conv}/info`);
  await po.getByRole('button', { name: `Options for ${ann.name}` }).click();
  await po.getByRole('dialog').getByRole('button', { name: 'Remove from group' }).click();
  await po
    .getByRole('dialog')
    .getByRole('button', { name: /Remove from group|Confirm/ })
    .last()
    .click();
  await expect(po.getByRole('heading', { name: /Members · 2/ })).toBeVisible({ timeout: 10_000 });
  await send(owner, conv, `while-removed-${id}`);

  // Ann: list no longer has it; the thread is inaccessible
  await pa.goto('/');
  await expect(
    pa.getByRole('navigation', { name: 'Conversations' }).getByText(name, { exact: true }),
  ).toHaveCount(0, {
    timeout: 10_000,
  });
  await pa.goto(`/c/${conv}`);
  await pa.waitForTimeout(2000);
  await shot(pa, 'removed-deeplink');
  await expect(pa.getByText(`while-removed-${id}`, { exact: true })).toHaveCount(0);
  await expect(pa.getByPlaceholder('Message'), 'no composer for a removed member').toHaveCount(0);
  expect(
    await ann.api.status('post', `/conversations/${conv}/messages`, {
      kind: 'text',
      body: 'x',
      clientMsgId: crypto.randomUUID(),
    }),
  ).toBe(403);

  // re-add Ann (owner UI)
  await po.getByRole('button', { name: 'Add members' }).click();
  await po.getByRole('dialog').getByRole('checkbox', { name: ann.name }).check();
  await po.getByRole('dialog').getByRole('button', { name: 'Add 1 person' }).click();
  await expect(po.getByRole('heading', { name: /Members · 3/ })).toBeVisible({ timeout: 10_000 });
  await send(owner, conv, `after-readd-${id}`);

  await pa.goto('/');
  await expect(
    pa.getByRole('navigation', { name: 'Conversations' }).getByText(name, { exact: true }),
  ).toBeVisible({
    timeout: 10_000,
  });
  const pa2 = await pageFor(browser, ann); // fresh device too: no cache to hide behind
  for (const p of [pa, pa2]) {
    await openThread(p, conv);
    await expect(p.getByText(`after-readd-${id}`, { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(
      p.getByText(`while-removed-${id}`, { exact: true }),
      'message sent while removed',
    ).toHaveCount(0);
    await p.reload();
    await expect(p.getByText(`after-readd-${id}`, { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(p.getByText(`while-removed-${id}`, { exact: true })).toHaveCount(0);
    console.log(
      `[C-readd] lines=${JSON.stringify(await lineTexts(p))} before-remove visible=${await p.getByText(`before-remove-${id}`, { exact: true }).count()}`,
    );
  }
  await expect(
    pa2.getByText(`before-remove-${id}`, { exact: true }),
    'fresh device: pre-rejoin history hidden',
  ).toHaveCount(0);
  expect((await lineTexts(pa2))[0]).toBe(`${owner.name} added you`);
  await shot(pa2, 'readd-fresh');
  await shot(pa, 'readd-same-device');
  // same device that cached the old history: FR-4.3 says only from re-join
  await expect(
    pa.getByText(`before-remove-${id}`, { exact: true }),
    'same device: pre-rejoin history hidden',
  ).toHaveCount(0);
});

/** FR-2.6 avatar line: the change itself via API (upload + PATCH), the line checked in the UI. */
test('C-avatar-line: an avatar change shows "<owner> changed the group photo" to other members', async ({
  browser,
  request,
}) => {
  const id = runId();
  const owner = await fresh(request, `Ova ${id.slice(-4)}`);
  const bea = await fresh(request, `Bee ${id.slice(-4)}`);
  await befriend(owner, bea);
  const conv = await groupByApi(owner, `qa11 av ${id}`, [bea]);
  // 1x1 webp
  const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
  const up = (await owner.api.post(`/conversations/${conv}/avatar/upload-url`, {
    contentType: 'image/webp',
    sizeBytes: webp.length,
  })) as { url: string; fields: Record<string, string>; key: string };
  const multipart: Record<string, string | { name: string; mimeType: string; buffer: Buffer }> = {
    ...up.fields,
  };
  multipart.file = { name: 'a.webp', mimeType: 'image/webp', buffer: webp };
  const r = await request.post(up.url, { multipart });
  test.skip(!r.ok(), `CANNOT TEST LOCALLY: presigned upload to ${up.url} → ${r.status()}`);
  const patch = await request.patch(`/api/v1/conversations/${conv}`, {
    headers: { Authorization: `Bearer ${owner.token}` },
    data: { avatarKey: up.key },
  });
  expect(patch.ok(), await patch.text()).toBeTruthy();
  const pb = await pageFor(browser, bea);
  await openThread(pb, conv);
  await expect(systemRows(pb)).toHaveCount(2, { timeout: 10_000 });
  expect((await lineTexts(pb))[1]).toBe(`${owner.name} changed the group photo`);
  await shot(pb, 'avatar-line');
});

/** List row of a system-last group: the sentence must name the people it is about (never a bare id/placeholder). */
test('C-list-names: list row resolves the object person of removed / owner_transferred / members_added', async ({
  browser,
  request,
}) => {
  const id = runId();
  const tag = id.slice(-4);
  const owner = await fresh(request, `Olin ${tag}`);
  const ann = await fresh(request, `Ari ${tag}`);
  const bea = await fresh(request, `Bix ${tag}`);
  const cy = await fresh(request, `Cyd ${tag}`);
  for (const u of [ann, bea, cy]) await befriend(owner, u);
  const g1 = await groupByApi(owner, `qa11 ln-rm ${id}`, [ann, bea]);
  await owner.api.del(`/conversations/${g1}/members/${ann.id}`);
  const g2 = await groupByApi(owner, `qa11 ln-xfer ${id}`, [bea]);
  await owner.api.post(`/conversations/${g2}/owner`, { userId: bea.id });
  const g3 = await groupByApi(owner, `qa11 ln-add ${id}`, [bea]);
  await owner.api.post(`/conversations/${g3}/members`, { userId: cy.id });

  const pb = await pageFor(browser, bea);
  const rowOf = (n: string) =>
    pb.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: new RegExp(n) });
  await expect(rowOf(`qa11 ln-rm ${id}`)).toContainText(`${owner.name} removed`, { timeout: 10_000 });
  await shot(pb, 'list-names-bea');
  const got = {
    removed: await rowOf(`qa11 ln-rm ${id}`).innerText(),
    transferred: await rowOf(`qa11 ln-xfer ${id}`).innerText(),
    added: await rowOf(`qa11 ln-add ${id}`).innerText(),
  };
  console.log(`[C-list-names] ${JSON.stringify(got)}`);
  // after a reload too (not only a cold first paint)
  await pb.reload();
  await expect(rowOf(`qa11 ln-rm ${id}`)).toContainText(`${owner.name} removed ${ann.name}`, {
    timeout: 10_000,
  });
  await expect(rowOf(`qa11 ln-xfer ${id}`)).toContainText(`${owner.name} made you the group owner`);
  await expect(rowOf(`qa11 ln-add ${id}`)).toContainText(`${owner.name} added ${cy.name}`);
  const po = await pageFor(browser, owner);
  const orow = po
    .getByRole('navigation', { name: 'Conversations' })
    .getByRole('link', { name: new RegExp(`qa11 ln-rm ${id}`) });
  await expect(orow).toContainText(`You removed ${ann.name}`, { timeout: 10_000 });
});
