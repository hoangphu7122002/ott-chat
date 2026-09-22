import { uuidv7 } from '@ott/kernel';
import { db, sql } from '@ott/platform/postgres';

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
