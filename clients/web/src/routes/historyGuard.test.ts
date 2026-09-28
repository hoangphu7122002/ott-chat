// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/routes/historyGuard.test.ts
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryHistory } from '@tanstack/react-router';
import { HISTORY_OWNERS_KEY, startHistoryGuard } from '@web/routes/historyGuard';
import { MAX_HISTORY_OWNERS, ownerTag, pathKey, recordOwner, shouldLeave } from '@web/routes/historyOwners';

const A = ownerTag('user-a-0001');
const B = ownerTag('user-b-0002');

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
    removeItem: (key) => {
      raw.delete(key);
    },
  };
}

describe('historyOwners (Q-12)', () => {
  it('guards conversation paths only', () => {
    expect(pathKey('/c/abc')).not.toBeNull();
    expect(pathKey('/c/abc')).toBe(pathKey('/c/abc/'));
    // C1: the info drawer is the same conversation, so it is guarded under the same key.
    expect(pathKey('/c/abc/info')).toBe(pathKey('/c/abc'));
    expect(pathKey('/')).toBeNull();
    expect(pathKey('/profile')).toBeNull();
  });

  it("leaves someone else's conversation, and a signed-out user leaves any owned one", () => {
    const owners = recordOwner({}, '/c/x', A);

    expect(shouldLeave(owners, '/c/x', B)).toBe(true);
    expect(shouldLeave(owners, '/c/x', null)).toBe(true);
    expect(shouldLeave(owners, '/c/x', A)).toBe(false);
  });

  it('an untagged conversation (its session ended, or nobody here opened it) is left on traversal', () => {
    expect(shouldLeave({}, '/c/x', null)).toBe(true);
    expect(shouldLeave({}, '/c/x', B)).toBe(true);
    expect(shouldLeave({}, '/profile', B)).toBe(false);
  });

  it('stores neither the user id nor the conversation id as written', () => {
    const stored = JSON.stringify(recordOwner({}, '/c/conversation-of-a', ownerTag('user-a-0001')));

    expect(stored).not.toContain('user-a-0001');
    expect(stored).not.toContain('conversation-of-a');
  });

  it('keeps at most MAX_HISTORY_OWNERS, dropping the oldest', () => {
    let owners = {};
    for (let index = 0; index <= MAX_HISTORY_OWNERS; index += 1)
      owners = recordOwner(owners, `/c/${index}`, A);

    expect(Object.keys(owners)).toHaveLength(MAX_HISTORY_OWNERS);
    expect(shouldLeave(owners, '/c/0', A)).toBe(true);
    expect(shouldLeave(owners, `/c/${MAX_HISTORY_OWNERS}`, A)).toBe(false);
  });
});

describe('startHistoryGuard (Q-12)', () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => {
    storage = memoryStorage();
  });

  it('P13c: sign-out on /profile, then Back, does not return to the conversation', () => {
    const history = createMemoryHistory({ initialEntries: ['/'] });
    const guard = startHistoryGuard(history, storage, false);
    guard.setCurrent(A);
    history.push('/c/a-conversation');
    history.push('/profile');

    guard.clear(); // session end
    guard.setCurrent(null);
    history.replace('/'); // Q-8's leaveEndedSessionLocation
    history.back();

    expect(history.location.pathname).toBe('/');
  });

  it('a session end leaves nothing of it in storage (privacy-01)', () => {
    const history = createMemoryHistory({ initialEntries: ['/'] });
    const guard = startHistoryGuard(history, storage, false);
    guard.setCurrent(A);
    history.push('/c/a-conversation');
    expect(storage.raw.size).toBe(1);

    guard.clear();

    expect(storage.raw.size).toBe(0);
  });

  it('the same user signing back in cannot Back onto the ended session either', () => {
    const history = createMemoryHistory({ initialEntries: ['/'] });
    const guard = startHistoryGuard(history, storage, false);
    guard.setCurrent(A);
    history.push('/c/a-conversation');
    history.push('/profile');
    guard.clear();
    history.replace('/');

    guard.setCurrent(A);
    history.back();

    expect(history.location.pathname).toBe('/');
  });

  it('the next user, signed in, cannot Back onto it either', () => {
    const history = createMemoryHistory({ initialEntries: ['/'] });
    const guard = startHistoryGuard(history, storage, false);
    guard.setCurrent(A);
    history.push('/c/a-conversation');
    history.push('/profile');
    guard.clear();
    guard.setCurrent(null);
    history.replace('/');

    guard.setCurrent(B);
    history.back();

    expect(history.location.pathname).toBe('/');
  });

  it('a document reached by Back is checked once the user is known (sign-out was a full load)', () => {
    const first = createMemoryHistory({ initialEntries: ['/'] });
    const guardA = startHistoryGuard(first, storage, false);
    guardA.setCurrent(A);
    first.push('/c/a-conversation');
    first.push('/profile');
    guardA.clear();
    guardA.stop();

    const second = createMemoryHistory({ initialEntries: ['/c/a-conversation'] });
    const guard = startHistoryGuard(second, storage, true);
    expect(second.location.pathname).toBe('/c/a-conversation');
    guard.setCurrent(undefined);
    guard.setCurrent(null);

    expect(second.location.pathname).toBe('/');
  });

  it('W-11: a signed-out user following a link keeps it, and it becomes theirs on sign-in', () => {
    const history = createMemoryHistory({ initialEntries: ['/c/linked'] });
    const guard = startHistoryGuard(history, storage, false);
    guard.setCurrent(null);
    guard.setCurrent(B);
    history.push('/');
    history.back();

    expect(history.location.pathname).toBe('/c/linked');
  });

  it("the current user's own Back is untouched, including a conversation someone else opened earlier", () => {
    const history = createMemoryHistory({ initialEntries: ['/'] });
    const guard = startHistoryGuard(history, storage, false);
    guard.setCurrent(A);
    history.push('/c/shared');
    guard.setCurrent(B);
    history.push('/c/shared'); // B opens it too
    history.push('/profile');
    history.back();

    expect(history.location.pathname).toBe('/c/shared');
  });

  it('writes only hashed values under its key', () => {
    const history = createMemoryHistory({ initialEntries: ['/'] });
    const guard = startHistoryGuard(history, storage, false);
    guard.setCurrent(ownerTag('user-a-0001'));
    history.push('/c/conversation-of-a');

    const raw = storage.raw.get(HISTORY_OWNERS_KEY) ?? '';
    expect(raw).not.toBe('');
    expect(raw).not.toContain('user-a-0001');
    expect(raw).not.toContain('conversation-of-a');
  });
});
