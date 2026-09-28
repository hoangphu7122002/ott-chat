import { NotFound, S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import { createPublicObjectStore } from '@ott/platform/storage';

/** A real client with dummy credentials: presigning is local crypto and never touches the network. */
const client = (): S3Client =>
  new S3Client({ region: 'ap-southeast-1', credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });

const config = { bucket: 'ott-media', publicBaseUrl: 'https://d123.cloudfront.net/' };

const decodePolicy = (fields: Record<string, string>): { conditions: unknown[] } => {
  const policy = fields['Policy'];
  if (policy === undefined) throw new Error('no Policy field');
  return JSON.parse(Buffer.from(policy, 'base64').toString('utf8')) as { conditions: unknown[] };
};

describe('createPublicObjectStore', () => {
  it('presigns exactly the key, with a size cap and a pinned content type', async () => {
    const store = createPublicObjectStore(client(), config);
    const result = await store.presignUpload('avatars/users/u/f.webp', 'image/webp', 524288, 300);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.fields['key']).toBe('avatars/users/u/f.webp');
    expect(result.value.fields['Content-Type']).toBe('image/webp');
    const { conditions } = decodePolicy(result.value.fields);
    expect(conditions).toContainEqual(['content-length-range', 1, 524288]);
    expect(conditions).toContainEqual(['eq', '$Content-Type', 'image/webp']);
    expect(conditions).toContainEqual({ key: 'avatars/users/u/f.webp' });
  });

  it('answers null, not an error, when no object is there', async () => {
    const s3 = client();
    vi.spyOn(s3, 'send').mockImplementation(async () => {
      throw new NotFound({ message: 'not found', $metadata: { httpStatusCode: 404 } });
    });
    const result = await createPublicObjectStore(s3, config).head('avatars/users/u/f.webp');
    expect(result).toEqual({ ok: true, value: null });
  });

  it('reports what S3 holds', async () => {
    const s3 = client();
    vi.spyOn(s3, 'send').mockImplementation(async () => ({ ContentType: 'image/webp', ContentLength: 42 }));
    const result = await createPublicObjectStore(s3, config).head('k');
    expect(result).toEqual({ ok: true, value: { contentType: 'image/webp', sizeBytes: 42 } });
  });

  it('maps any other failure to INTERNAL instead of throwing', async () => {
    const s3 = client();
    vi.spyOn(s3, 'send').mockImplementation(async () => {
      throw new Error('boom');
    });
    const result = await createPublicObjectStore(s3, config).head('k');
    expect(!result.ok && result.error.code).toBe('INTERNAL');
  });

  it('joins the public base URL and the key with exactly one slash', () => {
    expect(createPublicObjectStore(client(), config).publicUrl('avatars/users/u/f.webp')).toBe(
      'https://d123.cloudfront.net/avatars/users/u/f.webp',
    );
  });
});
