// Run: pnpm exec vitest run clients/web/src/modules/chat/model/message-time.test.ts
import { describe, expect, it } from 'vitest';
import { fullTime, shortTime } from './message-time';

describe('message time', () => {
  it('formats a short 24-hour clock', () => {
    expect(shortTime('2026-03-05T14:32:00', 'en-US')).toMatch(/^14:32$/);
  });

  it('puts the date and seconds in the full form', () => {
    const full = fullTime('2026-03-05T14:32:09', 'en-US');
    expect(full).toContain('2026');
    expect(full).toContain('14:32:09');
  });

  it('is empty for an unparseable date rather than "Invalid Date"', () => {
    expect(shortTime('nope', 'en-US')).toBe('');
    expect(fullTime('nope', 'vi-VN')).toBe('');
  });
});
