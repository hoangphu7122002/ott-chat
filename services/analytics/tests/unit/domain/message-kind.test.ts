import { describe, expect, it } from 'vitest';
import { contentCountColumnFor } from '@analytics/domain/message-kind.js';

describe('contentCountColumnFor', () => {
  it.each([
    ['text', 'textCount'],
    ['image', 'imageCount'],
    ['video', 'videoCount'],
    ['document', 'documentCount'],
    ['audio', 'audioCount'],
    ['poll', 'pollCount'],
  ] as const)('maps %s to %s (FR-6.3 — distribution by content type)', (kind, column) => {
    expect(contentCountColumnFor(kind)).toBe(column);
  });
});
