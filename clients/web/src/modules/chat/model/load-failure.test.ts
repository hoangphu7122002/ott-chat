import { describe, expect, it } from 'vitest';
import { describeLoadFailure } from './load-failure';

describe('describeLoadFailure', () => {
  it('a 403 means the caller is not a member (UC-01 3b)', () => {
    expect(describeLoadFailure({ code: 'FORBIDDEN', message: 'x', status: 403 })).toEqual({
      key: 'thread.notMember',
    });
  });

  it.each([400, 404])('a %i means there is no such conversation', (status) => {
    expect(describeLoadFailure({ code: 'X', message: 'x', status })).toEqual({ key: 'thread.notFound' });
  });

  it('a network failure or a 5xx is not a verdict on the conversation', () => {
    expect(describeLoadFailure({ code: 'NETWORK', message: 'x' })).toBeNull();
    expect(describeLoadFailure({ code: 'INTERNAL', message: 'x', status: 500 })).toBeNull();
  });

  it("quotes the server's own reason for any other 4xx, rather than translating it", () => {
    expect(describeLoadFailure({ code: 'CONFLICT', message: 'it moved', status: 409 })).toEqual({
      text: 'it moved',
    });
  });

  it("translates this client's own fallback sentence instead of quoting it", () => {
    expect(
      describeLoadFailure({
        code: 'X',
        message: 'Something went wrong.',
        status: 409,
        clientText: 'unknown',
      }),
    ).toEqual({ key: 'error.unknown' });
  });
});
