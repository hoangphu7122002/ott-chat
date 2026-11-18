import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';

/**
 * Removes every object under a key prefix. No business meaning — which prefix
 * belongs to whom is the caller's domain rule, never this module's.
 *
 * `deleteByPrefix` is idempotent: a prefix with nothing under it succeeds with
 * 0. It lists and deletes in pages until the listing is empty, so a prefix
 * larger than one page is still cleared in one call. Never throws.
 */
export interface ObjectPurger {
  deleteByPrefix(prefix: string): Promise<Result<number, AppError>>;
}

export interface ObjectPurgerConfig {
  readonly bucket: string;
  /** LocalStack only. A deployment passes nothing and gets the regional endpoint. */
  readonly endpoint?: string;
}

const PAGE = 1000;

/** Takes the client as an argument, so an integration test can point it at LocalStack. */
export const createObjectPurger = (s3: S3Client, bucket: string): ObjectPurger => ({
  async deleteByPrefix(prefix) {
    // An empty prefix would empty the bucket. Refuse rather than trust every caller.
    if (prefix.length === 0 || !prefix.endsWith('/')) {
      return err(appError(ErrorCode.Invalid, 'deleteByPrefix needs a non-empty prefix ending in "/"'));
    }
    try {
      let removed = 0;
      for (;;) {
        // No continuation token: what was just deleted is gone from the next listing.
        const page = await s3.send(
          new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, MaxKeys: PAGE }),
        );
        const keys = (page.Contents ?? []).flatMap((object) =>
          object.Key === undefined ? [] : [{ Key: object.Key }],
        );
        if (keys.length === 0) return ok(removed);
        const result = await s3.send(
          new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys, Quiet: true } }),
        );
        if ((result.Errors ?? []).length > 0) {
          const first = result.Errors?.[0];
          return err(
            appError(ErrorCode.Internal, `deleteByPrefix: ${first?.Code ?? 'error'} on ${first?.Key ?? '?'}`),
          );
        }
        removed += keys.length;
      }
    } catch (error) {
      const name = error instanceof Error ? error.name : undefined;
      const message = error instanceof Error ? error.message : 'unknown storage error';
      return err(
        appError(
          ErrorCode.Internal,
          `deleteByPrefix: ${message}`,
          name === undefined ? undefined : { errorName: name },
        ),
      );
    }
  },
});

export const createObjectPurgerFromConfig = (config: ObjectPurgerConfig): ObjectPurger =>
  createObjectPurger(
    new S3Client(
      config.endpoint === undefined
        ? {}
        : {
            endpoint: config.endpoint,
            region: 'ap-southeast-1',
            forcePathStyle: true,
            credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
          },
    ),
    config.bucket,
  );
