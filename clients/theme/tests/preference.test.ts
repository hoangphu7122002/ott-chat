// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/theme
import { describe, expect, it } from 'vitest';
import {
  applyDensity,
  applyTheme,
  parseDensity,
  parseTheme,
  readDensity,
  readTheme,
  resolveTheme,
  writeDensity,
  writeTheme,
} from '@uitheme/preference';
import type { RootLike, StorageLike } from '@uitheme/preference';

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

/** `localStorage` in a private window: every touch throws. */
const blockedStorage: StorageLike = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
  removeItem: () => {
    throw new Error('SecurityError');
  },
};

function fakeRoot(): RootLike & { attributes: Map<string, string> } {
  const attributes = new Map<string, string>();
  return {
    attributes,
    setAttribute: (name, value) => void attributes.set(name, value),
    removeAttribute: (name) => void attributes.delete(name),
  };
}

describe('theme preference', () => {
  it('reads anything unknown as "follow the system"', () => {
    expect(parseTheme(null)).toBe('system');
    expect(parseTheme('')).toBe('system');
    expect(parseTheme('sepia')).toBe('system');
    expect(parseTheme('dark')).toBe('dark');
    expect(parseTheme('light')).toBe('light');
  });

  it('round-trips light and dark through storage, and stores "system" as nothing', () => {
    const storage = memoryStorage();
    writeTheme(storage, 'dark');
    expect(readTheme(storage)).toBe('dark');
    writeTheme(storage, 'light');
    expect(readTheme(storage)).toBe('light');
    writeTheme(storage, 'system');
    expect(storage.data.size).toBe(0);
    expect(readTheme(storage)).toBe('system');
  });

  it('survives blocked storage: reads the default, and a failed write does not throw', () => {
    expect(readTheme(blockedStorage)).toBe('system');
    expect(readDensity(blockedStorage)).toBe('comfy');
    expect(() => writeTheme(blockedStorage, 'dark')).not.toThrow();
    expect(() => writeDensity(blockedStorage, 'compact')).not.toThrow();
    expect(readTheme(undefined)).toBe('system');
  });

  it('applies light and dark as the attribute, and system as no attribute', () => {
    const root = fakeRoot();
    applyTheme(root, 'dark');
    expect(root.attributes.get('data-theme')).toBe('dark');
    applyTheme(root, 'light');
    expect(root.attributes.get('data-theme')).toBe('light');
    applyTheme(root, 'system');
    expect(root.attributes.has('data-theme')).toBe(false);
  });

  it('resolves system against the OS, and an explicit choice against nothing', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

describe('density preference', () => {
  it('defaults to comfy and round-trips compact', () => {
    expect(parseDensity(null)).toBe('comfy');
    expect(parseDensity('huge')).toBe('comfy');
    const storage = memoryStorage();
    writeDensity(storage, 'compact');
    expect(readDensity(storage)).toBe('compact');
    writeDensity(storage, 'comfy');
    expect(storage.data.size).toBe(0);
  });

  it('applies compact as the attribute and comfy as none', () => {
    const root = fakeRoot();
    applyDensity(root, 'compact');
    expect(root.attributes.get('data-density')).toBe('compact');
    applyDensity(root, 'comfy');
    expect(root.attributes.has('data-density')).toBe(false);
  });
});
