import { create } from 'zustand';
import {
  apkDownloadUrl,
  classifyInstallError,
  initialUpdateState,
  isTrustedApkUrl,
  pendingUpdate,
  progressPercent,
  shouldCheckNow,
  updateReducer,
} from '@web/modules/download/model/appUpdate';
import type { UpdateEvent, UpdateState } from '@web/modules/download/model/appUpdate';
import type { ApkInfo } from '@web/modules/download/model/apkInfo';
import {
  createUpdateStamps,
  fetchLatestApk,
  loadApkUpdatePlugin,
  readInstalledApp,
} from '@web/modules/download/services/appUpdateService';
import type {
  ApkUpdatePluginLike,
  InstalledApp,
  UpdateStamps,
} from '@web/modules/download/services/appUpdateService';
import { isNativeApp } from '@web/shared/platform';

/** What a manual "Check for updates" last found. `idle` until one is run. */
export type CheckResult = 'idle' | 'checking' | 'upToDate' | 'available' | 'failed';

export interface AppUpdateDeps {
  isNative(): boolean;
  now(): number;
  readInstalled(): Promise<InstalledApp | null>;
  fetchLatest(): Promise<ApkInfo | null>;
  loadPlugin(): Promise<ApkUpdatePluginLike>;
  stamps: UpdateStamps;
}

export interface AppUpdateStore {
  readonly update: UpdateState;
  readonly check: CheckResult;
  readonly installed: InstalledApp | null;
  /** Reads the installed build once (the settings row shows it). */
  loadInstalled(): Promise<void>;
  /** Automatic (throttled, honours "Later") or manual (`force`: always checks, ignores "Later"). */
  checkForUpdate(options?: { force?: boolean }): Promise<void>;
  /** Download, verify, hand to the system installer. Also the Retry and Continue action. */
  startUpdate(): Promise<void>;
  /** "Later": remembers this versionCode so the banner stays away until a newer publish. */
  dismissUpdate(): void;
}

const defaultDeps: AppUpdateDeps = {
  isNative: isNativeApp,
  now: () => Date.now(),
  readInstalled: readInstalledApp,
  fetchLatest: () => fetchLatestApk(),
  loadPlugin: loadApkUpdatePlugin,
  stamps: createUpdateStamps(),
};

/**
 * D-186. The decisions are `model/appUpdate.ts`; this holds the result and
 * sequences the I/O. Every action is a no-op outside the installed app, so the
 * web, the PWA and iOS never reach a native call.
 */
export function createAppUpdateStore(deps: AppUpdateDeps = defaultDeps) {
  return create<AppUpdateStore>((set, get) => {
    const dispatch = (event: UpdateEvent) => set((s) => ({ update: updateReducer(s.update, event) }));

    const loadInstalled = async () => {
      if (!deps.isNative() || get().installed !== null) return;
      const installed = await deps.readInstalled();
      if (installed !== null) set({ installed });
    };

    return {
      update: initialUpdateState,
      check: 'idle',
      installed: null,
      loadInstalled,

      async checkForUpdate(options = {}) {
        const force = options.force === true;
        if (!deps.isNative()) return;
        if (get().check === 'checking') return;
        if (!force && !shouldCheckNow(deps.stamps.readLastChecked(), deps.now())) return;
        if (get().update.kind !== 'idle' && get().update.kind !== 'available' && !force) return;
        set({ check: 'checking' });
        await loadInstalled();
        const latest = await deps.fetchLatest();
        if (latest === null) {
          // Unreachable: not stamped, so the next launch or resume tries again.
          set({ check: force ? 'failed' : 'idle' });
          return;
        }
        deps.stamps.writeLastChecked(deps.now());
        const installedCode = get().installed?.versionCode ?? null;
        const found = pendingUpdate({
          installedCode,
          latest,
          dismissedCode: deps.stamps.readDismissed(),
          ignoreDismissed: force,
        });
        if (found !== null) dispatch({ type: 'found', info: found });
        const upToDate = installedCode !== null && latest.versionCode <= installedCode;
        set({ check: found !== null ? 'available' : upToDate ? 'upToDate' : force ? 'failed' : 'idle' });
      },

      async startUpdate() {
        const state = get().update;
        if (state.kind === 'idle' || state.kind === 'downloading') return;
        const { info } = state;
        dispatch({ type: 'started' });
        const url = apkDownloadUrl(info);
        if (!isTrustedApkUrl(url)) {
          dispatch({ type: 'failed', error: 'integrity' });
          return;
        }
        let stopProgress: (() => void) | undefined;
        try {
          const plugin = await deps.loadPlugin();
          const { granted } = await plugin.canRequestInstall();
          if (!granted) {
            // Android asks once per app, in its own settings screen; the banner explains and offers Continue.
            dispatch({ type: 'permissionNeeded' });
            await plugin.openInstallSettings();
            return;
          }
          stopProgress = await plugin.onProgress(({ received, total }) =>
            dispatch({
              type: 'progress',
              percent: progressPercent(received, total > 0 ? total : info.sizeBytes),
            }),
          );
          await plugin.downloadAndInstall({ url, sha256: info.sha256, sizeBytes: info.sizeBytes });
          dispatch({ type: 'installerOpened' });
        } catch (error) {
          const code = (error as { code?: unknown } | null)?.code;
          const text = typeof code === 'string' ? code : undefined;
          if (text === 'INSTALL_PERMISSION') dispatch({ type: 'permissionNeeded' });
          else dispatch({ type: 'failed', error: classifyInstallError(text) });
        } finally {
          stopProgress?.();
        }
      },

      dismissUpdate() {
        const state = get().update;
        if (state.kind === 'idle' || state.kind === 'downloading') return;
        deps.stamps.writeDismissed(state.info.versionCode);
        dispatch({ type: 'dismissed' });
      },
    };
  });
}

export const useAppUpdateStore = createAppUpdateStore();
