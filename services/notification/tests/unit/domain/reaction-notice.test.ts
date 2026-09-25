import { describe, expect, it } from 'vitest';
import { shouldNotifyReaction } from '@notification/domain/reaction-notice.js';

describe('shouldNotifyReaction', () => {
  it('is false when the reactor reacted to their own message', () => {
    expect(shouldNotifyReaction({ reactorId: 'u1', recipientId: 'u1' })).toBe(false);
  });

  it('is true when someone else reacted', () => {
    expect(shouldNotifyReaction({ reactorId: 'u1', recipientId: 'u2' })).toBe(true);
  });
});
