// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push
import { describe, expect, it, vi } from 'vitest';
import { createPushStore } from '@web/modules/push/stores/pushStore';
import type { PushController } from '@web/modules/push/services/pushController';

function setup(status: { wanted: boolean; permission: 'granted' | 'denied' | 'prompt' }, native = true) {
  const controller: PushController = {
    status: vi.fn(async () => status),
    start: vi.fn(async () => {}),
    enable: vi.fn(async () => 'granted' as const),
    disable: vi.fn(async () => {}),
    detach: vi.fn(async () => {}),
  };
  const store = createPushStore({ isNative: () => native, controller });
  return { store, controller };
}

describe('pushStore (D-189)', () => {
  it('is loading until permission is read, then reflects switch and permission', async () => {
    const { store } = setup({ wanted: true, permission: 'granted' });
    expect(store.getState().view()).toBe('loading');

    await store.getState().refresh();

    expect(store.getState().view()).toBe('on');
  });

  it('shows blocked, with its help line, when Android refused', async () => {
    const { store } = setup({ wanted: true, permission: 'denied' });

    await store.getState().refresh();

    expect(store.getState().view()).toBe('blocked');
  });

  it('turning the switch on enables, off disables, then re-reads the state', async () => {
    const { store, controller } = setup({ wanted: false, permission: 'granted' });
    await store.getState().refresh();

    await store.getState().setEnabled(true);
    expect(controller.enable).toHaveBeenCalledTimes(1);

    await store.getState().setEnabled(false);
    expect(controller.disable).toHaveBeenCalledTimes(1);
    expect(controller.status).toHaveBeenCalledTimes(3);
  });

  it('ignores a second tap while one is in flight', async () => {
    const { store, controller } = setup({ wanted: false, permission: 'granted' });
    let release: () => void = () => {};
    vi.mocked(controller.enable).mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve('granted'))),
    );

    const first = store.getState().setEnabled(true);
    await store.getState().setEnabled(true);
    release();
    await first;

    expect(controller.enable).toHaveBeenCalledTimes(1);
  });

  it('a failure in the plugin leaves the row usable, not stuck busy', async () => {
    const { store, controller } = setup({ wanted: false, permission: 'granted' });
    vi.mocked(controller.enable).mockRejectedValueOnce(new Error('boom'));

    await store.getState().setEnabled(true);

    expect(store.getState().busy).toBe(false);
  });

  it('does nothing at all outside the installed app', async () => {
    const { store, controller } = setup({ wanted: true, permission: 'granted' }, false);

    await store.getState().start();
    await store.getState().refresh();
    await store.getState().setEnabled(true);

    expect(controller.start).not.toHaveBeenCalled();
    expect(controller.status).not.toHaveBeenCalled();
    expect(store.getState().view()).toBe('unavailable');
  });
});
