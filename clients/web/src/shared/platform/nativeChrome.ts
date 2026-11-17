import type { Style as StatusBarStyle } from '@capacitor/status-bar';
import { isNativeApp } from './isNativeApp';

/** The slice of `@capacitor/status-bar` this uses. `Style.Light` = dark glyphs, for a light page. */
export interface StatusBarLike {
  setStyle(options: { style: string }): Promise<void>;
  setOverlaysWebView(options: { overlay: boolean }): Promise<void>;
}

export interface NativeChromeDeps {
  isNative?: () => boolean;
  doc?: Document;
  loadStatusBar?: () => Promise<StatusBarLike & { LIGHT: string; DARK?: string }>;
  /** Which theme is painted right now. Defaults to the page's own `data-theme` / OS preference. */
  resolvedTheme?: () => 'light' | 'dark';
}

const loadStatusBarPlugin = async () => {
  const { StatusBar, Style } = await import('@capacitor/status-bar');
  return {
    setStyle: (options: { style: string }) => StatusBar.setStyle({ style: options.style as StatusBarStyle }),
    setOverlaysWebView: (options: { overlay: boolean }) => StatusBar.setOverlaysWebView(options),
    LIGHT: Style.Light as string,
    DARK: Style.Dark as string,
  };
};

/** The theme the page is painted in: the user's explicit `data-theme`, else the OS. */
function paintedTheme(doc: Document): 'light' | 'dark' {
  const chosen = doc.documentElement?.getAttribute?.('data-theme');
  if (chosen === 'light' || chosen === 'dark') return chosen;
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * Status-bar glyphs for the painted theme. `Style.Light` = dark glyphs, for a
 * light page; `Style.Dark` = light glyphs, for a dark one (Capacitor names the
 * style for the *page*, not the glyph). Native only; swallowed when the plugin
 * or the call is unavailable, like every other status-bar call here.
 */
export async function applyStatusBarForTheme(
  theme: 'light' | 'dark',
  deps: Pick<NativeChromeDeps, 'isNative' | 'loadStatusBar'> = {},
): Promise<void> {
  const { isNative = isNativeApp, loadStatusBar = loadStatusBarPlugin } = deps;
  if (!isNative()) return;
  try {
    const bar = await loadStatusBar();
    await bar
      .setStyle({ style: theme === 'dark' && bar.DARK !== undefined ? bar.DARK : bar.LIGHT })
      .catch(() => undefined);
  } catch {
    // A shell without the plugin: nothing to restyle.
  }
}

/**
 * K2: safe-area insets and status bar, native only. On the web nothing happens
 * (no attribute, no meta change, no plugin load), so no pixel of the web layout
 * can move.
 *
 *  1. `data-native-app` on `<html>`: `styles/index.css` pads `#root` by
 *     `env(safe-area-inset-*)` only under this attribute.
 *  2. `viewport-fit=cover` on the viewport meta, added here rather than in
 *     `index.html` so mobile browsers (which would start drawing under the notch)
 *     never see it. Without it iOS reports every inset as 0.
 *  3. The status bar floats over the page; its glyphs follow the painted theme
 *     (dark glyphs on a light page, light glyphs on a dark one). `setOverlaysWebView` is rejected on Android 15+, where the
 *     bars are always edge-to-edge anyway; that failure is swallowed.
 */
export async function applySafeAreaAndStatusBar(deps: NativeChromeDeps = {}): Promise<void> {
  const {
    isNative = isNativeApp,
    doc = globalThis.document,
    loadStatusBar = loadStatusBarPlugin,
    resolvedTheme = () => paintedTheme(doc),
  } = deps;
  if (!isNative()) return;

  doc.documentElement.setAttribute('data-native-app', '');

  const viewport = doc.querySelector('meta[name="viewport"]');
  const content = viewport?.getAttribute('content') ?? '';
  if (viewport && !/viewport-fit=/.test(content)) {
    viewport.setAttribute('content', `${content}, viewport-fit=cover`);
  }

  let bar: StatusBarLike & { LIGHT: string; DARK?: string };
  try {
    bar = await loadStatusBar();
  } catch {
    return; // A shell without the plugin: the insets above still apply.
  }
  // Each call on its own: Android 15+ rejects the overlay call, and that must not skip the style.
  await bar.setOverlaysWebView({ overlay: true }).catch(() => undefined);
  const style = resolvedTheme() === 'dark' && bar.DARK !== undefined ? bar.DARK : bar.LIGHT;
  await bar.setStyle({ style }).catch(() => undefined);
}
