import { describe, expect, it } from 'vitest';
import { readAppBuild } from './appBuild';

describe('readAppBuild', () => {
  it('is null in a plain web build, which stamps nothing', () => {
    expect(readAppBuild({})).toBeNull();
  });
  it('reads the stamp the mobile build adds', () => {
    expect(readAppBuild({ VITE_APP_VERSION: '1.0.3', VITE_APP_BUILT_AT: '2026-11-19T10:00:00Z' })).toEqual({
      version: '1.0.3',
      builtAt: '2026-11-19T10:00:00Z',
    });
  });
  it('ignores a half-written or unparseable stamp', () => {
    expect(readAppBuild({ VITE_APP_VERSION: '1.0.3' })).toBeNull();
    expect(readAppBuild({ VITE_APP_VERSION: '1.0.3', VITE_APP_BUILT_AT: 'soon' })).toBeNull();
  });
});
