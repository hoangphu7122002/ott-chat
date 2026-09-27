import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createUserDirectory } from '@chat/adapters/outbound/store/user-directory.js';
import { db, sql } from './support.js';

const directory = createUserDirectory(db);

/** A real profile row, made the way signup makes it — through the `auth.users` trigger. */
const createProfile = async (displayName: string): Promise<string> => {
  const id = uuidv7();
  await sql`insert into auth.users (id, email, raw_user_meta_data)
            values (${id}, ${`test-${id}@example.test`}, ${JSON.stringify({ display_name: displayName })})`;
  return id;
};

describe('the user directory: displayNames', () => {
  it('names every live profile among the ids, in one read, and skips unknown or soft-deleted ones', async () => {
    const alice = await createProfile('Alice');
    const gone = await createProfile('Gone');
    await sql`update identity.profiles set deleted_at = now() where id = ${gone}`;

    const result = await directory.displayNames([alice, gone, uuidv7()]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.value.entries()]).toEqual([[alice, 'Alice']]);
  });

  it('reads the current name — a rename shows at once (FR-1.3)', async () => {
    const bob = await createProfile('Bob');
    await sql`update identity.profiles set display_name = 'Robert' where id = ${bob}`;

    const result = await directory.displayNames([bob]);

    expect(result.ok && result.value.get(bob)).toBe('Robert');
  });

  it('answers an empty map for no ids', async () => {
    const result = await directory.displayNames([]);
    expect(result.ok && result.value.size).toBe(0);
  });
});
