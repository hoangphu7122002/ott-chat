import { describe, expect, it } from 'vitest';
import { AVATAR_INPUT_MAX_BYTES, AVATAR_INPUT_TYPES } from '@web/shared/upload/avatarImage';
import { avatarRulesText } from './avatarRules';

describe('avatarRulesText', () => {
  it('names every accepted type, in the order the picker accepts them', () => {
    expect(avatarRulesText(AVATAR_INPUT_TYPES, AVATAR_INPUT_MAX_BYTES).types).toBe('JPEG, PNG, WebP, GIF');
  });

  it('states the real input cap in whole megabytes', () => {
    expect(avatarRulesText(AVATAR_INPUT_TYPES, AVATAR_INPUT_MAX_BYTES).size).toBe('20');
  });

  it('rounds down, so the sentence never promises a file the cap would refuse', () => {
    expect(avatarRulesText([], 20 * 1024 * 1024 + 1).size).toBe('20');
    expect(avatarRulesText([], 20 * 1024 * 1024 - 1).size).toBe('19');
  });

  it('falls back to the upper-cased subtype for a type it has no label for', () => {
    expect(avatarRulesText(['image/avif'], 1).types).toBe('AVIF');
  });
});
