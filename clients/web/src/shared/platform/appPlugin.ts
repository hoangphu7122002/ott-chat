import { isNativeApp } from './isNativeApp';

/** The slice of `@capacitor/app` the shell adapters use. */
export interface AppPluginLike {
  addListener(event: 'backButton', cb: () => void): Promise<{ remove(): Promise<void> }>;
  addListener(
    event: 'appUrlOpen',
    cb: (event: { url: string }) => void,
  ): Promise<{ remove(): Promise<void> }>;
  getLaunchUrl(): Promise<{ url: string } | undefined>;
  minimizeApp(): Promise<void>;
}

/** Injection points shared by the adapters that sit on `@capacitor/app`. */
export interface AppPluginDeps {
  isNative?: () => boolean;
  loadApp?: () => Promise<AppPluginLike>;
}

/** Dynamic, so the web bundle never needs `@capacitor/app` at runtime. */
export const loadAppPlugin = async (): Promise<AppPluginLike> =>
  (await import('@capacitor/app')).App as AppPluginLike;

export function resolveAppDeps(deps: AppPluginDeps): Required<AppPluginDeps> {
  return { isNative: deps.isNative ?? isNativeApp, loadApp: deps.loadApp ?? loadAppPlugin };
}

/** Removes a listener once it exists, or as soon as it does if it is asked to go before then. */
export function lazyListener(register: () => Promise<{ remove(): Promise<void> }>): () => void {
  let stopped = false;
  const handle = register().catch(() => null);
  return () => {
    if (stopped) return;
    stopped = true;
    void handle.then((registered) => registered?.remove());
  };
}
