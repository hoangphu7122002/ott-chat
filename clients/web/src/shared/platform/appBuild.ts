/**
 * Which build of the web bundle is running: a version and a built-at time that
 * `scripts/mobile/build-web.sh` stamps into the APK's bundle (`VITE_APP_VERSION`,
 * `VITE_APP_BUILT_AT`). The installed app carries its own copy of the web code
 * and never updates it by itself, so this is how a person (or a support
 * conversation) tells which copy they hold. Absent in an ordinary web build,
 * which is always the latest.
 */
export interface AppBuild {
  readonly version: string;
  /** ISO 8601. */
  readonly builtAt: string;
}

export function readAppBuild(
  env: {
    readonly VITE_APP_VERSION?: string | undefined;
    readonly VITE_APP_BUILT_AT?: string | undefined;
  } = import.meta.env,
): AppBuild | null {
  const version = env.VITE_APP_VERSION;
  const builtAt = env.VITE_APP_BUILT_AT;
  if (!version || !builtAt || Number.isNaN(Date.parse(builtAt))) return null;
  return { version, builtAt };
}
