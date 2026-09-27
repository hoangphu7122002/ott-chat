// Run just this file (no jsdom / testing-library are installed for @ott/web, and
// clients/web/package.json + clients/web/vitest.config.ts are outside this
// ticket's file scope): `pnpm exec vitest run clients/web/src/modules/chat/model`
// from the repo root — no `--config` needed, `model/` has no aliases to resolve.
import { describe, expect, it } from 'vitest';
import { merge } from './merge';
import { reactionPatch } from './reactions';
import type { SendingMessage, SentMessage } from './types';

function sent(overrides: Partial<SentMessage> = {}): SentMessage {
  return {
    status: 'sent',
    id: 'm1',
    conversationId: 'c1',
    senderId: 'u1',
    kind: 'text',
    body: 'hi',
    senderDisplayName: null,
    clientMsgId: 'client-1',
    seq: 1,
    createdAt: '2026-09-23T00:00:00.000Z',
    ...overrides,
  };
}

function sending(overrides: Partial<SendingMessage> = {}): SendingMessage {
  return {
    status: 'sending',
    clientMsgId: 'client-1',
    conversationId: 'c1',
    senderId: 'u1',
    kind: 'text',
    body: 'hi',
    createdAt: '2026-09-23T00:00:00.000Z',
    ...overrides,
  };
}

describe('merge', () => {
  it('adds a new message to an empty list', () => {
    const result = merge([], [sent()]);

    expect(result).toEqual([sent()]);
  });

  describe('order (FR-3.3): server-assigned seq, never arrival order', () => {
    it('sorts sent messages by seq, not by the order they arrived in', () => {
      const first = sent({ id: 'm1', clientMsgId: 'c1', seq: 5 });
      const second = sent({ id: 'm2', clientMsgId: 'c2', seq: 2 });

      // `first` (seq 5) arrives before `second` (seq 2) — e.g. someone else's
      // message, sent earlier, reaches this client late.
      const result = merge([], [first, second]);

      expect(result.map((m) => m.status === 'sent' && m.seq)).toEqual([2, 5]);
    });

    it('sorts a sending message after every sent one — it has no seq yet', () => {
      const optimistic = sending({ clientMsgId: 'c-mine' });
      const olderFromSomeoneElse = sent({ id: 'm1', clientMsgId: 'c1', seq: 1 });

      const result = merge([optimistic], [olderFromSomeoneElse]);

      expect(result).toEqual([olderFromSomeoneElse, optimistic]);
    });
  });

  describe('resend (FR-3.8): the server returns the existing message, the client must not show it twice', () => {
    it('replaces the sending copy with the sent one that shares its clientMsgId', () => {
      const optimistic = sending({ clientMsgId: 'client-1' });
      const acked = sent({ id: 'm1', clientMsgId: 'client-1', seq: 3 });

      const result = merge([optimistic], [acked]);

      expect(result).toEqual([acked]);
    });

    it('stays a single copy if the same message is merged in again — e.g. a second resend after the first ack', () => {
      const acked = sent({ id: 'm1', clientMsgId: 'client-1', seq: 3 });
      const alreadySent = merge([], [acked]);

      // The dropped connection never knew the first send worked, so the
      // composer retries with the same clientMsgId. The server's reply is the
      // same row it already returned once.
      const result = merge(alreadySent, [acked]);

      expect(result).toEqual([acked]);
    });
  });

  describe('release #4: the socket re-announcing a send that is still in flight', () => {
    it('drops a late sending frame whose clientMsgId already has a sent counterpart, rather than rendering both', () => {
      // The exact condition `merge`'s own doc comment used to warn about: the
      // ack (HTTP response) already landed, then a `sending` frame for the
      // same clientMsgId is merged in — a stale local retry, or (this ticket)
      // the socket re-announcing a send the client originated. Before this
      // ticket the `sending` copy would sit under its own key and render
      // twice; watch this fail without the fix in `merge`.
      const acked = sent({ id: 'm1', clientMsgId: 'client-1', seq: 3 });
      const current = merge([], [acked]);

      const lateOptimistic = sending({ clientMsgId: 'client-1' });
      const result = merge(current, [lateOptimistic]);

      expect(result).toEqual([acked]);
    });

    it('still shows an unrelated sending message — only a clientMsgId that already has a sent copy is dropped', () => {
      const acked = sent({ id: 'm1', clientMsgId: 'client-1', seq: 3 });
      const current = merge([], [acked]);

      const stillInFlight = sending({ clientMsgId: 'client-2' });
      const result = merge(current, [stillInFlight]);

      expect(result).toEqual([acked, stillInFlight]);
    });
  });

  describe('duplicate transport: the same message reaching the client twice', () => {
    it('collapses to one copy when the same sent message is merged in twice — not by clientMsgId, by id', () => {
      // Two already-sent messages, no sending copy involved at all: a history
      // page fetched twice (e.g. once now, once again from release #4's socket
      // sync) can hand the same row to `merge` a second time.
      const message = sent({ id: 'm1', clientMsgId: 'client-1', seq: 3 });
      const afterFirstArrival = merge([], [message]);

      const result = merge(afterFirstArrival, [message]);

      expect(result).toEqual([message]);
    });

    it('keeps two different messages apart even when they share a conversation and seq is not yet what disambiguates them', () => {
      const first = sent({ id: 'm1', clientMsgId: 'client-1', seq: 1 });
      const second = sent({ id: 'm2', clientMsgId: 'client-2', seq: 2 });

      const result = merge([first], [second]);

      expect(result).toEqual([first, second]);
    });
  });

  describe('release #7: a ReactionFrame reconciles through this same merge() — it must not render the list twice', () => {
    it('replaces the existing entry in place when a reaction update for the same id comes back through merge()', () => {
      const original = sent({ id: 'm1', clientMsgId: 'client-1', seq: 3 });
      const current = merge([], [original]);

      // What `useChatSocket` actually feeds back into `mergeMessages` for an
      // incoming `ReactionFrame`: `reactionPatch` finds the existing message
      // and swaps in the frame's whole reaction summary — never a delta (T0's
      // `contract/api/socket.ts`) — then it goes through `merge()` exactly
      // like every other source of a message (a history page, a send, a
      // socket `message` frame).
      const patched = reactionPatch(current, {
        messageId: 'm1',
        reactions: [{ code: 'heart', count: 1, mine: true }],
      });
      expect(patched).toBeDefined();

      const result = merge(current, [patched!]);

      // One entry, not two — release #4's bug was exactly a second copy
      // under a different key when a frame re-announced a message `merge()`
      // already had.
      expect(result).toHaveLength(1);
      expect(result).toEqual([{ ...original, reactions: [{ code: 'heart', count: 1, mine: true }] }]);
    });

    it('leaves the list untouched when the reaction is for a message this page has not loaded', () => {
      const current = merge([], [sent({ id: 'm1', clientMsgId: 'client-1', seq: 1 })]);

      const patched = reactionPatch(current, { messageId: 'not-loaded', reactions: [] });
      expect(patched).toBeUndefined();

      // Nothing to merge — the socket handler skips the mergeMessages call
      // entirely in this case (see useChatSocket.ts), so the list a second
      // later is exactly what it was a moment before.
      expect(current).toHaveLength(1);
    });
  });
});
