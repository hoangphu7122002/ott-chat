import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The native shell around clients/web. The WebView loads the bundled files from
 * `webDir`; there is deliberately no `server.url`, so a production build never
 * depends on a dev server.
 *
 * Origin, per platform (the API Gateway CORS allow-list is `https://localhost`
 * only, D-159 / docs/decisions.md K3 amendment):
 *  - Android: `androidScheme: 'https'` makes the app's origin `https://localhost`,
 *    which is on the list, and keeps storage on a secure context.
 *  - iOS: WKWebView refuses a custom handler for `https`, so `iosScheme` cannot be
 *    `https` and the origin stays `capacitor://localhost`, which API Gateway rejects
 *    ("Invalid format for origin"). The decision's answer is `CapacitorHttp`: native
 *    HTTP that replaces `fetch`/`XMLHttpRequest`, sends no `Origin`, and so is outside
 *    CORS. It is switched on only when the CLI is invoked for ios (`cap sync ios`,
 *    `cap add ios`, ...), so Android's generated config is unchanged. Always name the
 *    platform: a bare `cap sync` would configure neither.
 */
const forIos = process.argv.includes('ios');

const config: CapacitorConfig = {
  appId: 'vn.phufamily.ottchat',
  appName: 'ott chat',
  webDir: '../web/dist',
  server: { androidScheme: 'https' },
  // The bridge's debug logging prints every plugin result to logcat, and the
  // Preferences results are the session tokens.
  loggingBehavior: 'none',
  // D-189: nothing is shown while the app is open (the socket already delivered the message). Android
  // never shows an FCM notification in the foreground anyway; this keeps a future iOS build the same.
  plugins: {
    PushNotifications: { presentationOptions: [] },
    ...(forIos ? { CapacitorHttp: { enabled: true } } : {}),
  },
};

export default config;
