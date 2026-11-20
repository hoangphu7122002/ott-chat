import { describe, expect, it, vi } from 'vitest';
import { applyAppBadge } from '@web/modules/chat/model/app-badge';

describe('applyAppBadge (D-190 layer 2)', () => {
  it('sets the count when there is something unread', () => {
    const nav = {
      setAppBadge: vi.fn(() => Promise.resolve()),
      clearAppBadge: vi.fn(() => Promise.resolve()),
    };
    applyAppBadge(4, nav);
    expect(nav.setAppBadge).toHaveBeenCalledWith(4);
    expect(nav.clearAppBadge).not.toHaveBeenCalled();
  });

  it('clears at 0 instead of drawing a zero', () => {
    const nav = {
      setAppBadge: vi.fn(() => Promise.resolve()),
      clearAppBadge: vi.fn(() => Promise.resolve()),
    };
    applyAppBadge(0, nav);
    expect(nav.clearAppBadge).toHaveBeenCalledOnce();
    expect(nav.setAppBadge).not.toHaveBeenCalled();
  });

  it('is a no-op where the API does not exist', () => {
    expect(() => {
      applyAppBadge(3, {});
    }).not.toThrow();
  });

  it('swallows a rejected promise and a synchronous throw', async () => {
    const rejecting = { setAppBadge: vi.fn(() => Promise.reject(new Error('denied'))) };
    expect(() => {
      applyAppBadge(3, rejecting);
    }).not.toThrow();
    await Promise.resolve();
    const throwing = {
      setAppBadge: () => {
        throw new Error('boom');
      },
    };
    expect(() => {
      applyAppBadge(3, throwing);
    }).not.toThrow();
  });
});
