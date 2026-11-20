import { describe, expect, it } from 'vitest';
import { pushAudience } from '@chat/domain/push-audience.js';

const member = (userId: string, mutedAt: Date | null = null) => ({ userId, mutedAt });

// D-189 — who may be sent a phone notification for a message.
describe('pushAudience', () => {
  it('is every member but the sender', () => {
    expect(
      pushAudience({
        senderId: 'me',
        members: [member('me'), member('an'), member('binh')],
        blockedWithSenderIds: new Set(),
      }),
    ).toEqual(['an', 'binh']);
  });

  it('drops a member who muted the conversation', () => {
    expect(
      pushAudience({
        senderId: 'me',
        members: [member('me'), member('an', new Date()), member('binh')],
        blockedWithSenderIds: new Set(),
      }),
    ).toEqual(['binh']);
  });

  it('drops a member who has a block with the sender (the adapter folds both directions into the set)', () => {
    expect(
      pushAudience({
        senderId: 'me',
        members: [member('me'), member('an'), member('binh')],
        blockedWithSenderIds: new Set(['an']),
      }),
    ).toEqual(['binh']);
  });

  it('lists a person once', () => {
    expect(
      pushAudience({
        senderId: 'me',
        members: [member('an'), member('an')],
        blockedWithSenderIds: new Set(),
      }),
    ).toEqual(['an']);
  });

  it('is empty when the sender is alone', () => {
    expect(
      pushAudience({ senderId: 'me', members: [member('me')], blockedWithSenderIds: new Set() }),
    ).toEqual([]);
  });
});
