// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push
import { describe, expect, it, vi } from 'vitest';
import { createWebPushStore } from '@web/modules/push/stores/webPushStore';
import type { WebPushController } from '@web/modules/push/services/webPushController';

function setup(initial: { support: 'ready' | 'denied' | 'needs-install' | 'hidden'; subscribed: boolean }) {
  let state = initial;
  const controller: WebPushController = {
    status: vi.fn(async () => state),
    enable: vi.fn(async () => {
      state = { ...state, subscribed: true };
      return 'on' as const;
    }),
    disable: vi.fn(async () => {
      state = { ...state, subscribed: false };
    }),
    start: vi.fn(async () => {}),
    detach: vi.fn(async () => {}),
  };
  return { store: createWebPushStore(controller), controller };
}

describe('webPushStore (D-191)', () => {
  it('is hidden until the browser has been asked, then reflects it', async () => {
    const { store } = setup({ support: 'ready', subscribed: true });
    expect(store.getState().view()).toBe('hidden');

    await store.getState().refresh();

    expect(store.getState().view()).toBe('on');
  });

  it('an iPhone tab shows the install hint and offers nothing to turn on', async () => {
    const { store } = setup({ support: 'needs-install', subscribed: false });
    await store.getState().refresh();
    expect(store.getState().view()).toBe('needs-install');
  });

  it('turning on enables then re-reads; turning off disables', async () => {
    const { store, controller } = setup({ support: 'ready', subscribed: false });
    await store.getState().refresh();
    expect(store.getState().view()).toBe('off');

    await store.getState().setEnabled(true);
    expect(controller.enable).toHaveBeenCalledTimes(1);
    expect(store.getState().view()).toBe('on');

    await store.getState().setEnabled(false);
    expect(controller.disable).toHaveBeenCalledTimes(1);
    expect(store.getState().view()).toBe('off');
  });

  it('a failed attempt reads as failed, and a refusal as denied', async () => {
    const failing = setup({ support: 'ready', subscribed: false });
    vi.mocked(failing.controller.enable).mockResolvedValueOnce('failed');
    await failing.store.getState().refresh();
    await failing.store.getState().setEnabled(true);
    expect(failing.store.getState().view()).toBe('failed');

    const refused = setup({ support: 'ready', subscribed: false });
    vi.mocked(refused.controller.enable).mockImplementationOnce(async () => 'denied');
    vi.mocked(refused.controller.status).mockResolvedValue({ support: 'denied', subscribed: false });
    await refused.store.getState().setEnabled(true);
    expect(refused.store.getState().view()).toBe('denied');
  });

  it('ignores a second tap while one is in flight', async () => {
    const { store, controller } = setup({ support: 'ready', subscribed: false });
    await store.getState().refresh();

    const first = store.getState().setEnabled(true);
    await store.getState().setEnabled(true);
    await first;

    expect(controller.enable).toHaveBeenCalledTimes(1);
  });
});
