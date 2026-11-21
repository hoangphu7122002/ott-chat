// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push
import { describe, expect, it, vi } from 'vitest';
import { createPreferencesService } from '@web/modules/push/services/preferencesService';

const prefs = { message: true, mention: true, social: true, reaction: false, hideContent: false };

describe('createPreferencesService (FR-8.7)', () => {
  it('reads by GET /notification-preferences', async () => {
    const get = vi.fn(async () => ({ data: prefs }));
    const service = createPreferencesService({ get, put: vi.fn() } as never);

    expect(await service.get()).toEqual({ ok: true, value: prefs });
    expect(get).toHaveBeenCalledWith('/notification-preferences');
  });

  it('saves by PUT with only the changed fields as the body', async () => {
    const put = vi.fn(async () => ({ data: { ...prefs, reaction: true } }));
    const service = createPreferencesService({ get: vi.fn(), put } as never);

    const result = await service.update({ reaction: true });

    expect(result).toEqual({ ok: true, value: { ...prefs, reaction: true } });
    expect(put).toHaveBeenCalledWith('/notification-preferences', { reaction: true });
  });
});
