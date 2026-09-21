import { uuidv7 } from '@ott/kernel';
import { pool } from '../../internal/adapters/outbound/postgres/pool.js';

export { pool };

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
  const rawUserMetaData = overrides.displayName === undefined ? {} : { display_name: overrides.displayName };

  await pool.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
    id,
    email,
    rawUserMetaData,
  ]);

  const result = await pool.query<{ display_name: string }>(
    `select display_name from identity.profiles where id = $1`,
    [id],
  );
  const displayName = result.rows[0]?.display_name;
  if (displayName === undefined) throw new Error(`profile for ${id} was not created by the trigger`);

  return { id, email, displayName };
};

/** Soft-deletes the profile created by `createTestProfile`, filtered by its own id (D-90). */
export const softDeleteProfile = async (id: string): Promise<void> => {
  await pool.query(`update identity.profiles set deleted_at = now() where id = $1`, [id]);
};
