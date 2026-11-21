// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/shared/platform/pushPlugin.test.ts
import { describe, expect, it, vi } from 'vitest';
import { onPushTap, parsePushTapPath } from '@web/shared/platform';
import type { PushPluginLike } from '@web/shared/platform';

describe('parsePushTapPath (D-189)', () => {
  it('turns a message notification into the conversation path', () => {
    expect(parsePushTapPath({ type: 'message', conversationId: 'c-1', messageId: 'm-1' })).toBe('/c/c-1');
  });

  it.each([
    ['a call ring (phase C)', { type: 'call', conversationId: 'c-1' }],
    ['no type', { conversationId: 'c-1' }],
    ['no conversation', { type: 'message' }],
    ['a conversation id that is not a string', { type: 'message', conversationId: 7 }],
    ['an id that is a path', { type: 'message', conversationId: '../profile' }],
    ['an id with a slash', { type: 'message', conversationId: 'a/b' }],
    ['an id that is empty', { type: 'message', conversationId: '' }],
    ['null', null],
    ['a string', 'c-1'],
  ])('refuses %s', (_name, data) => {
    expect(parsePushTapPath(data)).toBeNull();
  });
});

function fakePush() {
  let tap: ((data: Record<string, unknown>) => void) | undefined;
  const remove = vi.fn(async () => {});
  const push = {
    addTapListener: vi.fn(async (handler: (data: Record<string, unknown>) => void) => {
      tap = handler;
      return { remove };
    }),
  } as unknown as PushPluginLike;
  return { push, remove, fire: (data: Record<string, unknown>) => tap?.(data) };
}

describe('onPushTap (D-189)', () => {
  it('hands the handler the path of a tapped message and ignores anything else', async () => {
    const { push, fire } = fakePush();
    const handler = vi.fn();
    onPushTap(handler, { isNative: () => true, loadPush: async () => push });
    await vi.waitFor(() => expect(push.addTapListener).toHaveBeenCalled());

    fire({ type: 'message', conversationId: 'c-9' });
    fire({ type: 'call', conversationId: 'c-9' });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith('/c/c-9');
  });

  it('unsubscribes once the listener exists', async () => {
    const { push, remove } = fakePush();
    const stop = onPushTap(() => {}, { isNative: () => true, loadPush: async () => push });
    await vi.waitFor(() => expect(push.addTapListener).toHaveBeenCalled());

    stop();

    await vi.waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
  });

  it('on the web registers nothing and never loads the plugin', () => {
    const loadPush = vi.fn();
    onPushTap(() => {}, { isNative: () => false, loadPush })();
    expect(loadPush).not.toHaveBeenCalled();
  });
});
