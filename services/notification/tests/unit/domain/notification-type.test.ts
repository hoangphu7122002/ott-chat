import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { createNotificationType, NotificationType } from '@notification/domain/notification-type.js';

describe('NotificationType', () => {
  it.each(['message', 'mention', 'reaction'] as const)('accepts %s', (value) => {
    const result = createNotificationType(value);
    expect(isOk(result)).toBe(true);
    if (result.ok) expect(result.value.value).toBe(value);
  });

  it('rejects anything else', () => {
    expect(isErr(createNotificationType('reactoin'))).toBe(true);
    expect(isErr(createNotificationType(''))).toBe(true);
  });

  it('exposes the constants writers use instead of a bare string literal', () => {
    expect(NotificationType.Message.value).toBe('message');
    expect(NotificationType.Mention.value).toBe('mention');
    expect(NotificationType.Reaction.value).toBe('reaction');
  });
});
