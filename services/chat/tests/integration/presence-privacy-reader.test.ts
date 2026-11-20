import { describe, expect, it } from 'vitest';
import { createPresencePrivacyReader } from '@chat/adapters/outbound/store/presence-privacy-reader.js';
import { createTestProfile, db, setTestPrivacy, testUserId } from './support.js';

const reader = createPresencePrivacyReader(db);

// FR-3.9, D-173 — over chat.users, the copy ProfileChanged feeds.
describe('the presence privacy reader', () => {
  it('names only the people who turned last seen / online off', async () => {
    const [hides, shares, readsOnlyOff] = [
      await createTestProfile(),
      await createTestProfile(),
      await createTestProfile(),
    ];
    await setTestPrivacy(hides.id, { showLastSeen: false });
    await setTestPrivacy(readsOnlyOff.id, { showReadReceipts: false }); // a different toggle

    const result = await reader.hidingPresence([hides.id, shares.id, readsOnlyOff.id]);

    expect(result.ok && [...result.value]).toEqual([hides.id]);
  });

  it('treats a person chat has no row for as sharing', async () => {
    const result = await reader.hidingPresence([testUserId()]);
    expect(result.ok && result.value.size).toBe(0);
  });

  it('answers an empty ask without a query', async () => {
    const result = await reader.hidingPresence([]);
    expect(result.ok && result.value.size).toBe(0);
  });
});
