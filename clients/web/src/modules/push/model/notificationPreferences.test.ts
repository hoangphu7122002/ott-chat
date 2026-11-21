// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push
import { describe, expect, it } from 'vitest';
import {
  applyPreferencesPatch,
  NOTIFICATION_TYPE_ROWS,
} from '@web/modules/push/model/notificationPreferences';
import { en, vi } from '@web/shared/i18n';

const current = { message: true, mention: true, social: true, reaction: false, hideContent: false };

describe('applyPreferencesPatch (FR-8.7)', () => {
  it('changes what the patch names and keeps the rest', () => {
    expect(applyPreferencesPatch(current, { reaction: true })).toEqual({ ...current, reaction: true });
    expect(applyPreferencesPatch(current, { message: false, hideContent: true })).toEqual({
      ...current,
      message: false,
      hideContent: true,
    });
  });
});

describe('NOTIFICATION_TYPE_ROWS', () => {
  it('draws the four types the server knows, in order, each with words in both languages', () => {
    expect(NOTIFICATION_TYPE_ROWS.map((r) => r.key)).toEqual(['message', 'mention', 'social', 'reaction']);
    for (const row of NOTIFICATION_TYPE_ROWS) {
      for (const catalogue of [en, vi]) {
        expect(catalogue[row.label]).toBeTruthy();
        expect(catalogue[row.hint]).toBeTruthy();
      }
    }
  });
});
