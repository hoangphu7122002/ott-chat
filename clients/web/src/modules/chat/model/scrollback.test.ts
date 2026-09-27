// Run: pnpm exec vitest run clients/web/src/modules/chat/model/scrollback.test.ts
import { describe, expect, it } from 'vitest';
import { isNearBottom, scrollTopAfterPrepend, shouldLoadOlder } from './scrollback';

describe('shouldLoadOlder (FR-3.2)', () => {
  it('loads when the reader reaches the top and there is more', () => {
    expect(shouldLoadOlder(0, true, false)).toBe(true);
    expect(shouldLoadOlder(20, true, false)).toBe(true);
  });

  it('does not load away from the top', () => {
    expect(shouldLoadOlder(400, true, false)).toBe(false);
  });

  it('does not load when there is nothing older, or a page is already on its way', () => {
    expect(shouldLoadOlder(0, false, false)).toBe(false);
    expect(shouldLoadOlder(0, true, true)).toBe(false);
  });
});

describe('scrollTopAfterPrepend', () => {
  it('keeps the same message in view after older ones are added above it', () => {
    expect(scrollTopAfterPrepend(1000, 1800, 10)).toBe(810);
  });

  it('never goes negative', () => {
    expect(scrollTopAfterPrepend(1000, 900, 0)).toBe(0);
  });
});

describe('isNearBottom', () => {
  it('is true at the bottom and false well above it', () => {
    expect(isNearBottom(600, 400, 1000)).toBe(true);
    expect(isNearBottom(100, 400, 1000)).toBe(false);
  });
});
