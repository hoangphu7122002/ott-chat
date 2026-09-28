import { describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import type { TokenStorage } from '@web/modules/auth/services/tokenStorage';
import { apiCall, createHttpClient } from './httpClient';

class MemoryTokenStorage implements TokenStorage {
  constructor(public token: string | null) {}
  get = () => Promise.resolve(this.token);
  set = (token: string) => {
    this.token = token;
    return Promise.resolve();
  };
  clear = () => {
    this.token = null;
    return Promise.resolve();
  };
}

/** A fake transport: 401 unless the request carries `Bearer <valid>`. */
function adapterAccepting(valid: string, seen: string[]): AxiosAdapter {
  return (config: InternalAxiosRequestConfig) => {
    const auth = String(config.headers.Authorization ?? '');
    seen.push(auth);
    const ok = auth === `Bearer ${valid}`;
    const response = {
      data: ok ? { hello: 'world' } : { error: { code: 'UNAUTHORISED', message: 'token expired' } },
      status: ok ? 200 : 401,
      statusText: '',
      headers: {},
      config,
    };
    if (ok) return Promise.resolve(response);
    return Promise.reject(Object.assign(new Error('401'), { isAxiosError: true, config, response }));
  };
}

describe('httpClient — token refresh (FR-1.8, UC-01 3a)', () => {
  it('on a 401 refreshes the token, stores it, and retries the request once', async () => {
    const storage = new MemoryTokenStorage('expired');
    const refresh = vi.fn(() => Promise.resolve('fresh'));
    const seen: string[] = [];
    const client = createHttpClient(storage, refresh);
    client.defaults.adapter = adapterAccepting('fresh', seen);

    const result = await apiCall(() => client.get<{ hello: string }>('/me'));

    expect(result).toEqual({ ok: true, value: { hello: 'world' } });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(storage.token).toBe('fresh');
    expect(seen).toEqual(['Bearer expired', 'Bearer fresh']);
  });

  it('surfaces the 401 when the session cannot be refreshed', async () => {
    const client = createHttpClient(new MemoryTokenStorage('expired'), () => Promise.resolve(null));
    client.defaults.adapter = adapterAccepting('fresh', []);

    const result = await apiCall(() => client.get('/me'));

    expect(result).toEqual({
      ok: false,
      error: { code: 'UNAUTHORISED', message: 'token expired', status: 401 },
    });
  });

  it('does not loop: a 401 after the refresh is final', async () => {
    const refresh = vi.fn(() => Promise.resolve('still-bad'));
    const seen: string[] = [];
    const client = createHttpClient(new MemoryTokenStorage('expired'), refresh);
    client.defaults.adapter = adapterAccepting('fresh', seen);

    const result = await apiCall(() => client.get('/me'));

    expect(result.ok).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(2);
  });

  it('shares one refresh between concurrent 401s', async () => {
    const refresh = vi.fn(() => Promise.resolve('fresh'));
    const client = createHttpClient(new MemoryTokenStorage('expired'), refresh);
    client.defaults.adapter = adapterAccepting('fresh', []);

    const results = await Promise.all([apiCall(() => client.get('/a')), apiCall(() => client.get('/b'))]);

    expect(results.every((r) => r.ok)).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
