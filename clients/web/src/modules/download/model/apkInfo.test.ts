import { describe, expect, it } from 'vitest';
import { apkPath, detectPlatform, formatBytes, isInAppBrowser, parseApkInfo } from './apkInfo';

const valid = {
  version: '1.0.3',
  versionCode: 3,
  builtAt: '2026-11-19T10:00:00Z',
  sizeBytes: 24_300_000,
  sha256: 'a'.repeat(64),
  certSha256: 'B'.repeat(64),
  file: 'ott-chat-1.0.3.apk',
};

describe('parseApkInfo', () => {
  it('accepts what the publisher writes and normalises digests to lower case', () => {
    const info = parseApkInfo(valid);
    expect(info?.version).toBe('1.0.3');
    expect(info?.certSha256).toBe('b'.repeat(64));
    expect(info && apkPath(info)).toBe('/download/ott-chat-1.0.3.apk');
  });

  it('reads index.html-as-JSON, arrays and null as "nothing published"', () => {
    expect(parseApkInfo(null)).toBeNull();
    expect(parseApkInfo('<!doctype html>')).toBeNull();
    expect(parseApkInfo([])).toBeNull();
    expect(parseApkInfo({})).toBeNull();
  });

  it('refuses a file name that could point anywhere but /download/', () => {
    expect(parseApkInfo({ ...valid, file: '../index.html' })).toBeNull();
    expect(parseApkInfo({ ...valid, file: 'https://evil.test/a.apk' })).toBeNull();
    expect(parseApkInfo({ ...valid, file: 'ott-chat-1.0.3.zip' })).toBeNull();
  });

  it('refuses a malformed digest, size, version code or date', () => {
    expect(parseApkInfo({ ...valid, sha256: 'abc' })).toBeNull();
    expect(parseApkInfo({ ...valid, certSha256: undefined })).toBeNull();
    expect(parseApkInfo({ ...valid, sizeBytes: 0 })).toBeNull();
    expect(parseApkInfo({ ...valid, versionCode: 0 })).toBeNull();
    expect(parseApkInfo({ ...valid, builtAt: 'yesterday' })).toBeNull();
  });
});

describe('formatBytes', () => {
  const fmt = (n: number) => String(n);
  it('prints decimal megabytes and kilobytes', () => {
    expect(formatBytes(24_300_000, fmt)).toBe('24.3 MB');
    expect(formatBytes(512_000, fmt)).toBe('512 KB');
  });
});

describe('detectPlatform', () => {
  it('tells Android, iOS (incl. iPadOS posing as a Mac) and desktop apart', () => {
    expect(detectPlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126 Mobile')).toBe('android');
    expect(detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Safari')).toBe('ios');
    expect(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 5)).toBe('ios');
    expect(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome', 0)).toBe('desktop');
    expect(detectPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome')).toBe('desktop');
  });
});

describe('isInAppBrowser', () => {
  it('spots Zalo and Facebook embedded browsers, not Chrome', () => {
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile Safari Zalo/1.0')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 13; wv) [FB_IAB/FB4A;FBAV/450.0]')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126 Mobile Safari/537.36')).toBe(
      false,
    );
  });
});
