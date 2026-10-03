import { test, expect } from '@playwright/test';
import { runId } from '@e2e/support/fixtures';
import { sql } from '@e2e/qa/groups-support';
import { ADMIN_ROUTES, freshAccount, getStatus } from '@e2e/qa/r13-admin-support';

/**
 * Plan §2 item 4 — "Someone in `bbl_admin.admins` only is not an ott admin."
 * D-125: `bbl_admin.admins` is banhloc-be-anh's list on the shared Supabase;
 * being in it grants nothing here.
 *
 * The schema belongs to the sibling repo and may not exist in this local DB
 * (or may have columns this spec cannot fill). Both are reported as a skip
 * with the reason, not a pass.
 */
test('D-125: a user only in bbl_admin.admins gets 403 on every admin route', async ({ request }) => {
  const exists = sql(`select coalesce(to_regclass('bbl_admin.admins')::text, '')`);
  test.skip(exists === '', 'bbl_admin.admins does not exist in this local database; item 4 not exercised');

  const cols = sql(
    `select string_agg(column_name || ':' || is_nullable || ':' || coalesce(column_default is not null, false)::text, ',')
     from information_schema.columns where table_schema='bbl_admin' and table_name='admins'`,
  );
  console.log('bbl_admin.admins columns:', cols);

  const u = await freshAccount(request, `bbl${runId()}`);
  let inserted = false;
  try {
    try {
      sql(`insert into bbl_admin.admins (user_id, email) values ('${u.id}', '${u.email}')`);
      inserted = true;
    } catch {
      sql(`insert into bbl_admin.admins (user_id) values ('${u.id}')`);
      inserted = true;
    }
  } catch (e) {
    test.skip(true, `could not insert into bbl_admin.admins (${cols}): ${String(e).slice(0, 120)}`);
  }
  try {
    expect(inserted).toBe(true);
    const bad: string[] = [];
    for (const path of ADMIN_ROUTES) {
      const s = await getStatus(request, path, u.token);
      if (s !== 403) bad.push(`${path} -> ${s}`);
    }
    expect(bad, 'bbl_admin membership must grant nothing in ott-chat').toEqual([]);
  } finally {
    sql(`delete from bbl_admin.admins where user_id = '${u.id}'`);
  }
});
