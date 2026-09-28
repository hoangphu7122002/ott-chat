import { describe, expect, it } from 'vitest';
import { en } from './en';
import { vi } from './vi';

/**
 * `vi.ts` is typed `Record<MessageKey, string>`, so a missing or extra key is
 * already a **compile** error and no test needs to assert it. What the type
 * cannot see is what is *inside* the strings — these are the checks that catch
 * a translation that type-checks and is still wrong.
 */
const PLACEHOLDER = /\{(\w+)\}/g;

const placeholdersOf = (value: string): string[] =>
  [...value.matchAll(PLACEHOLDER)].map((match) => match[1] ?? '').sort();

describe('the Vietnamese catalogue', () => {
  it('uses exactly the placeholders its English counterpart does', () => {
    // A dropped `{name}` renders a sentence with a hole in it, and an invented
    // one renders a literal `{name}` on screen. Neither is a type error.
    const wrong = Object.keys(en).filter(
      (key) =>
        placeholdersOf(vi[key as keyof typeof en]).join(',') !==
        placeholdersOf(en[key as keyof typeof en]).join(','),
    );
    expect(wrong).toEqual([]);
  });

  it('has no empty string', () => {
    const empty = Object.entries(vi)
      .filter(([, value]) => value.trim() === '')
      .map(([key]) => key);
    expect(empty).toEqual([]);
  });
});

describe('both catalogues', () => {
  it('pair every _one with an _other', () => {
    const keys = Object.keys(en);
    const halves = keys.filter((key) => key.endsWith('_one') || key.endsWith('_other'));
    const orphans = halves.filter((key) => {
      const twin = key.endsWith('_one')
        ? `${key.slice(0, -'_one'.length)}_other`
        : `${key.slice(0, -'_other'.length)}_one`;
      return !keys.includes(twin);
    });
    expect(orphans).toEqual([]);
  });
});
