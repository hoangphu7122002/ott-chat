import { describe, expect, it } from 'vitest';
import { ErrorCode } from '@ott/kernel';
import { checkEditWindow } from '@chat/domain/edit-window.js';

const SENT = new Date('2026-11-18T10:00:00.000Z');
const FIFTEEN_MIN = 15 * 60 * 1000;

describe('checkEditWindow (FR-5.12)', () => {
  it('allows an edit inside the window', () => {
    expect(checkEditWindow(SENT, new Date(SENT.getTime() + 60_000), FIFTEEN_MIN).ok).toBe(true);
  });

  it('allows an edit exactly at the bound', () => {
    expect(checkEditWindow(SENT, new Date(SENT.getTime() + FIFTEEN_MIN), FIFTEEN_MIN).ok).toBe(true);
  });

  it('refuses an edit a millisecond after the bound, as FORBIDDEN', () => {
    const result = checkEditWindow(SENT, new Date(SENT.getTime() + FIFTEEN_MIN + 1), FIFTEEN_MIN);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Forbidden);
  });

  it('uses the window it is given, so configuration decides the length', () => {
    expect(checkEditWindow(SENT, new Date(SENT.getTime() + 11_000), 10_000).ok).toBe(false);
  });
});
