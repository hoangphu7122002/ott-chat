import { describe, expect, it } from 'vitest';
import { createParameterReader } from '@ott/platform/ssm';

const fakeClient = (answers: Record<string, string | Error>) => {
  const calls: { Name: string; WithDecryption: boolean | undefined }[] = [];
  return {
    calls,
    send: async (command: { input: { Name: string; WithDecryption?: boolean } }) => {
      calls.push({ Name: command.input.Name, WithDecryption: command.input.WithDecryption });
      const answer = answers[command.input.Name];
      if (answer === undefined)
        throw Object.assign(new Error('nope secret-value'), { name: 'ParameterNotFound' });
      if (answer instanceof Error) throw answer;
      return { Parameter: { Value: answer } };
    },
  };
};

describe('createParameterReader', () => {
  it('reads decrypted, and a second read inside the ttl does not call SSM', async () => {
    let t = 0;
    const client = fakeClient({ '/p/a': 'va' });
    const read = createParameterReader(client as never, { ttlMs: 1000, now: () => t });
    expect(await read('/p/a')).toBe('va');
    t = 999;
    expect(await read('/p/a')).toBe('va');
    expect(client.calls).toEqual([{ Name: '/p/a', WithDecryption: true }]);
  });

  it('asks again once the ttl has passed', async () => {
    let t = 0;
    const client = fakeClient({ '/p/a': 'va' });
    const read = createParameterReader(client as never, { ttlMs: 1000, now: () => t });
    await read('/p/a');
    t = 1000;
    await read('/p/a');
    expect(client.calls).toHaveLength(2);
  });

  it('shares one call between concurrent readers of one name', async () => {
    const client = fakeClient({ '/p/a': 'va' });
    const read = createParameterReader(client as never);
    await Promise.all([read('/p/a'), read('/p/a')]);
    expect(client.calls).toHaveLength(1);
  });

  it('rejects with the name and the error class only, and does not cache the failure', async () => {
    const client = fakeClient({});
    const read = createParameterReader(client as never);
    const failure = (await read('/p/missing').catch((e: unknown) => e)) as Error;
    expect(failure.message).toBe('ssm parameter /p/missing unreadable: ParameterNotFound');
    expect(failure.message).not.toContain('secret-value');
    await read('/p/missing').catch(() => undefined);
    expect(client.calls).toHaveLength(2);
  });

  it('treats an empty value as unreadable', async () => {
    const read = createParameterReader(fakeClient({ '/p/a': '' }) as never);
    await expect(read('/p/a')).rejects.toThrow('unreadable');
  });
});
