import { describe, expect, it } from 'vitest';
import type { ApkInfo } from './apkInfo';
import {
  CHECK_INTERVAL_MS,
  apkDownloadUrl,
  classifyInstallError,
  initialUpdateState,
  isDismissed,
  isTrustedApkUrl,
  isUpdateAvailable,
  parseStoredNumber,
  parseVersionCode,
  pendingUpdate,
  progressPercent,
  shouldCheckNow,
  updateReducer,
} from './appUpdate';
import type { UpdateState } from './appUpdate';

const latest: ApkInfo = {
  version: '1.0.7',
  versionCode: 7,
  builtAt: '2026-11-20T10:00:00Z',
  sizeBytes: 24_300_000,
  sha256: 'a'.repeat(64),
  certSha256: 'b'.repeat(64),
  file: 'ott-chat-1.0.7.apk',
};

describe('parseVersionCode', () => {
  it('reads the build string Capacitor reports', () => {
    expect(parseVersionCode('6')).toBe(6);
    expect(parseVersionCode(12)).toBe(12);
  });
  it('rejects anything that is not a positive integer', () => {
    for (const bad of ['', '0', '-1', '1.5', 'abc', '6 ', null, undefined, NaN, 0, 1.5]) {
      expect(parseVersionCode(bad)).toBeNull();
    }
  });
});

describe('parseStoredNumber', () => {
  it('survives a missing or hand-edited value', () => {
    expect(parseStoredNumber('1700000000000')).toBe(1_700_000_000_000);
    expect(parseStoredNumber(null)).toBeNull();
    expect(parseStoredNumber('')).toBeNull();
    expect(parseStoredNumber('x')).toBeNull();
    expect(parseStoredNumber('-3')).toBeNull();
  });
});

describe('isUpdateAvailable', () => {
  it('is true only when the published versionCode is strictly higher', () => {
    expect(isUpdateAvailable(6, latest)).toBe(true);
    expect(isUpdateAvailable(7, latest)).toBe(false);
    expect(isUpdateAvailable(8, latest)).toBe(false);
  });
  it('is false when either side is unknown', () => {
    expect(isUpdateAvailable(null, latest)).toBe(false);
    expect(isUpdateAvailable(6, null)).toBe(false);
  });
});

describe('shouldCheckNow', () => {
  const now = 1_000_000_000_000;
  it('checks at launch, when nothing was ever checked', () => {
    expect(shouldCheckNow(null, now)).toBe(true);
  });
  it('waits six hours between automatic checks', () => {
    expect(shouldCheckNow(now - CHECK_INTERVAL_MS + 1, now)).toBe(false);
    expect(shouldCheckNow(now - CHECK_INTERVAL_MS, now)).toBe(true);
    expect(shouldCheckNow(now - 1000, now)).toBe(false);
  });
  it('treats a stamp from the future (clock set back) as never checked', () => {
    expect(shouldCheckNow(now + 60_000, now)).toBe(true);
  });
});

describe('isDismissed', () => {
  it('hides the dismissed version and older, not a newer publish', () => {
    expect(isDismissed(7, latest)).toBe(true);
    expect(isDismissed(8, latest)).toBe(true);
    expect(isDismissed(6, latest)).toBe(false);
    expect(isDismissed(null, latest)).toBe(false);
  });
});

describe('pendingUpdate', () => {
  it('offers a newer, undismissed APK', () => {
    expect(pendingUpdate({ installedCode: 6, latest, dismissedCode: null })).toBe(latest);
  });
  it('offers nothing when up to date, nothing published or unknown installed', () => {
    expect(pendingUpdate({ installedCode: 7, latest, dismissedCode: null })).toBeNull();
    expect(pendingUpdate({ installedCode: 6, latest: null, dismissedCode: null })).toBeNull();
    expect(pendingUpdate({ installedCode: null, latest, dismissedCode: null })).toBeNull();
  });
  it('honours "Later" automatically but not on a manual check', () => {
    expect(pendingUpdate({ installedCode: 6, latest, dismissedCode: 7 })).toBeNull();
    expect(pendingUpdate({ installedCode: 6, latest, dismissedCode: 7, ignoreDismissed: true })).toBe(latest);
  });
});

describe('isTrustedApkUrl', () => {
  it('accepts the published APK on the site origin', () => {
    expect(isTrustedApkUrl(apkDownloadUrl(latest))).toBe(true);
  });
  it('refuses http, other hosts, lookalikes, credentials, ports, queries and other paths', () => {
    for (const bad of [
      'http://chat.phufamily.com/download/ott-chat-1.0.7.apk',
      'https://evil.example/download/ott-chat-1.0.7.apk',
      'https://chat.phufamily.com.evil.example/download/ott-chat-1.0.7.apk',
      'https://chat.phufamily.com@evil.example/download/ott-chat-1.0.7.apk',
      'https://user:pw@chat.phufamily.com/download/ott-chat-1.0.7.apk',
      'https://chat.phufamily.com:8443/download/ott-chat-1.0.7.apk',
      'https://chat.phufamily.com/download/ott-chat-1.0.7.apk?x=1',
      'https://chat.phufamily.com/download/ott-chat-1.0.7.apk#x',
      'https://chat.phufamily.com/download/../evil.apk',
      'https://chat.phufamily.com/download/evil.apk',
      'https://chat.phufamily.com/other/ott-chat-1.0.7.apk',
      'https://chat.phufamily.com/download/ott-chat-1.0.7.zip',
      'not a url',
      '',
    ]) {
      expect(isTrustedApkUrl(bad), bad).toBe(false);
    }
  });
});

describe('progressPercent', () => {
  it('is a whole percent, clamped', () => {
    expect(progressPercent(0, 100)).toBe(0);
    expect(progressPercent(333, 1000)).toBe(33);
    expect(progressPercent(2000, 1000)).toBe(100);
  });
  it('is null while the total is unknown', () => {
    expect(progressPercent(10, 0)).toBeNull();
    expect(progressPercent(10, -1)).toBeNull();
  });
});

describe('classifyInstallError', () => {
  it('names a hash mismatch as an integrity failure', () => {
    expect(classifyInstallError('SHA256_MISMATCH')).toBe('integrity');
    expect(classifyInstallError('UNTRUSTED_URL')).toBe('integrity');
    expect(classifyInstallError('NETWORK')).toBe('network');
    expect(classifyInstallError('STORAGE')).toBe('storage');
    expect(classifyInstallError(undefined)).toBe('unknown');
    expect(classifyInstallError('whatever')).toBe('unknown');
  });
});

describe('updateReducer', () => {
  const available: UpdateState = { kind: 'available', info: latest };
  const downloading: UpdateState = { kind: 'downloading', info: latest, percent: 10 };

  it('shows an update found while idle', () => {
    expect(updateReducer(initialUpdateState, { type: 'found', info: latest })).toEqual(available);
  });
  it('does not let a periodic check reset a download in progress', () => {
    expect(updateReducer(downloading, { type: 'found', info: latest })).toBe(downloading);
  });
  it('"Later" hides the banner, except mid-download', () => {
    expect(updateReducer(available, { type: 'dismissed' })).toEqual(initialUpdateState);
    expect(updateReducer(downloading, { type: 'dismissed' })).toBe(downloading);
  });
  it('starts (and restarts after an error) at 0 percent', () => {
    expect(updateReducer(available, { type: 'started' })).toEqual({
      kind: 'downloading',
      info: latest,
      percent: 0,
    });
    const failed: UpdateState = { kind: 'error', info: latest, error: 'network' };
    expect(updateReducer(failed, { type: 'started' })).toEqual({
      kind: 'downloading',
      info: latest,
      percent: 0,
    });
    expect(updateReducer(initialUpdateState, { type: 'started' })).toBe(initialUpdateState);
  });
  it('moves from downloading to permission, installer or error, and ignores them elsewhere', () => {
    expect(updateReducer(downloading, { type: 'permissionNeeded' })).toEqual({
      kind: 'needsPermission',
      info: latest,
    });
    expect(updateReducer(downloading, { type: 'installerOpened' })).toEqual({
      kind: 'installerOpened',
      info: latest,
    });
    expect(updateReducer(downloading, { type: 'failed', error: 'integrity' })).toEqual({
      kind: 'error',
      info: latest,
      error: 'integrity',
    });
    expect(updateReducer(available, { type: 'failed', error: 'integrity' })).toBe(available);
    expect(updateReducer(available, { type: 'progress', percent: 5 })).toBe(available);
  });
  it('tracks progress', () => {
    expect(updateReducer(downloading, { type: 'progress', percent: 42 })).toEqual({
      kind: 'downloading',
      info: latest,
      percent: 42,
    });
  });
});
