import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '@web/api';
import type { ChatMessage } from '@web/modules/chat/model/types';
import {
  DELIVERY_ACK_DEBOUNCE_MS,
  createDeliveryAcker,
  noteStoredMessages,
  setActiveDeliveryAcker,
} from './deliveryAck';

const incoming = (seq: number, conversationId = 'c-1', senderId = 'an'): ChatMessage => ({
  status: 'sent',
  id: `m-${conversationId}-${seq}`,
  conversationId,
  senderId,
  kind: 'text',
  body: `message ${seq}`,
  senderDisplayName: null,
  clientMsgId: `client-${seq}`,
  seq,
  createdAt: '2026-01-01T00:00:00.000Z',
});

const OK: ApiResult<void> = { ok: true, value: undefined };
const FAILED: ApiResult<void> = {
  ok: false,
  error: { code: 'UNAVAILABLE', message: 'down' } as never,
};

describe('createDeliveryAcker (FR-3.7, D-165)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    setActiveDeliveryAcker(null);
  });

  it('sends nothing at once: the ack waits out its window', async () => {
    const send = vi.fn(async () => OK);
    const acker = createDeliveryAcker(send, 'me');

    acker.note('c-1', [incoming(4)]);

    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS);
    expect(send).toHaveBeenCalledExactlyOnceWith('c-1', 4);
  });

  it('batches a burst into one request per conversation, carrying the highest seq', async () => {
    const send = vi.fn(async () => OK);
    const acker = createDeliveryAcker(send, 'me');

    acker.note('c-1', [incoming(4)]);
    acker.note('c-1', [incoming(6)]);
    acker.note('c-1', [incoming(5)]);
    acker.note('c-2', [incoming(2, 'c-2')]);
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS);

    expect(send.mock.calls).toEqual([
      ['c-1', 6],
      ['c-2', 2],
    ]);
  });

  it('the window opens at the first message and is not pushed back by later ones (no starvation)', async () => {
    const send = vi.fn(async () => OK);
    const acker = createDeliveryAcker(send, 'me');

    acker.note('c-1', [incoming(1)]);
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS - 50);
    acker.note('c-1', [incoming(2)]);
    await vi.advanceTimersByTimeAsync(50);

    expect(send).toHaveBeenCalledExactlyOnceWith('c-1', 2);
  });

  it('only moves forward: the same or a lower seq is never sent again', async () => {
    const send = vi.fn(async () => OK);
    const acker = createDeliveryAcker(send, 'me');
    acker.note('c-1', [incoming(8)]);
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS);

    acker.note('c-1', [incoming(8)]);
    acker.note('c-1', [incoming(3)]);
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS);

    expect(send).toHaveBeenCalledTimes(1);

    acker.note('c-1', [incoming(9)]);
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS);
    expect(send).toHaveBeenLastCalledWith('c-1', 9);
  });

  it('never acknowledges the caller’s own messages', async () => {
    const send = vi.fn(async () => OK);
    const acker = createDeliveryAcker(send, 'me');

    acker.note('c-1', [incoming(5, 'c-1', 'me')]);
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS);

    expect(send).not.toHaveBeenCalled();
  });

  it('a failed ack is forgotten, so the next message re-sends it', async () => {
    const send = vi.fn<(c: string, s: number) => Promise<ApiResult<void>>>(async () => FAILED);
    const acker = createDeliveryAcker(send, 'me');
    acker.note('c-1', [incoming(5)]);
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS);
    expect(send).toHaveBeenCalledTimes(1);

    acker.note('c-1', [incoming(5)]);
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS);

    expect(send).toHaveBeenCalledTimes(2);
  });

  it('stop() cancels what is waiting and ignores everything after', async () => {
    const send = vi.fn(async () => OK);
    const acker = createDeliveryAcker(send, 'me');
    acker.note('c-1', [incoming(5)]);

    acker.stop();
    acker.note('c-1', [incoming(6)]);
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS * 2);

    expect(send).not.toHaveBeenCalled();
  });

  it('noteStoredMessages reaches the session’s acker, and is a no-op with none', async () => {
    const send = vi.fn(async () => OK);
    noteStoredMessages('c-1', [incoming(3)]); // none active: nothing happens

    setActiveDeliveryAcker(createDeliveryAcker(send, 'me'));
    noteStoredMessages('c-1', [incoming(3)]);
    await vi.advanceTimersByTimeAsync(DELIVERY_ACK_DEBOUNCE_MS);

    expect(send).toHaveBeenCalledExactlyOnceWith('c-1', 3);
  });
});
