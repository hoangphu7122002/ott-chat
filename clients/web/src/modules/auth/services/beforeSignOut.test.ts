// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/auth/services/beforeSignOut.test.ts
import { describe, expect, it, vi } from 'vitest';
import { registerBeforeSignOut, runBeforeSignOut } from '@web/modules/auth/services/beforeSignOut';

describe('beforeSignOut (D-189)', () => {
  it('runs every registered handler, and stops running one that unregistered', async () => {
    const a = vi.fn(async () => {});
    const b = vi.fn(async () => {});
    const offA = registerBeforeSignOut(a);
    const offB = registerBeforeSignOut(b);

    await runBeforeSignOut();
    offA();
    await runBeforeSignOut();
    offB();

    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });

  it('a handler that rejects does not stop sign-out', async () => {
    const off = registerBeforeSignOut(async () => {
      throw new Error('server down');
    });

    await expect(runBeforeSignOut()).resolves.toBeUndefined();
    off();
  });

  it('gives up waiting after the deadline: a slow server never keeps a person signed in', async () => {
    const off = registerBeforeSignOut(() => new Promise<void>(() => {}));
    const started = Date.now();

    await runBeforeSignOut(20);

    expect(Date.now() - started).toBeLessThan(1000);
    off();
  });

  it('with nothing registered it returns at once', async () => {
    await expect(runBeforeSignOut()).resolves.toBeUndefined();
  });
});
