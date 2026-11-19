import { describe, expect, it } from 'vitest';
import type { MemberDto } from '@chat/contract/api/member';
import { layoutThread, receiptSeq } from './thread-layout';
import type { ChatMessage, SentMessage } from './types';

let clock = Date.parse('2026-09-28T09:00:00Z');
const at = () => new Date((clock += 30_000)).toISOString();

const msg = (seq: number, senderId: string, kind: SentMessage['kind'] = 'text'): SentMessage => ({
  status: 'sent',
  id: `m${seq}`,
  conversationId: 'c',
  senderId,
  senderDisplayName: null,
  kind,
  body: kind === 'system' ? '' : `body ${seq}`,
  clientMsgId: `c${seq}`,
  seq,
  createdAt: at(),
  ...(kind === 'system' && {
    system: { type: 'renamed' as const, actorId: senderId, name: 'G' },
  }),
});

const member = (userId: string, lastReadSeq: number): MemberDto => ({
  userId,
  role: 'member',
  joinedAtSeq: 0,
  lastReadSeq,
  lastDeliveredSeq: lastReadSeq,
  displayName: userId,
});

describe('layoutThread — system lines are excluded before the side/run rules', () => {
  it('a system line takes no side and breaks the run around it', () => {
    const messages: ChatMessage[] = [msg(1, 'me'), msg(2, 'me', 'system'), msg(3, 'me')];
    const rows = layoutThread(messages, 'me');

    expect(rows[1]).toEqual({ kind: 'system', message: messages[1], opensDay: false });
    expect(rows[1]).not.toHaveProperty('isMine');

    // Without the exclusion, 1-2-3 is one run from 'me'.
    expect(rows[0]).toMatchObject({ kind: 'message', isMine: true, startsRun: true, endsRun: true });
    expect(rows[2]).toMatchObject({ kind: 'message', isMine: true, startsRun: true, endsRun: true });
  });

  it('messages either side of nothing still group as usual', () => {
    const rows = layoutThread([msg(1, 'an'), msg(2, 'an')], 'me');
    expect(rows[0]).toMatchObject({ isMine: false, startsRun: true, endsRun: false });
    expect(rows[1]).toMatchObject({ startsRun: false, endsRun: true });
  });

  it('the first row opens the day, system or not', () => {
    const rows = layoutThread([msg(1, 'an', 'system')], 'me');
    expect(rows[0]).toMatchObject({ kind: 'system', opensDay: true });
  });
});

describe('receiptSeq — the receipt goes under the newest NON-system message', () => {
  it('skips a newer system line of mine that someone has "read"', () => {
    const messages = [msg(1, 'me'), msg(2, 'me', 'system')];
    expect(receiptSeq(messages, [member('me', 2), member('an', 2)], 'me')).toBe(1);
  });

  it('is the newest own message someone has read, not an older one', () => {
    const messages = [msg(1, 'me'), msg(2, 'an'), msg(3, 'me'), msg(4, 'me')];
    expect(receiptSeq(messages, [member('me', 4), member('an', 3)], 'me')).toBe(3);
  });

  it('is null when nobody else has read anything, and never counts yourself', () => {
    expect(receiptSeq([msg(1, 'me')], [member('me', 1), member('an', 0)], 'me')).toBeNull();
  });

  it('ignores a message still sending', () => {
    const sending: ChatMessage = {
      status: 'sending',
      clientMsgId: 'x',
      conversationId: 'c',
      senderId: 'me',
      kind: 'text',
      body: 'hi',
      createdAt: at(),
    };
    expect(receiptSeq([msg(1, 'me'), sending], [member('an', 1)], 'me')).toBe(1);
  });
});
