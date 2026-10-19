// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/auth/services/signOut.test.ts
import { describe, expect, it, vi } from 'vitest';
import type { AuthError } from '@supabase/supabase-js';
import { signOutThisDevice } from '@web/modules/auth/services/signOut';
import type { SignOutDeps } from '@web/modules/auth/services/signOut';

/** A minimal stand-in: `_signOut`'s callers only ever branch on its presence. */
function authError(message: string): AuthError {
  return { message, status: 0, name: 'AuthApiError', code: undefined } as unknown as AuthError;
}

type FakeAuth = SignOutDeps['auth'];

function harness(auth: FakeAuth) {
  const endLocalSession = vi.fn(async () => {});
  const clearAuthStorage = vi.fn();
  return { auth, endLocalSession, clearAuthStorage };
}

describe('signOutThisDevice (FR-1.2, FR-9.1, Q-3)', () => {
  it("ends only this device's session, never every device's (Supabase's default 'global')", async () => {
    const signOut = vi.fn<FakeAuth['signOut']>(async () => ({ error: null }));
    const deps = harness({ signOut });

    await signOutThisDevice(deps);

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('on success, never forces the local session (onAuthStateChange already does it)', async () => {
    const deps = harness({ signOut: async () => ({ error: null }) });

    await signOutThisDevice(deps);

    expect(deps.endLocalSession).not.toHaveBeenCalled();
    expect(deps.clearAuthStorage).not.toHaveBeenCalled();
  });

  it('K2: waits for an asynchronous (native) clearAuthStorage before ending the local session', async () => {
    const order: string[] = [];
    const deps = {
      auth: { signOut: async () => ({ error: authError('network down') }) },
      clearAuthStorage: async () => {
        await Promise.resolve();
        order.push('cleared');
      },
      endLocalSession: async () => {
        order.push('ended');
      },
    };

    await signOutThisDevice(deps);

    expect(order).toEqual(['cleared', 'ended']);
  });

  describe('QA-6, D-119 §19: the local session ends even when Supabase cannot confirm it did', () => {
    it('signOut() returns an error — GoTrueClient._signOut can return one without ever removing its own session', async () => {
      const cause = authError('network error');
      const deps = harness({ signOut: async () => ({ error: cause }) });

      await signOutThisDevice(deps);

      expect(deps.clearAuthStorage).toHaveBeenCalledTimes(1);
      expect(deps.endLocalSession).toHaveBeenCalledTimes(1);
    });

    it('signOut() rejects outright', async () => {
      const cause = new Error('fetch failed');
      const deps = harness({
        signOut: async () => {
          throw cause;
        },
      });

      await signOutThisDevice(deps);

      expect(deps.clearAuthStorage).toHaveBeenCalledTimes(1);
      expect(deps.endLocalSession).toHaveBeenCalledTimes(1);
    });

    it('clears Supabase’s own storage before ending the local session, not after', async () => {
      const order: string[] = [];
      const deps = harness({ signOut: async () => ({ error: authError('down') }) });
      deps.clearAuthStorage.mockImplementation(() => order.push('clearAuthStorage'));
      deps.endLocalSession.mockImplementation(async () => {
        order.push('endLocalSession');
      });

      await signOutThisDevice(deps);

      expect(order).toEqual(['clearAuthStorage', 'endLocalSession']);
    });
  });
});
