import { endpointKey, subscriptionRequest, webPushSupport } from '@web/modules/push/model/webPush';
import type { WebPushSupport } from '@web/modules/push/model/webPush';
import { deviceService } from '@web/modules/push/services/deviceService';
import type { DeviceService } from '@web/modules/push/services/deviceService';
import { browserPush } from '@web/modules/push/services/webPushBrowser';
import type { PushBrowser } from '@web/modules/push/services/webPushBrowser';
import { getConfig } from '@web/configs';

/**
 * The I/O of Web Push (FR-8.6, D-191): the browser's permission and subscription, and the server's
 * device list. Every decision is `model/webPush.ts`. Every method is a no-op where Web Push is not
 * offered (the native app, a build without the key, an iPhone tab), so none of them can prompt,
 * subscribe or call the server there.
 *
 * Whether it is *on* is the browser's own answer (does it hold a subscription), not a flag we store:
 * the subscription is what actually receives the message, and a stored flag can disagree with it.
 */
export interface WebPushController {
  /** What Settings may offer and whether this browser is subscribed now. */
  status(): Promise<{ support: WebPushSupport; subscribed: boolean }>;
  /**
   * The Settings switch turned on. **Must be called straight from the tap**: its first await is the
   * permission prompt. `denied` also covers a prompt dismissed without an answer; `failed` is anything
   * else (push service unreachable, server said no), after which nothing is left half-subscribed.
   */
  enable(): Promise<'on' | 'denied' | 'failed' | 'unavailable'>;
  /** The switch turned off: drop the subscription and retire the device on the server. */
  disable(): Promise<void>;
  /** On sign-in and launch: if this browser is subscribed, tell the server again (it moves the device to whoever is signed in). */
  start(): Promise<void>;
  /** Before sign-out, while the session still works: stop this browser receiving this person's messages. */
  detach(): Promise<void>;
}

export interface WebPushControllerDeps {
  browser: PushBrowser;
  devices: DeviceService;
  vapidPublicKey(): string | undefined;
}

const defaultDeps: WebPushControllerDeps = {
  browser: browserPush,
  devices: deviceService,
  vapidPublicKey: () => getConfig().vapidPublicKey,
};

export function createWebPushController(deps: WebPushControllerDeps = defaultDeps): WebPushController {
  const support = (): WebPushSupport => webPushSupport(deps.browser.env(), deps.vapidPublicKey());

  const registerCurrent = async (
    subscription: Parameters<typeof subscriptionRequest>[0],
  ): Promise<boolean> => {
    const request = subscriptionRequest(subscription, deps.browser.userAgent());
    if (request === null) return false;
    const result = await deps.devices.register(request);
    if (!result.ok) {
      console.warn('web push registration failed', result.error.code);
      return false;
    }
    return true;
  };

  const drop = async (): Promise<void> => {
    const endpoint = await deps.browser.unsubscribe();
    if (endpoint === null) return;
    // Best effort: a push service that answers 410 retires the row on the server's side anyway.
    const result = await deps.devices.unregister(await endpointKey(endpoint));
    if (!result.ok) console.warn('web push unregister failed', result.error.code);
  };

  return {
    async status() {
      const current = support();
      if (current === 'hidden' || current === 'needs-install') return { support: current, subscribed: false };
      try {
        return { support: current, subscribed: (await deps.browser.currentSubscription()) !== null };
      } catch {
        return { support: current, subscribed: false };
      }
    },

    async enable() {
      const key = deps.vapidPublicKey();
      const before = support();
      if (before === 'hidden' || before === 'needs-install' || key === undefined) return 'unavailable';
      if (before === 'denied') return 'denied';
      try {
        // The prompt is the first await: it must still count as inside the tap. When another switch
        // (the tab-level notifications, D-190) already got the permission, this does not ask again.
        const env = deps.browser.env();
        const permission = env.permission === 'granted' ? 'granted' : await deps.browser.requestPermission();
        if (permission !== 'granted') return 'denied';

        const subscription = await deps.browser.subscribe(key);
        if (await registerCurrent(subscription)) return 'on';
        await deps.browser.unsubscribe(); // the server did not take it: do not leave a half-on switch
        return 'failed';
      } catch (error) {
        console.warn('web push enable failed', error);
        return 'failed';
      }
    },

    async disable() {
      if (support() === 'hidden') return;
      try {
        await drop();
      } catch (error) {
        console.warn('web push disable failed', error);
      }
    },

    async start() {
      if (support() !== 'ready' || deps.browser.env().permission !== 'granted') return;
      try {
        const subscription = await deps.browser.currentSubscription();
        if (subscription !== null) await registerCurrent(subscription);
      } catch (error) {
        console.warn('web push start failed', error);
      }
    },

    async detach() {
      // Not gated on `support()`: a person signing out of a browser that has a subscription must
      // release it, whatever the build says now.
      if (deps.browser.env().native) return;
      try {
        await drop();
      } catch (error) {
        console.warn('web push detach failed', error);
      }
    },
  };
}

export const webPushController: WebPushController = createWebPushController();
