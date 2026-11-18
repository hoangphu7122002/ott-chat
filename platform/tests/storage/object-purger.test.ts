import { describe, expect, it } from 'vitest';
import { DeleteObjectsCommand, ListObjectsV2Command, type S3Client } from '@aws-sdk/client-s3';
import { createObjectPurger } from '@platform/storage/object-purger.js';

/** A bucket in memory that answers just the two commands the purger sends. */
const fakeS3 = (initial: string[], pageSize = 1000) => {
  const keys = new Set(initial);
  const calls: string[] = [];
  const client = {
    send: async (command: unknown) => {
      if (command instanceof ListObjectsV2Command) {
        const prefix = command.input.Prefix ?? '';
        calls.push(`list ${prefix}`);
        const page = [...keys].filter((k) => k.startsWith(prefix)).slice(0, pageSize);
        return { Contents: page.map((Key) => ({ Key })) };
      }
      if (command instanceof DeleteObjectsCommand) {
        for (const object of command.input.Delete?.Objects ?? []) if (object.Key) keys.delete(object.Key);
        calls.push('delete');
        return { Errors: [] };
      }
      throw new Error('unexpected command');
    },
  } as unknown as S3Client;
  return { client, keys, calls };
};

describe('createObjectPurger', () => {
  it('removes everything under the prefix and nothing beside it', async () => {
    const { client, keys } = fakeS3(['uploads/u1/a', 'uploads/u1/b', 'uploads/u10/c', 'avatars/users/u1/p']);

    const result = await createObjectPurger(client, 'bucket').deleteByPrefix('uploads/u1/');

    expect(result).toEqual({ ok: true, value: 2 });
    expect([...keys].sort()).toEqual(['avatars/users/u1/p', 'uploads/u10/c']);
  });

  it('keeps going until the listing is empty, so a prefix bigger than one page is still cleared', async () => {
    const many = Array.from({ length: 5 }, (_, i) => `uploads/u1/${i}`);
    const { client, keys } = fakeS3(many, 2);

    const result = await createObjectPurger(client, 'bucket').deleteByPrefix('uploads/u1/');

    expect(result).toEqual({ ok: true, value: 5 });
    expect(keys.size).toBe(0);
  });

  it('is idempotent: a prefix with nothing under it succeeds with 0 and deletes nothing', async () => {
    const { client, calls } = fakeS3(['uploads/other/a']);

    const result = await createObjectPurger(client, 'bucket').deleteByPrefix('uploads/u1/');

    expect(result).toEqual({ ok: true, value: 0 });
    expect(calls).not.toContain('delete');
  });

  it.each(['', 'uploads/u1'])('refuses %j rather than risk emptying the bucket', async (prefix) => {
    const { client, keys } = fakeS3(['uploads/u1/a']);

    const result = await createObjectPurger(client, 'bucket').deleteByPrefix(prefix);

    expect(result.ok).toBe(false);
    expect(keys.size).toBe(1);
  });

  it('an S3 failure is an error result, never a throw', async () => {
    const client = {
      send: async () => {
        throw new Error('AccessDenied');
      },
    } as unknown as S3Client;

    const result = await createObjectPurger(client, 'bucket').deleteByPrefix('uploads/u1/');

    expect(result.ok).toBe(false);
  });
});
