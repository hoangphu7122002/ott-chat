import { registrationRequest, startPlan } from '@web/modules/push/model/push';
import { createPushPrefs } from '@web/modules/push/services/pushPrefs';
import type { PushPrefs } from '@web/modules/push/services/pushPrefs';
import { deviceService } from '@web/modules/push/services/deviceService';
import type { DeviceService } from '@web/modules/push/services/deviceService';
import { isNativeApp, loadPushPlugin } from '@web/shared/platform';
import type { OsPermission, PushPluginLike } from '@web/shared/platform';
import { readInstalledApp } from '@web/modules/download/services/appUpdateService';

/**
 * The I/O of phone notifications (D-189): Android's permission, the FCM token, the server's device
 * list. Every decision is `model/push.ts`. Every method is a no-op outside the installed app, so the
 * web, the PWA and iOS never reach a native call.
 */
export interface PushControllerDeps {
  isNative(): boolean;
  loadPush(): Promise<PushPluginLike>;
  devices: DeviceService;
  prefs: PushPrefs;
  /** The installed build's version name, sent with the token so a bad build can be told apart. */
  appVersion(): Promise<string | undefined>;
}

export interface PushController {
  /** The person's switch and what Android says now. */
  status(): Promise<{ wanted: boolean; permission: OsPermission }>;
  /** On sign-in and launch: register, asking Android first if the person was never asked. */
  start(): Promise<void>;
  /** The Settings switch turned on: ask Android if needed, then register. Resolves with where that left permission. */
  enable(): Promise<OsPermission>;
  /** The Settings switch turned off: retire this device on the server and drop the FCM token. */
  disable(): Promise<void>;
  /** Before sign-out, while the session still works: retire this phone on the server so it stops receiving this person's messages. */
  detach(): Promise<void>;
}

const defaultDeps: PushControllerDeps = {
  isNative: isNativeApp,
  loadPush: loadPushPlugin,
  devices: deviceService,
  prefs: createPushPrefs(),
  appVersion: async () => (await readInstalledApp())?.versionName,
};

export function createPushController(deps: PushControllerDeps = defaultDeps): PushController {
  let listening: Promise<PushPluginLike> | null = null;

  /**
   * One registration listener per app run. FCM calls it with the token each `register()` and again
   * whenever it rotates the token on its own; both mean "tell the server", and a rotation also means
   * the previous token is dead and should not linger.
   */
  const ensureListening = (): Promise<PushPluginLike> => {
    listening ??= (async () => {
      const push = await deps.loadPush();
      await push.addRegistrationListener((token) => {
        void onToken(token);
      });
      await push.addRegistrationErrorListener((message) => {
        // No google-services.json in this build, or Play services missing: push is unavailable, chat is not affected.
        console.warn('push registration unavailable', message);
      });
      return push;
    })().catch((error: unknown) => {
      listening = null;
      throw error;
    });
    return listening;
  };

  const onToken = async (token: string): Promise<void> => {
    const previous = deps.prefs.readToken();
    deps.prefs.writeToken(token);
    if (!deps.prefs.readWanted()) return; // switched off while a token was on its way
    const result = await deps.devices.register(registrationRequest(token, await deps.appVersion()));
    if (!result.ok) {
      // Signed out, offline or the server said no: the next launch registers again.
      console.warn('push device registration failed', result.error.code);
      return;
    }
    if (previous !== null && previous !== token) await deps.devices.unregister(previous);
  };

  const permission = async (push: PushPluginLike): Promise<OsPermission> => push.checkPermissions();

  return {
    async status() {
      if (!deps.isNative()) return { wanted: false, permission: 'denied' };
      const push = await deps.loadPush();
      return { wanted: deps.prefs.readWanted(), permission: await permission(push) };
    },

    async start() {
      if (!deps.isNative()) return;
      try {
        const push = await ensureListening();
        const plan = startPlan({
          native: true,
          wanted: deps.prefs.readWanted(),
          permission: await permission(push),
          asked: deps.prefs.readAsked(),
        });
        if (plan === 'skip') return;
        if (plan === 'ask-then-register') {
          deps.prefs.writeAsked(true);
          if ((await push.requestPermissions()) !== 'granted') return;
        }
        await push.register();
      } catch (error) {
        console.warn('push start failed', error);
      }
    },

    async enable() {
      if (!deps.isNative()) return 'denied';
      const push = await ensureListening();
      deps.prefs.writeWanted(true);
      let current = await permission(push);
      if (current !== 'granted') {
        deps.prefs.writeAsked(true);
        current = await push.requestPermissions();
      }
      if (current === 'granted') await push.register();
      return current;
    },

    async disable() {
      if (!deps.isNative()) return;
      deps.prefs.writeWanted(false);
      const token = deps.prefs.readToken();
      if (token !== null) await deps.devices.unregister(token);
      deps.prefs.writeToken(null);
      try {
        await (await ensureListening()).unregister();
      } catch (error) {
        console.warn('push token drop failed', error);
      }
    },

    async detach() {
      if (!deps.isNative()) return;
      const token = deps.prefs.readToken();
      if (token === null) return;
      await deps.devices.unregister(token);
      deps.prefs.writeToken(null);
    },
  };
}

export const pushController: PushController = createPushController();
