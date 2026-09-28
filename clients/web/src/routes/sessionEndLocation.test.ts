// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/routes/sessionEndLocation.test.ts
import { describe, expect, it } from 'vitest';
import { locationAfterSessionEnd } from '@web/routes/sessionEndLocation';

describe('locationAfterSessionEnd (D-119, Q-8)', () => {
  it("leaves the previous user's conversation for /", () => {
    expect(locationAfterSessionEnd('/c/7f7c2b1e-conversation-of-a')).toBe('/');
  });

  it('leaves any other screen of theirs, with its search and hash, for /', () => {
    expect(locationAfterSessionEnd('/profile')).toBe('/');
    expect(locationAfterSessionEnd('/contacts?q=an#top')).toBe('/');
  });

  it('does nothing when already at /', () => {
    expect(locationAfterSessionEnd('/')).toBeNull();
  });
});
