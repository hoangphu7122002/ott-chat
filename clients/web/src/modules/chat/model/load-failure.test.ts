import { describe, expect, it } from 'vitest';
import { describeLoadFailure } from './load-failure';

describe('describeLoadFailure', () => {
  it('a 403 means the caller is not a member (UC-01 3b)', () => {
    expect(describeLoadFailure({ code: 'FORBIDDEN', message: 'x', status: 403 })).toMatch(/not a member/);
  });

  it.each([400, 404])('a %i means there is no such conversation', (status) => {
    expect(describeLoadFailure({ code: 'X', message: 'x', status })).toMatch(/does not exist/);
  });

  it('a network failure or a 5xx is not a verdict on the conversation', () => {
    expect(describeLoadFailure({ code: 'NETWORK', message: 'x' })).toBeNull();
    expect(describeLoadFailure({ code: 'INTERNAL', message: 'x', status: 500 })).toBeNull();
  });
});
