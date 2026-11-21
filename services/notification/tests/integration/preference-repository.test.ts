import { uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createAccountErasure } from '@notification/adapters/outbound/store/account-erasure.js';
import { createPreferenceRepository } from '@notification/adapters/outbound/store/preference-repository.js';
import { DEFAULT_PUSH_PREFERENCES } from '@notification/domain/push-preferences.js';
import { db, sql } from './support.js';

const preferences = createPreferenceRepository(db);
const NOW = new Date('2026-11-21T10:00:00.000Z');

const must = <T>(result: { ok: true; value: T } | { ok: false }): T => {
  if (!result.ok) throw new Error('repository call failed');
  return result.value;
};

// D-193, FR-8.7
describe('PreferenceRepository over notification.push_preferences', () => {
  it('a person with no row has the defaults, and reading writes nothing', async () => {
    const user = uuidv7();

    expect(must(await preferences.get(user))).toEqual(DEFAULT_PUSH_PREFERENCES);
    expect(await sql`select 1 from notification.push_preferences where user_id = ${user}`).toHaveLength(0);
  });

  it('the first save is the defaults with the patch on top', async () => {
    const user = uuidv7();

    const saved = must(await preferences.update(user, { reaction: true }, NOW));

    expect(saved).toEqual({ ...DEFAULT_PUSH_PREFERENCES, reaction: true });
    expect(must(await preferences.get(user))).toEqual(saved);
  });

  it('a later save changes only the fields it names', async () => {
    const user = uuidv7();
    must(await preferences.update(user, { reaction: true, message: false }, NOW));

    const saved = must(await preferences.update(user, { hideContent: true }, new Date(NOW.getTime() + 1000)));

    expect(saved).toEqual({
      message: false,
      mention: true,
      social: true,
      reaction: true,
      hideContent: true,
    });
    expect(await sql`select 1 from notification.push_preferences where user_id = ${user}`).toHaveLength(1);
  });

  it('two concurrent saves of different switches both stick', async () => {
    const user = uuidv7();

    await Promise.all([
      preferences.update(user, { message: false }, NOW),
      preferences.update(user, { social: false }, NOW),
      preferences.update(user, { hideContent: true }, NOW),
    ]);

    expect(must(await preferences.get(user))).toEqual({
      message: false,
      mention: true,
      social: false,
      reaction: false,
      hideContent: true,
    });
  });

  it('forUsers answers every id asked for: the stored values, or the defaults', async () => {
    const [chose, never] = [uuidv7(), uuidv7()];
    must(await preferences.update(chose, { mention: false }, NOW));

    const map = must(await preferences.forUsers([chose, never]));

    expect(map.get(chose)).toEqual({ ...DEFAULT_PUSH_PREFERENCES, mention: false });
    expect(map.get(never)).toEqual(DEFAULT_PUSH_PREFERENCES);
    expect(must(await preferences.forUsers([])).size).toBe(0);
  });

  it('one person’s settings never reach another’s', async () => {
    const [a, b] = [uuidv7(), uuidv7()];
    must(await preferences.update(a, { message: false }, NOW));

    expect(must(await preferences.get(b)).message).toBe(true);
  });

  it('account erasure retires the row, reads fall back to the defaults, and saving again starts from them', async () => {
    const user = uuidv7();
    must(await preferences.update(user, { message: false, reaction: true }, NOW));

    must(await createAccountErasure(db).eraseFor(user, NOW));

    const [row] = await sql<{ deleted_at: Date | null }[]>`
      select deleted_at from notification.push_preferences where user_id = ${user}`;
    expect(row?.deleted_at).not.toBeNull();
    expect(must(await preferences.get(user))).toEqual(DEFAULT_PUSH_PREFERENCES);
    expect(must(await preferences.forUsers([user])).get(user)).toEqual(DEFAULT_PUSH_PREFERENCES);

    // Revived by a save: the stale `message: false` / `reaction: true` do not come back.
    const saved = must(await preferences.update(user, { hideContent: true }, NOW));
    expect(saved).toEqual({ ...DEFAULT_PUSH_PREFERENCES, hideContent: true });
  });
});
