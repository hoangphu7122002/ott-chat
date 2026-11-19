import { uuidv7 } from '@ott/kernel';
import { db, sql, type Sql } from '@ott/platform/postgres';

export { db, sql };

/**
 * A profile is created by a trigger on `auth.users` (see the profiles
 * migration) — there is no way to insert one directly, and that is by
 * design: an account can never exist without a profile. Test setup goes
 * through the same door as the real signup path.
 *
 * Each call uses a random id and a random email (D-90): every assertion in a
 * test filters by the id this returns, so tests run safely in parallel and
 * never depend on what other tests left behind.
 */
export const createTestProfile = async (
  overrides: { readonly displayName?: string } = {},
): Promise<{ readonly id: string; readonly email: string; readonly displayName: string }> => {
  const id = uuidv7();
  const email = `test-${id}@example.test`;
  // postgres.js will not encode a bare object into jsonb — it has to be a string
  // (`sql.json()` does not help here either). Serialising explicitly is the fix.
  const rawUserMetaData = overrides.displayName === undefined ? {} : { display_name: overrides.displayName };

  await sql`insert into auth.users (id, email, raw_user_meta_data)
            values (${id}, ${email}, ${JSON.stringify(rawUserMetaData)})`;

  const rows = await sql<{ display_name: string }[]>`
    select display_name from identity.profiles where id = ${id}`;
  const displayName = rows[0]?.display_name;
  if (displayName === undefined) throw new Error(`profile for ${id} was not created by the trigger`);

  return { id, email, displayName };
};

/** Soft-deletes the profile created by `createTestProfile`, filtered by its own id (D-90). */
export const softDeleteProfile = async (id: string): Promise<void> => {
  await sql`update identity.profiles set deleted_at = now() where id = ${id}`;
};

/** A postgres.js connection or transaction (`sql.begin` hands a subtype of `Sql`). */
export type Tx = Parameters<Parameters<Sql['begin']>[1]>[0];

/** D-161. Marks this transaction as an operator's: the superadmin guard then lets it act. */
export const asOperator = async (tx: Tx | Sql): Promise<void> => {
  await tx`select set_config('ott.superadmin_override', 'on', true)`;
};

/**
 * D-161. A live role row written the way an operator would (SQL, no audit, no
 * `granted_by`). `superadmin` needs the operator override, so it is written in
 * a transaction of its own — or in `tx`, to stay inside one the test rolls back.
 */
export const grantRoleRow = async (userId: string, role: string, tx?: Tx): Promise<void> => {
  const write = async (t: Tx) => {
    if (role === 'superadmin') await asOperator(t);
    await t`insert into identity.account_roles (user_id, role) values (${userId}, ${role})`;
    if (role === 'superadmin') await t`select set_config('ott.superadmin_override', '', true)`;
  };
  if (tx !== undefined) await write(tx);
  else await sql.begin(write);
};
