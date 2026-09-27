import { describe, expect, it } from 'vitest';
import { createGroupAvatar } from '@chat/domain/group-avatar.js';

describe('createGroupAvatar', () => {
  it('accepts an https URL', () => {
    const result = createGroupAvatar('https://cdn.example.com/g.png');
    expect(result.ok && result.value.url).toBe('https://cdn.example.com/g.png');
  });

  it('accepts null, which clears it', () => {
    const result = createGroupAvatar(null);
    expect(result.ok && result.value.url).toBeNull();
  });

  it.each(['', 'not a url', 'javascript:alert(1)', 'ftp://example.com/a.png'])('rejects %j', (input) => {
    expect(createGroupAvatar(input).ok).toBe(false);
  });
});
