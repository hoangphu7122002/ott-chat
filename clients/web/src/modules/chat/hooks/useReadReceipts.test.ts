// @vitest-environment happy-dom
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberDto, MemberPageDto } from '@chat/contract/api/member';
import type { ApiResult } from '@web/api';
import type { ChatMessage } from '@web/modules/chat/model/types';
import type { ChatService } from '@web/modules/chat/services/chatService';
import { useReadStateStore } from '@web/stores/readStateStore';
import { useReadReceipts, type UseReadReceipts } from './useReadReceipts';

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const listMembersMock = vi.fn<(conversationId: string) => Promise<ApiResult<MemberPageDto>>>();
const markReadMock = vi.fn<(conversationId: string, seq: number) => Promise<ApiResult<void>>>();

const chatServiceStub = new Proxy({} as ChatService, {
  get: (_target, prop) => {
    if (prop === 'listMembers') return listMembersMock;
    if (prop === 'markRead') return markReadMock;
    throw new Error(`unexpected ChatService call: ${String(prop)}`);
  },
});

vi.mock('@web/modules/chat/hooks/useChatService', () => ({
  useChatService: () => chatServiceStub,
}));

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function member(userId: string, lastReadSeq: number): MemberDto {
  return {
    userId,
    role: 'member',
    joinedAtSeq: 1,
    lastReadSeq,
    lastDeliveredSeq: lastReadSeq,
    displayName: userId,
  };
}

function sentMsg(seq: number, conversationId = 'conv-1'): ChatMessage {
  return {
    status: 'sent',
    id: `m-${conversationId}-${seq}`,
    conversationId,
    senderId: 'u2',
    senderDisplayName: 'User 2',
    kind: 'text',
    body: `message ${seq}`,
    clientMsgId: `cm-${conversationId}-${seq}`,
    seq,
    createdAt: '2026-11-12T00:00:00.000Z',
  };
}

let container: HTMLElement;
let root: Root;
let latestHook: UseReadReceipts | null = null;

function HookHarness({
  conversationId,
  callerId,
  enabled,
}: {
  conversationId: string | null;
  callerId: string;
  enabled: boolean;
}) {
  latestHook = useReadReceipts(conversationId, callerId, enabled);
  return null;
}

async function renderHook(
  conversationId: string | null,
  callerId = 'u1',
  enabled = true,
): Promise<UseReadReceipts> {
  await act(async () => {
    root.render(createElement(HookHarness, { conversationId, callerId, enabled }));
  });
  if (latestHook === null) throw new Error('HookHarness did not render');
  return latestHook;
}

describe('useReadReceipts membersReady gating', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    latestHook = null;
    listMembersMock.mockReset();
    markReadMock.mockReset();
    markReadMock.mockResolvedValue({ ok: true, value: undefined });
    useReadStateStore.getState().reset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  it('keeps membersReady false and blocks reportVisible while stale store members await fresh listMembers', async () => {
    useReadStateStore.getState().setMembers('conv-1', [member('u1', 5), member('u2', 5)]);
    const pendingList = deferred<ApiResult<MemberPageDto>>();
    listMembersMock.mockReturnValue(pendingList.promise);

    const beforeReady = await renderHook('conv-1', 'u1');

    expect(beforeReady.membersReady).toBe(false);
    // Stale cached members are still readable for UI lookup, but must not be marked ready.
    expect(beforeReady.members.find((m) => m.userId === 'u1')?.lastReadSeq).toBe(5);

    // Calling reportVisible before membersReady must not schedule markRead.
    await act(async () => {
      beforeReady.reportVisible([sentMsg(12, 'conv-1')]);
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(markReadMock).not.toHaveBeenCalled();

    // Now fresh server members arrive with lastReadSeq: 10.
    await act(async () => {
      pendingList.resolve({
        ok: true,
        value: { items: [member('u1', 10), member('u2', 10)], formerMembers: [] },
      });
      await pendingList.promise;
    });

    expect(latestHook?.membersReady).toBe(true);
    expect(latestHook?.members.find((m) => m.userId === 'u1')?.lastReadSeq).toBe(10);

    // Messages <= 10 do not trigger markRead (sentUpTo seeded from fresh server lastReadSeq=10).
    await act(async () => {
      latestHook?.reportVisible([sentMsg(9, 'conv-1')]);
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(markReadMock).not.toHaveBeenCalled();

    // Messages > 10 now schedule markRead normally.
    await act(async () => {
      latestHook?.reportVisible([sentMsg(12, 'conv-1')]);
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(markReadMock).toHaveBeenCalledTimes(1);
    expect(markReadMock).toHaveBeenCalledWith('conv-1', 12);
  });

  it('resets membersReady on conversationId switch and discards stale out-of-order listMembers responses', async () => {
    useReadStateStore.getState().setMembers('conv-1', [member('u1', 2)]);
    useReadStateStore.getState().setMembers('conv-2', [member('u1', 3)]);

    const d1First = deferred<ApiResult<MemberPageDto>>();
    const d2 = deferred<ApiResult<MemberPageDto>>();
    const d1Second = deferred<ApiResult<MemberPageDto>>();
    let conv1Calls = 0;

    listMembersMock.mockImplementation((conversationId) => {
      if (conversationId === 'conv-1') {
        conv1Calls += 1;
        return conv1Calls === 1 ? d1First.promise : d1Second.promise;
      }
      return d2.promise;
    });

    await renderHook('conv-1', 'u1');
    expect(latestHook?.membersReady).toBe(false);

    // Switch conv-1 -> conv-2 before d1First resolves.
    await renderHook('conv-2', 'u1');
    expect(latestHook?.membersReady).toBe(false);

    // Late d1First arrives after switching to conv-2: must be discarded.
    await act(async () => {
      d1First.resolve({
        ok: true,
        value: { items: [member('u1', 99)], formerMembers: [] },
      });
      await d1First.promise;
    });
    expect(latestHook?.membersReady).toBe(false);
    // Stale conv-1 response did not overwrite store either.
    expect(useReadStateStore.getState().membersByConversation['conv-1']?.[0]?.lastReadSeq).toBe(2);

    // Resolve conv-2.
    await act(async () => {
      d2.resolve({
        ok: true,
        value: { items: [member('u1', 7)], formerMembers: [] },
      });
      await d2.promise;
    });
    expect(latestHook?.membersReady).toBe(true);
    expect(latestHook?.members[0]?.lastReadSeq).toBe(7);

    // Switch conv-2 -> conv-1 again; membersReady must reset to false while d1Second is pending.
    await renderHook('conv-1', 'u1');
    expect(latestHook?.membersReady).toBe(false);

    await act(async () => {
      latestHook?.reportVisible([sentMsg(15, 'conv-1')]);
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(markReadMock).not.toHaveBeenCalled();

    await act(async () => {
      d1Second.resolve({
        ok: true,
        value: { items: [member('u1', 11)], formerMembers: [] },
      });
      await d1Second.promise;
    });
    expect(latestHook?.membersReady).toBe(true);
    expect(latestHook?.members[0]?.lastReadSeq).toBe(11);
  });

  it('keeps membersReady false when listMembers fails so stale cached members are never marked ready', async () => {
    useReadStateStore.getState().setMembers('conv-1', [member('u1', 5)]);
    listMembersMock.mockResolvedValue({
      ok: false,
      error: { code: 'UNAVAILABLE', message: 'members unavailable', status: 503 },
    });

    await renderHook('conv-1', 'u1');

    expect(latestHook?.membersReady).toBe(false);

    await act(async () => {
      latestHook?.reportVisible([sentMsg(12, 'conv-1')]);
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(markReadMock).not.toHaveBeenCalled();
  });

  it('keeps membersReady false when conversationId is null and cancels pending markRead on switch', async () => {
    const nullHook = await renderHook(null, 'u1');
    expect(nullHook.membersReady).toBe(false);

    listMembersMock.mockImplementation(async (conversationId) => ({
      ok: true,
      value: { items: [member('u1', conversationId === 'conv-1' ? 1 : 10)], formerMembers: [] },
    }));

    await renderHook('conv-1', 'u1');
    expect(latestHook?.membersReady).toBe(true);

    // Schedule debounced markRead on conv-1, then switch before 800ms elapses.
    await act(async () => {
      latestHook?.reportVisible([sentMsg(9, 'conv-1')]);
      await vi.advanceTimersByTimeAsync(400);
    });
    await renderHook('conv-2', 'u1');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(markReadMock).not.toHaveBeenCalled();
  });

  it('automatically triggers effect-driven reportVisible once membersReady flips true on pre-loaded messages', async () => {
    const pendingList = deferred<ApiResult<MemberPageDto>>();
    listMembersMock.mockReturnValue(pendingList.promise);
    const messages = [sentMsg(14, 'conv-1')];

    function PageEffectHarness() {
      const hook = useReadReceipts('conv-1', 'u1');
      latestHook = hook;
      useEffect(() => {
        hook.reportVisible(messages);
      }, [hook.reportVisible]);
      return null;
    }

    await act(async () => {
      root.render(createElement(PageEffectHarness));
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(markReadMock).not.toHaveBeenCalled();

    await act(async () => {
      pendingList.resolve({
        ok: true,
        value: { items: [member('u1', 10)], formerMembers: [] },
      });
      await pendingList.promise;
    });
    expect(latestHook?.membersReady).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(markReadMock).toHaveBeenCalledTimes(1);
    expect(markReadMock).toHaveBeenCalledWith('conv-1', 14);
  });
});

describe('useReadReceipts on a thread the caller has left (D-163)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    latestHook = null;
    listMembersMock.mockReset();
    markReadMock.mockReset();
    useReadStateStore.getState().reset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  it('asks for neither the roster nor a read mark while disabled', async () => {
    const hook = await renderHook('conv-1', 'u1', false);
    expect(hook.membersReady).toBe(false);
    await act(async () => {
      hook.reportVisible([sentMsg(12, 'conv-1')]);
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(listMembersMock).not.toHaveBeenCalled();
    expect(markReadMock).not.toHaveBeenCalled();
  });

  it('loads the roster as soon as the caller is re-added, without a remount', async () => {
    await renderHook('conv-1', 'u1', false);
    expect(listMembersMock).not.toHaveBeenCalled();

    listMembersMock.mockResolvedValue({
      ok: true,
      value: { items: [member('u1', 3), member('u2', 3)], formerMembers: [] },
    });
    markReadMock.mockResolvedValue({ ok: true, value: undefined });
    const hook = await renderHook('conv-1', 'u1', true);

    expect(listMembersMock).toHaveBeenCalledTimes(1);
    expect(hook.membersReady).toBe(true);
    await act(async () => {
      hook.reportVisible([sentMsg(9, 'conv-1')]);
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(markReadMock).toHaveBeenCalledWith('conv-1', 9);
  });
});
