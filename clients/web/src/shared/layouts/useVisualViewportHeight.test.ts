import { describe, expect, it } from 'vitest';
import { keyboardAwareHeight } from '@web/shared/layouts/useVisualViewportHeight';

describe('keyboardAwareHeight', () => {
  it('pins the app to the visible height when a keyboard covers the page', () => {
    // iPad portrait, on-screen keyboard open: 1024 layout, ~700 visible.
    expect(keyboardAwareHeight(1024, 700, 1)).toBe(700);
  });

  it('leaves the height to CSS when only a browser toolbar moved', () => {
    expect(keyboardAwareHeight(1024, 960, 1)).toBeNull();
  });

  it('never shrinks the app for a pinch zoom', () => {
    expect(keyboardAwareHeight(1024, 400, 2.5)).toBeNull();
  });

  it('leaves the height to CSS when nothing is covering the page', () => {
    expect(keyboardAwareHeight(844, 844, 1)).toBeNull();
  });
});
