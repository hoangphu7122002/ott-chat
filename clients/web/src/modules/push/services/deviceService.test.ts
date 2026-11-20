// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push
import { describe, expect, it, vi } from 'vitest';
import { createDeviceService } from '@web/modules/push/services/deviceService';

describe('createDeviceService (FR-8.5)', () => {
  it('registers by POST /devices with the request as the body', async () => {
    const post = vi.fn(async () => ({ data: { registered: true } }));
    const service = createDeviceService({ post, delete: vi.fn() } as never);

    const result = await service.register({ token: 'tok', platform: 'android', appVersion: '2' });

    expect(result).toEqual({ ok: true, value: { registered: true } });
    expect(post).toHaveBeenCalledWith('/devices', { token: 'tok', platform: 'android', appVersion: '2' });
  });

  it('retires by DELETE /devices/{token}, with the colon of an FCM token encoded', async () => {
    const del = vi.fn(async () => ({ data: undefined }));
    const service = createDeviceService({ post: vi.fn(), delete: del } as never);

    await service.unregister('abc:APA91b-x_y');

    expect(del).toHaveBeenCalledWith('/devices/abc%3AAPA91b-x_y');
  });
});
