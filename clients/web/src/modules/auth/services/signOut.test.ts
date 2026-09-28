// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/auth/services/signOut.test.ts
import { describe, expect, it, vi } from 'vitest';
import { signOutThisDevice } from '@web/modules/auth/services/signOut';

describe('signOutThisDevice (FR-1.2, FR-9.1, Q-3)', () => {
  it("ends only this device's session, never every device's (Supabase's default 'global')", async () => {
    const signOut = vi.fn<(options?: { scope?: 'global' | 'local' | 'others' }) => Promise<{ error: null }>>(
      async () => ({ error: null }),
    );

    await signOutThisDevice({ signOut });

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});
