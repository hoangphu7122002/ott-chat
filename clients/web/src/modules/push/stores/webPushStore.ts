import { create } from 'zustand';
import { webPushView } from '@web/modules/push/model/webPush';
import type { WebPushSupport, WebPushView } from '@web/modules/push/model/webPush';
import { webPushController } from '@web/modules/push/services/webPushController';
import type { WebPushController } from '@web/modules/push/services/webPushController';

export interface WebPushStore {
  readonly support: WebPushSupport;
  /** `null` until the browser has been asked. */
  readonly subscribed: boolean | null;
  /** A switch change is in flight; the row ignores taps meanwhile. */
  readonly busy: boolean;
  /** The last attempt to turn it on failed for a reason that is not the person's refusal. */
  readonly failed: boolean;
  /** What Settings shows, derived (`webPushView`). */
  view(): WebPushView;
  /** Re-reads support and the subscription (on mount, and when the person comes back from browser settings). */
  refresh(): Promise<void>;
  /** The Settings switch. Turning on must be called straight from the tap (see `WebPushController.enable`). */
  setEnabled(enabled: boolean): Promise<void>;
}

export function createWebPushStore(controller: WebPushController = webPushController) {
  return create<WebPushStore>((set, get) => ({
    support: 'hidden',
    subscribed: null,
    busy: false,
    failed: false,

    view: () => webPushView({ support: get().support, subscribed: get().subscribed, failed: get().failed }),

    async refresh() {
      try {
        set(await controller.status());
      } catch {
        // The browser refused to say: the row stays as it was.
      }
    },

    async setEnabled(enabled) {
      if (get().busy) return;
      set({ busy: true, failed: false });
      try {
        if (enabled) {
          // No await before this call: the permission prompt has to open inside the tap.
          const outcome = await controller.enable();
          set({ failed: outcome === 'failed' });
        } else {
          await controller.disable();
        }
      } finally {
        set({ busy: false });
        await get().refresh();
      }
    },
  }));
}

export const useWebPushStore = createWebPushStore();
