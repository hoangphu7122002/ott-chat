import { describe, expect, it } from 'vitest';
import { readOAuthReturnError, stripOAuthReturn } from './oauthReturn';

describe('readOAuthReturnError', () => {
  it('reads a failure from the hash (supabase implicit flow)', () => {
    expect(
      readOAuthReturnError(
        '',
        '#error=access_denied&error_code=bad_oauth_callback&error_description=Unable+to+exchange',
      ),
    ).toBe('Unable to exchange');
  });

  it('reads a failure from the query string, and falls back to the code', () => {
    expect(readOAuthReturnError('?error=server_error', '')).toBe('server_error');
  });

  it('is null for a successful return, an ordinary URL, or an empty error', () => {
    expect(readOAuthReturnError('', '#access_token=a&refresh_token=b&type=bearer')).toBeNull();
    expect(readOAuthReturnError('?view=admins', '')).toBeNull();
    expect(readOAuthReturnError('?error=', '')).toBeNull();
  });
});

describe('stripOAuthReturn', () => {
  it('drops the hash and the error parameters but keeps the rest of the query', () => {
    expect(
      stripOAuthReturn(
        'https://admin.test/?view=admins&error=access_denied&error_description=x#error=access_denied',
      ),
    ).toBe('/?view=admins');
  });
});
