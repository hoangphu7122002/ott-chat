import { describe, expect, it, vi } from 'vitest';
import type { ApkInfo } from '@web/modules/download/model/apkInfo';
import { createAppUpdateStore } from './appUpdateStore';
import type { AppUpdateDeps } from './appUpdateStore';
import type { ApkUpdatePluginLike, UpdateStamps } from '@web/modules/download/services/appUpdateService';

const latest: ApkInfo = {
  version: '1.0.7',
  versionCode: 7,
  builtAt: '2026-11-20T10:00:00Z',
  sizeBytes: 1000,
  sha256: 'a'.repeat(64),
  certSha256: 'b'.repeat(64),
  file: 'ott-chat-1.0.7.apk',
};

function setup(overrides: Partial<AppUpdateDeps> = {}, plugin: Partial<ApkUpdatePluginLike> = {}) {
  const stamped = { lastChecked: null as number | null, dismissed: null as number | null };
  const stamps: UpdateStamps = {
    readLastChecked: () => stamped.lastChecked,
    writeLastChecked: (at) => {
      stamped.lastChecked = at;
    },
    readDismissed: () => stamped.dismissed,
    writeDismissed: (code) => {
      stamped.dismissed = code;
    },
  };
  const fakePlugin: ApkUpdatePluginLike = {
    canRequestInstall: () => Promise.resolve({ granted: true }),
    openInstallSettings: () => Promise.resolve(),
    downloadAndInstall: () => Promise.resolve({ started: true }),
    onProgress: () => Promise.resolve(() => undefined),
    ...plugin,
  };
  const deps: AppUpdateDeps = {
    isNative: () => true,
    now: () => 1_000_000,
    readInstalled: () => Promise.resolve({ versionCode: 6, versionName: '1.0.6' }),
    fetchLatest: vi.fn(() => Promise.resolve(latest)),
    loadPlugin: () => Promise.resolve(fakePlugin),
    stamps,
    ...overrides,
  };
  return { store: createAppUpdateStore(deps), deps, stamped, fakePlugin };
}

describe('appUpdateStore.checkForUpdate', () => {
  it('does nothing outside the installed app', async () => {
    const { store, deps } = setup({ isNative: () => false });
    await store.getState().checkForUpdate();
    expect(deps.fetchLatest).not.toHaveBeenCalled();
    expect(store.getState().update.kind).toBe('idle');
  });

  it('offers a newer APK and stamps the check', async () => {
    const { store, stamped } = setup();
    await store.getState().checkForUpdate();
    expect(store.getState().update).toEqual({ kind: 'available', info: latest });
    expect(stamped.lastChecked).toBe(1_000_000);
  });

  it('is throttled: a second automatic check inside six hours does not fetch', async () => {
    const { store, deps } = setup();
    await store.getState().checkForUpdate();
    await store.getState().checkForUpdate();
    expect(deps.fetchLatest).toHaveBeenCalledTimes(1);
  });

  it('stays quiet and unstamped when version.json is unreachable', async () => {
    const { store, stamped } = setup({ fetchLatest: () => Promise.resolve(null) });
    await store.getState().checkForUpdate();
    expect(store.getState().update.kind).toBe('idle');
    expect(store.getState().check).toBe('idle');
    expect(stamped.lastChecked).toBeNull();
  });

  it('does not offer a dismissed version, but a manual check does', async () => {
    const { store, stamped } = setup();
    stamped.dismissed = 7;
    await store.getState().checkForUpdate();
    expect(store.getState().update.kind).toBe('idle');
    await store.getState().checkForUpdate({ force: true });
    expect(store.getState().update.kind).toBe('available');
    expect(store.getState().check).toBe('available');
  });

  it('reports up to date, and a failed manual check', async () => {
    const same = setup({ readInstalled: () => Promise.resolve({ versionCode: 7, versionName: '1.0.7' }) });
    await same.store.getState().checkForUpdate({ force: true });
    expect(same.store.getState().check).toBe('upToDate');
    const down = setup({ fetchLatest: () => Promise.resolve(null) });
    await down.store.getState().checkForUpdate({ force: true });
    expect(down.store.getState().check).toBe('failed');
  });
});

describe('appUpdateStore.dismissUpdate', () => {
  it('remembers the versionCode and hides the banner', async () => {
    const { store, stamped } = setup();
    await store.getState().checkForUpdate();
    store.getState().dismissUpdate();
    expect(stamped.dismissed).toBe(7);
    expect(store.getState().update.kind).toBe('idle');
  });
});

describe('appUpdateStore.startUpdate', () => {
  it('downloads from the site origin with the published hash, then reports the installer open', async () => {
    const downloadAndInstall = vi.fn(() => Promise.resolve({ started: true }));
    const { store } = setup({}, { downloadAndInstall });
    await store.getState().checkForUpdate();
    await store.getState().startUpdate();
    expect(downloadAndInstall).toHaveBeenCalledWith({
      url: 'https://chat.phufamily.com/download/ott-chat-1.0.7.apk',
      sha256: 'a'.repeat(64),
      sizeBytes: 1000,
    });
    expect(store.getState().update.kind).toBe('installerOpened');
  });

  it('turns native progress events into a percentage', async () => {
    let emit: (p: { received: number; total: number }) => void = () => undefined;
    const seen: (number | null)[] = [];
    let finish: () => void = () => undefined;
    const { store } = setup(
      {},
      {
        onProgress: (handler) => {
          emit = handler;
          return Promise.resolve(() => undefined);
        },
        downloadAndInstall: () =>
          new Promise((resolve) => {
            finish = () => resolve({ started: true });
          }),
      },
    );
    await store.getState().checkForUpdate();
    const running = store.getState().startUpdate();
    await vi.waitFor(() => expect(store.getState().update.kind).toBe('downloading'));
    await vi.waitFor(() => {
      emit({ received: 250, total: 1000 });
      const u = store.getState().update;
      if (u.kind === 'downloading') seen.push(u.percent);
      expect(seen).toContain(25);
    });
    finish();
    await running;
  });

  it('explains and opens the settings screen when installs are not allowed, then continues', async () => {
    let granted = false;
    const openInstallSettings = vi.fn(() => Promise.resolve());
    const downloadAndInstall = vi.fn(() => Promise.resolve({ started: true }));
    const { store } = setup(
      {},
      { canRequestInstall: () => Promise.resolve({ granted }), openInstallSettings, downloadAndInstall },
    );
    await store.getState().checkForUpdate();
    await store.getState().startUpdate();
    expect(store.getState().update.kind).toBe('needsPermission');
    expect(openInstallSettings).toHaveBeenCalledTimes(1);
    expect(downloadAndInstall).not.toHaveBeenCalled();
    granted = true;
    await store.getState().startUpdate();
    expect(store.getState().update.kind).toBe('installerOpened');
  });

  it('shows an integrity error on a hash mismatch and lets Retry run again', async () => {
    const downloadAndInstall = vi
      .fn<ApkUpdatePluginLike['downloadAndInstall']>()
      .mockRejectedValueOnce(Object.assign(new Error('mismatch'), { code: 'SHA256_MISMATCH' }))
      .mockResolvedValueOnce({ started: true });
    const { store } = setup({}, { downloadAndInstall });
    await store.getState().checkForUpdate();
    await store.getState().startUpdate();
    expect(store.getState().update).toMatchObject({ kind: 'error', error: 'integrity' });
    await store.getState().startUpdate();
    expect(store.getState().update.kind).toBe('installerOpened');
    expect(downloadAndInstall).toHaveBeenCalledTimes(2);
  });

  it('maps a network failure and an unknown rejection', async () => {
    const net = setup(
      {},
      { downloadAndInstall: () => Promise.reject(Object.assign(new Error('x'), { code: 'NETWORK' })) },
    );
    await net.store.getState().checkForUpdate();
    await net.store.getState().startUpdate();
    expect(net.store.getState().update).toMatchObject({ kind: 'error', error: 'network' });
    const odd = setup({}, { downloadAndInstall: () => Promise.reject(new Error('boom')) });
    await odd.store.getState().checkForUpdate();
    await odd.store.getState().startUpdate();
    expect(odd.store.getState().update).toMatchObject({ kind: 'error', error: 'unknown' });
  });

  it('refuses an APK whose published file name would leave the site path', async () => {
    const downloadAndInstall = vi.fn(() => Promise.resolve({ started: true }));
    const evil = { ...latest, file: '../x.apk' };
    const { store } = setup({ fetchLatest: () => Promise.resolve(evil) }, { downloadAndInstall });
    await store.getState().checkForUpdate();
    await store.getState().startUpdate();
    expect(downloadAndInstall).not.toHaveBeenCalled();
    expect(store.getState().update).toMatchObject({ kind: 'error', error: 'integrity' });
  });
});
