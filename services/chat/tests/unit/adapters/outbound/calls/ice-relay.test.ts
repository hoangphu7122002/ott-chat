import { describe, expect, it, vi } from 'vitest';
import { getIceServers } from '@chat/application/get-ice-servers.js';
import {
  createCloudflareRelay,
  createIceRelayFromEnv,
  parseCloudflareServers,
  type FetchLike,
} from '@chat/adapters/outbound/calls/ice-relay.js';

const cloudflareAnswer = {
  iceServers: {
    urls: [
      'stun:stun.cloudflare.com:3478',
      'turn:turn.cloudflare.com:3478?transport=udp',
      'turns:turn.cloudflare.com:443?transport=tcp',
    ],
    username: 'u-1',
    credential: 'c-1',
  },
};

const okFetch =
  (body: unknown, calls: { url: string; init: Parameters<FetchLike>[1] }[] = []): FetchLike =>
  async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => body };
  };

describe('createIceRelayFromEnv (FR-14.3)', () => {
  it('is no relay when nothing is configured', async () => {
    const result = await createIceRelayFromEnv({}).mint('an');
    expect(result).toEqual({ ok: true, value: null });
  });

  it('is the static relay when the three CALL_TURN_* variables are set', async () => {
    const relay = createIceRelayFromEnv({
      CALL_TURN_URLS: 'turn:a.example:3478, turns:a.example:443',
      CALL_TURN_USERNAME: 'u',
      CALL_TURN_CREDENTIAL: 'c',
    });
    const result = await relay.mint('an');
    expect(result.ok && result.value?.servers).toEqual([
      { urls: ['turn:a.example:3478', 'turns:a.example:443'], username: 'u', credential: 'c' },
    ]);
  });

  it('a half-configured static relay is no relay, not a broken one', async () => {
    const result = await createIceRelayFromEnv({ CALL_TURN_URLS: 'turn:a.example:3478' }).mint('an');
    expect(result).toEqual({ ok: true, value: null });
  });

  it('Cloudflare wins when both are set, and the ttl is configurable but never under a minute', async () => {
    const calls: { url: string; init: Parameters<FetchLike>[1] }[] = [];
    const relay = createIceRelayFromEnv(
      {
        CALL_CF_TURN_KEY_ID: 'key-1',
        CALL_CF_TURN_API_TOKEN: 'token-1',
        CALL_TURN_URLS: 'turn:a.example:3478',
        CALL_TURN_USERNAME: 'u',
        CALL_TURN_CREDENTIAL: 'c',
        CALL_TURN_TTL_SEC: '600',
      },
      okFetch(cloudflareAnswer, calls),
    );
    const result = await relay.mint('an');
    expect(calls[0]?.url).toBe('https://rtc.live.cloudflare.com/v1/turn/keys/key-1/credentials/generate');
    expect(calls[0]?.init.headers['Authorization']).toBe('Bearer token-1');
    expect(JSON.parse(calls[0]?.init.body ?? '{}')).toEqual({ ttl: 600 });
    expect(result.ok && result.value?.ttlSec).toBe(600);
  });
});

describe('createCloudflareRelay', () => {
  it("keeps only the turn(s): URLs — STUN is the use case's own", async () => {
    const result = await createCloudflareRelay({ keyId: 'k', apiToken: 't' }, okFetch(cloudflareAnswer)).mint(
      'an',
    );
    expect(result.ok && result.value?.servers).toEqual([
      {
        urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'],
        username: 'u-1',
        credential: 'c-1',
      },
    ]);
  });

  it('is an error — never a throw, never the token in the message — when the vendor refuses', async () => {
    const refused: FetchLike = async () => ({ ok: false, status: 401, json: async () => ({}) });
    const result = await createCloudflareRelay({ keyId: 'k', apiToken: 'super-secret' }, refused).mint('an');
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('super-secret');
  });

  it('is an error when the network fails', async () => {
    const down: FetchLike = async () => {
      throw new Error('ECONNRESET super-secret');
    };
    const result = await createCloudflareRelay({ keyId: 'k', apiToken: 'super-secret' }, down).mint('an');
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('super-secret');
  });
});

describe('parseCloudflareServers', () => {
  it('reads both the object and the array answer shapes', () => {
    const entry = { urls: ['turn:t:3478'], username: 'u', credential: 'c' };
    expect(parseCloudflareServers({ iceServers: entry })).toHaveLength(1);
    expect(parseCloudflareServers({ iceServers: [entry] })).toHaveLength(1);
  });

  it('is null for anything else', () => {
    expect(parseCloudflareServers(null)).toBeNull();
    expect(parseCloudflareServers({})).toBeNull();
    expect(parseCloudflareServers({ iceServers: { urls: ['turn:t'], username: 1 } })).toBeNull();
    expect(parseCloudflareServers({ iceServers: { urls: ['stun:s:3478'] } })).toBeNull();
  });
});

describe('Cloudflare credentials from SSM (4 KB environment limit, D-153)', () => {
  const PREFIX = '/ott-chat/dev';
  const params: Record<string, string> = {
    [`${PREFIX}/calls-cf-turn-key-id`]: 'ssm-key',
    [`${PREFIX}/calls-cf-turn-api-token`]: 'ssm-super-secret-token',
  };
  const fakeSsm = (values: Record<string, string> = params) => {
    const reads: string[] = [];
    const read = async (name: string): Promise<string> => {
      reads.push(name);
      const value = values[name];
      if (value === undefined)
        throw Object.assign(new Error(`${name} ${JSON.stringify(values)}`), { name: 'ParameterNotFound' });
      return value;
    };
    return { reads, read };
  };

  it('mints with the key id and token read from the two parameters under the prefix', async () => {
    const ssm = fakeSsm();
    const calls: { url: string; init: Parameters<FetchLike>[1] }[] = [];
    const relay = createIceRelayFromEnv(
      { CALL_CF_TURN_SSM_PREFIX: PREFIX, CALL_TURN_TTL_SEC: '600' },
      okFetch(cloudflareAnswer, calls),
      ssm.read,
    );
    const result = await relay.mint('an');
    expect(ssm.reads.sort()).toEqual(Object.keys(params).sort());
    expect(calls[0]?.url).toBe('https://rtc.live.cloudflare.com/v1/turn/keys/ssm-key/credentials/generate');
    expect(calls[0]?.init.headers['Authorization']).toBe('Bearer ssm-super-secret-token');
    expect(result.ok && result.value?.ttlSec).toBe(600);
  });

  it('a trailing slash on the prefix does not double it', async () => {
    const ssm = fakeSsm();
    await createIceRelayFromEnv(
      { CALL_CF_TURN_SSM_PREFIX: `${PREFIX}/` },
      okFetch(cloudflareAnswer),
      ssm.read,
    ).mint('an');
    expect(ssm.reads).toContain(`${PREFIX}/calls-cf-turn-key-id`);
  });

  it('the environment wins: with both variables set SSM is never read', async () => {
    const ssm = fakeSsm();
    const relay = createIceRelayFromEnv(
      {
        CALL_CF_TURN_KEY_ID: 'env-key',
        CALL_CF_TURN_API_TOKEN: 'env-token',
        CALL_CF_TURN_SSM_PREFIX: PREFIX,
      },
      okFetch(cloudflareAnswer),
      ssm.read,
    );
    const result = await relay.mint('an');
    expect(result.ok && result.value).not.toBeNull();
    expect(ssm.reads).toEqual([]);
  });

  it('without a reader the prefix is ignored: no relay, so `make dev` needs no SSM', async () => {
    const result = await createIceRelayFromEnv({ CALL_CF_TURN_SSM_PREFIX: PREFIX }).mint('an');
    expect(result).toEqual({ ok: true, value: null });
  });

  it('a failed read is an error — never a throw, never a value or the vendor call', async () => {
    const calls: { url: string; init: Parameters<FetchLike>[1] }[] = [];
    const relay = createIceRelayFromEnv(
      { CALL_CF_TURN_SSM_PREFIX: PREFIX },
      okFetch(cloudflareAnswer, calls),
      fakeSsm({ [`${PREFIX}/calls-cf-turn-key-id`]: 'ssm-key' }).read,
    );
    const result = await relay.mint('an');
    expect(result.ok).toBe(false);
    expect(calls).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('ssm-key');
  });

  it('degrades to STUN and warns without the values when SSM fails (getIceServers)', async () => {
    const warn = vi.fn<(message: string) => void>();
    const relay = createIceRelayFromEnv(
      { CALL_CF_TURN_SSM_PREFIX: PREFIX },
      okFetch(cloudflareAnswer),
      fakeSsm({ [`${PREFIX}/calls-cf-turn-key-id`]: 'ssm-key', other: 'x' }).read,
    );
    const result = await getIceServers({ relay, warn }, { userId: 'an' });
    expect(result.ok && result.value.iceServers).toHaveLength(1);
    expect(result.ok && result.value.ttlSec).toBe(0);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain('ParameterNotFound');
    expect(warn.mock.calls[0]?.[0]).not.toContain('ssm-key');
  });

  it('logs neither value on success or on a refused mint', async () => {
    const warn = vi.fn<(message: string) => void>();
    const refused: FetchLike = async () => ({ ok: false, status: 401, json: async () => ({}) });
    const relay = createIceRelayFromEnv({ CALL_CF_TURN_SSM_PREFIX: PREFIX }, refused, fakeSsm().read);
    await getIceServers({ relay, warn }, { userId: 'an' });
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('401');
    expect(logged).not.toContain('ssm-super-secret-token');
    expect(logged).not.toContain('ssm-key');
  });
});
