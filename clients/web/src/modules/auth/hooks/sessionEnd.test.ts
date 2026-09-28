// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/auth/hooks/sessionEnd.test.ts
import { describe, expect, it, vi } from 'vitest';
import { createAuthTransitions, createSessionEnd, endsSession } from '@web/modules/auth/hooks/sessionEnd';

describe('endsSession (D-119, release #10 T5)', () => {
  it('ends on sign-out and on a different user signing in, not on a refresh or the first read', () => {
    expect(endsSession('u1', null)).toBe(true);
    expect(endsSession('u1', 'u2')).toBe(true);
    expect(endsSession('u1', 'u1')).toBe(false);
    expect(endsSession(null, 'u1')).toBe(false);
    expect(endsSession(null, null)).toBe(false);
  });
});

describe('createSessionEnd', () => {
  it('runs every registered handler, and not one that unregistered', async () => {
    const sessionEnd = createSessionEnd();
    const kept = vi.fn<(previousUserId: string) => Promise<void>>(async () => {});
    const dropped = vi.fn(async () => {});
    sessionEnd.register(kept);
    sessionEnd.register(dropped)();

    await sessionEnd.run('u1');

    expect(kept).toHaveBeenCalledWith('u1');
    expect(dropped).not.toHaveBeenCalled();
  });

  it('a failing handler does not stop sign-out', async () => {
    const sessionEnd = createSessionEnd();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    sessionEnd.register(() => Promise.reject(new Error('blocked')));

    await expect(sessionEnd.run('u1')).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

type State = { userId: string | null };

function harness() {
  const sessionEnd = createSessionEnd();
  const log: string[] = [];
  let finishWipe = () => {};
  sessionEnd.register((previousUserId) => {
    log.push(`wipe ${previousUserId} started`);
    return new Promise<void>((resolve) => {
      finishWipe = () => {
        log.push(`wipe ${previousUserId} finished`);
        resolve();
      };
    });
  });
  const transition = createAuthTransitions<State>({
    sessionEnd,
    userIdOf: (state) => state.userId,
    onEnding: () => log.push('loading'),
    apply: (state) => log.push(`apply ${state.userId ?? 'signed out'}`),
  });
  return { transition, log, finishWipe: () => finishWipe() };
}

describe('createAuthTransitions', () => {
  it('the first session and a refresh for the same user reset nothing', async () => {
    const { transition, log } = harness();
    await transition({ userId: 'u1' });
    await transition({ userId: 'u1' });
    expect(log).toEqual(['apply u1', 'apply u1']);
  });

  it('sign-out: the signed-out state is applied only after the wipe has finished', async () => {
    const { transition, log, finishWipe } = harness();
    await transition({ userId: 'u1' });

    const signedOut = transition({ userId: null });
    await vi.waitFor(() => expect(log).toContain('wipe u1 started'));
    expect(log).not.toContain('apply signed out');

    finishWipe();
    await signedOut;
    expect(log).toEqual(['apply u1', 'loading', 'wipe u1 started', 'wipe u1 finished', 'apply signed out']);
  });

  it("another user signing in in the same tab never renders before the previous user's data is gone", async () => {
    const { transition, log, finishWipe } = harness();
    await transition({ userId: 'u1' });

    const second = transition({ userId: 'u2' });
    // A further event while the wipe runs queues behind it.
    const refresh = transition({ userId: 'u2' });
    await vi.waitFor(() => expect(log).toContain('wipe u1 started'));
    expect(log.filter((line) => line.startsWith('apply u2'))).toEqual([]);

    finishWipe();
    await Promise.all([second, refresh]);
    expect(log).toEqual([
      'apply u1',
      'loading',
      'wipe u1 started',
      'wipe u1 finished',
      'apply u2',
      'apply u2',
    ]);
  });
});
