import { useEffect } from 'react';
import { registerBeforeSignOut } from '@web/modules/auth';
import { pushController } from '@web/modules/push/services/pushController';
import { usePushStore } from '@web/modules/push/stores/pushStore';
import { isNativeApp } from '@web/shared/platform';

/**
 * Mounted once, in the signed-in shell (D-189). Native only; on the web it does nothing at all.
 *
 * - on sign-in and every launch: `start()` — register this phone (asking Android once, the first time);
 * - when the app comes back to the foreground: re-read Android's permission, because the person may
 *   have changed it in Android's settings and the Settings row should say so;
 * - before sign-out: retire this phone on the server while the session still works, so it stops
 *   receiving this person's messages (the auth module runs the hook, with a deadline).
 */
export function usePushRegistration(): void {
  const start = usePushStore((s) => s.start);
  const refresh = usePushStore((s) => s.refresh);

  useEffect(() => {
    if (!isNativeApp()) return undefined;
    void start();

    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    const unregister = registerBeforeSignOut(() => pushController.detach());
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      unregister();
    };
  }, [start, refresh]);
}
