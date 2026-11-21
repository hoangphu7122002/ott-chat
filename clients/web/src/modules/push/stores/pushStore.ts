import { create } from 'zustand';
import { settingsView } from '@web/modules/push/model/push';
import type { SettingsView } from '@web/modules/push/model/push';
import { pushController } from '@web/modules/push/services/pushController';
import type { PushController } from '@web/modules/push/services/pushController';
import { isNativeApp } from '@web/shared/platform';
import type { OsPermission } from '@web/shared/platform';

export interface PushStore {
  readonly ready: boolean;
  readonly wanted: boolean;
  readonly permission: OsPermission;
  /** A switch change or a start is in flight; the row ignores taps meanwhile. */
  readonly busy: boolean;
  /** What Settings shows, derived (`settingsView`). */
  view(): SettingsView;
  /** Reads the switch and Android's permission (again after the person comes back from Android's settings). */
  refresh(): Promise<void>;
  /** On sign-in: register this phone, asking Android first if the person was never asked. */
  start(): Promise<void>;
  /** The Settings switch. */
  setEnabled(enabled: boolean): Promise<void>;
}

export interface PushStoreDeps {
  isNative(): boolean;
  controller: PushController;
}

export function createPushStore(deps: PushStoreDeps = { isNative: isNativeApp, controller: pushController }) {
  return create<PushStore>((set, get) => ({
    ready: false,
    wanted: true,
    permission: 'prompt',
    busy: false,

    view: () => settingsView({ native: deps.isNative(), ...pick(get()) }),

    async refresh() {
      if (!deps.isNative()) return;
      try {
        set({ ...(await deps.controller.status()), ready: true });
      } catch {
        // The plugin is missing or Android refused to say: the row stays as it was.
      }
    },

    async start() {
      if (!deps.isNative()) return;
      await deps.controller.start();
      await get().refresh();
    },

    async setEnabled(enabled) {
      if (!deps.isNative() || get().busy) return;
      set({ busy: true });
      try {
        if (enabled) await deps.controller.enable();
        else await deps.controller.disable();
      } catch (error) {
        console.warn('push switch failed', error);
      } finally {
        set({ busy: false });
        await get().refresh();
      }
    },
  }));
}

const pick = (s: PushStore) => ({ ready: s.ready, wanted: s.wanted, permission: s.permission });

export const usePushStore = createPushStore();
