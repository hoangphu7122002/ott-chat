import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The native shell around clients/web. The WebView loads the bundled files from
 * `webDir`; there is deliberately no `server.url`, so a production build never
 * depends on a dev server. `androidScheme: 'https'` makes the app's origin
 * `https://localhost` (K3 allow-lists it for CORS) and keeps storage on a
 * secure context.
 */
const config: CapacitorConfig = {
  appId: 'vn.phufamily.ottchat',
  appName: 'ott chat',
  webDir: '../web/dist',
  server: { androidScheme: 'https' },
  // The bridge's debug logging prints every plugin result to logcat, and the
  // Preferences results are the session tokens.
  loggingBehavior: 'none',
};

export default config;
