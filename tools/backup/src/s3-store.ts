import { CopyObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { BackupStore } from '@backup/dump';

/** S3 with SSE-S3 stated on every write, so a bucket default changed later cannot weaken a backup. */
export function s3Store(bucket: string, client: S3Client = new S3Client({})): BackupStore {
  return {
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          ServerSideEncryption: 'AES256',
        }),
      );
    },
    async copy(fromKey, toKey) {
      await client.send(
        new CopyObjectCommand({
          Bucket: bucket,
          Key: toKey,
          // Keys are ASCII [a-z0-9._/-] by construction (naming.ts), so no URL-encoding is needed.
          CopySource: `${bucket}/${fromKey}`,
          ServerSideEncryption: 'AES256',
        }),
      );
    },
  };
}
