import { describe, expect, it } from 'vitest';
import { readEditWindowMs } from '@chat/adapters/inbound/http/config.js';

describe('readEditWindowMs (FR-5.12, D-149)', () => {
  it('reads minutes as milliseconds, fractions included', () => {
    expect(readEditWindowMs({ CHAT_EDIT_WINDOW_MINUTES: '15' })).toBe(900_000);
    expect(readEditWindowMs({ CHAT_EDIT_WINDOW_MINUTES: '0.5' })).toBe(30_000);
  });

  it.each([undefined, '', '  ', '0', '-3', 'soon', 'NaN', 'Infinity'])(
    'falls back to the default for %j, so a typo neither disables nor frees editing',
    (raw) => {
      expect(readEditWindowMs(raw === undefined ? {} : { CHAT_EDIT_WINDOW_MINUTES: raw })).toBeUndefined();
    },
  );
});
