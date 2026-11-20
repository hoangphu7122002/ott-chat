import { describe, expect, it } from 'vitest';
import {
  RESET_LINK_COOLDOWN_SECONDS,
  cooldownKey,
  cooldownSecondsLeft,
  startCooldown,
} from './resendCooldown';

/** The clock is a number the test hands in: no fake timers, no waiting. */
const T0 = 1_700_000_000_000;
const EMAIL = 'an@example.com';

describe('resend cooldown', () => {
  it("lasts 60 seconds, the length of Supabase's per-user window", () => {
    expect(RESET_LINK_COOLDOWN_SECONDS).toBe(60);
    expect(cooldownSecondsLeft(startCooldown(EMAIL, T0), EMAIL, T0)).toBe(60);
  });

  it('counts down one whole second at a time and is over at the end', () => {
    const cooldown = startCooldown(EMAIL, T0);
    expect(cooldownSecondsLeft(cooldown, EMAIL, T0 + 1000)).toBe(59);
    expect(cooldownSecondsLeft(cooldown, EMAIL, T0 + 30_000)).toBe(30);
    expect(cooldownSecondsLeft(cooldown, EMAIL, T0 + 59_000)).toBe(1);
    expect(cooldownSecondsLeft(cooldown, EMAIL, T0 + 60_000)).toBe(0);
    expect(cooldownSecondsLeft(cooldown, EMAIL, T0 + 90_000)).toBe(0);
  });

  it('rounds up, so the label never reads 0 while the button is still locked', () => {
    const cooldown = startCooldown(EMAIL, T0);
    expect(cooldownSecondsLeft(cooldown, EMAIL, T0 + 59_001)).toBe(1);
    expect(cooldownSecondsLeft(cooldown, EMAIL, T0 + 59_999)).toBe(1);
  });

  it('is not waiting when nothing was sent', () => {
    expect(cooldownSecondsLeft(null, EMAIL, T0)).toBe(0);
  });

  it('belongs to the address that earned it: a corrected address may ask at once', () => {
    const cooldown = startCooldown('typo@example.com', T0);
    expect(cooldownSecondsLeft(cooldown, 'typo@example.com', T0 + 1000)).toBe(59);
    expect(cooldownSecondsLeft(cooldown, 'an@example.com', T0 + 1000)).toBe(0);
  });

  it('treats case and spaces as the same address', () => {
    expect(cooldownKey('  An@Example.COM ')).toBe('an@example.com');
    expect(cooldownSecondsLeft(startCooldown(' AN@example.com', T0), 'an@EXAMPLE.com ', T0)).toBe(60);
  });

  it('a 429 restarts the wait from the moment it came, not from the first send', () => {
    const first = startCooldown(EMAIL, T0);
    const restarted = startCooldown(EMAIL, T0 + 45_000);
    expect(cooldownSecondsLeft(first, EMAIL, T0 + 45_000)).toBe(15);
    expect(cooldownSecondsLeft(restarted, EMAIL, T0 + 45_000)).toBe(60);
  });
});
