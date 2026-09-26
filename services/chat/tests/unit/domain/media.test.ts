import { describe, expect, it } from 'vitest';
import { validateAttachment } from '@chat/domain/media.js';

const IMAGE_LIMIT = { maxSizeBytes: 10 * 1024 * 1024, allowedContentTypes: ['image/png', 'image/jpeg'] };

describe('validateAttachment', () => {
  it('accepts a text message with a body and no attachment', () => {
    const result = validateAttachment({ value: 'text' }, 'hello', undefined, undefined);
    expect(result.ok).toBe(true);
  });

  it('refuses a text message that carries an attachment', () => {
    const result = validateAttachment(
      { value: 'text' },
      'hello',
      { contentType: 'image/png', sizeBytes: 10 },
      undefined,
    );
    expect(result.ok).toBe(false);
  });

  it('refuses an image message with no attachment', () => {
    const result = validateAttachment({ value: 'image' }, '', undefined, IMAGE_LIMIT);
    expect(result.ok).toBe(false);
  });

  it('refuses an image message that also carries a body', () => {
    const result = validateAttachment(
      { value: 'image' },
      'a caption nobody asked for',
      { contentType: 'image/png', sizeBytes: 10 },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(false);
  });

  it('accepts an image message with an empty body and an attachment within the limit', () => {
    const result = validateAttachment(
      { value: 'image' },
      '',
      { contentType: 'image/png', sizeBytes: 10 },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(true);
  });

  it('refuses a content type not on the kind\'s allow-list — e.g. a video claiming to be an image', () => {
    const result = validateAttachment(
      { value: 'image' },
      '',
      { contentType: 'video/mp4', sizeBytes: 10 },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(false);
  });

  it('refuses an attachment over the kind\'s size limit', () => {
    const result = validateAttachment(
      { value: 'image' },
      '',
      { contentType: 'image/png', sizeBytes: IMAGE_LIMIT.maxSizeBytes + 1 },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(false);
  });

  it('accepts an attachment exactly at the size limit', () => {
    const result = validateAttachment(
      { value: 'image' },
      '',
      { contentType: 'image/png', sizeBytes: IMAGE_LIMIT.maxSizeBytes },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(true);
  });

  it('refuses when no limit is known for the kind, rather than passing the attachment through', () => {
    const result = validateAttachment(
      { value: 'video' },
      '',
      { contentType: 'video/mp4', sizeBytes: 10 },
      undefined,
    );
    expect(result.ok).toBe(false);
  });
});
