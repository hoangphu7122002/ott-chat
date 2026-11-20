import { describe, expect, it } from 'vitest';
import { randomUrlToken } from '@ott/kernel';
import {
  buildAppInviteLink,
  buildInviteLink,
  DEFAULT_PUBLIC_WEB_ORIGIN,
  inviteRoutePath,
  parseInviteLink,
  parseOwnedInviteLink,
  publicWebOrigin,
} from './invite-link';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';

describe('buildInviteLink / inviteRoutePath', () => {
  it('builds /add/<token> for a person and /join/<token> for a group', () => {
    expect(buildInviteLink('https://chat.phufamily.com', { kind: 'friend', token: TOKEN })).toBe(
      `https://chat.phufamily.com/add/${TOKEN}`,
    );
    expect(buildInviteLink('https://chat.phufamily.com', { kind: 'group', token: TOKEN })).toBe(
      `https://chat.phufamily.com/join/${TOKEN}`,
    );
  });

  it('does not double the slash when the origin ends with one', () => {
    expect(buildInviteLink('https://x.test/', { kind: 'friend', token: TOKEN })).toBe(
      `https://x.test/add/${TOKEN}`,
    );
  });

  it('names the in-app route', () => {
    expect(inviteRoutePath({ kind: 'friend', token: TOKEN })).toBe(`/add/${TOKEN}`);
    expect(inviteRoutePath({ kind: 'group', token: TOKEN })).toBe(`/join/${TOKEN}`);
  });
});

describe('parseInviteLink', () => {
  it('reads back what buildInviteLink wrote, for both kinds', () => {
    for (const kind of ['friend', 'group'] as const) {
      const token = randomUrlToken();
      const link = buildInviteLink('https://chat.phufamily.com', { kind, token });
      expect(parseInviteLink(link)).toEqual({ kind, token });
    }
  });

  it.each([
    [`https://chat.phufamily.com/add/${TOKEN}`, 'friend'],
    [`  https://chat.phufamily.com/add/${TOKEN}  `, 'friend'],
    [`https://chat.phufamily.com/add/${TOKEN}/`, 'friend'],
    [`https://chat.phufamily.com/add/${TOKEN}?utm=qr#top`, 'friend'],
    [`HTTPS://CHAT.PHUFAMILY.COM/ADD/${TOKEN}`, 'friend'],
    [`http://localhost:5173/join/${TOKEN}`, 'group'],
    [`https://d1234.cloudfront.net/join/${TOKEN}`, 'group'],
    [`ottchat://add/${TOKEN}`, 'friend'],
    [`ottchat://join/${TOKEN}`, 'group'],
    [`/add/${TOKEN}`, 'friend'],
    [`/join/${TOKEN}`, 'group'],
  ] as const)('accepts %s', (input, kind) => {
    expect(parseInviteLink(input)).toEqual({ kind, token: TOKEN });
  });

  it.each([
    '',
    '   ',
    TOKEN, // a bare token does not say whether it is a person or a group
    `add/${TOKEN}`, // no scheme and no leading slash
    `https://chat.phufamily.com/c/${TOKEN}`, // a conversation link is the other deep link
    `https://chat.phufamily.com/add/${TOKEN}/extra`,
    `https://chat.phufamily.com/add/`,
    'https://chat.phufamily.com/add/short',
    `https://chat.phufamily.com/add/${'a'.repeat(65)}`,
    `https://chat.phufamily.com/add/${TOKEN.slice(0, 20)}%20ab`,
    `javascript:alert(1)//add/${TOKEN}`,
    `data:text/html,/add/${TOKEN}`,
    `ftp://chat.phufamily.com/add/${TOKEN}`,
    `https://chat.phufamily.com/adds/${TOKEN}`,
    `https://chat.phufamily.com/x/add/${TOKEN}`,
    `see https://chat.phufamily.com/add/${TOKEN} please`,
    `https://chat.phufamily.com/add/${TOKEN}\n`.repeat(100),
  ])('refuses %j', (input) => {
    expect(parseInviteLink(input)).toBeNull();
  });
});

describe('publicWebOrigin', () => {
  it('prefers the configured address', () => {
    expect(publicWebOrigin('https://chat.example.com/some/path', 'https://other.test')).toBe(
      'https://chat.example.com',
    );
  });

  it('otherwise uses the page origin when it is a real address, a dev server included', () => {
    expect(publicWebOrigin(undefined, 'https://d1234.cloudfront.net')).toBe('https://d1234.cloudfront.net');
    expect(publicWebOrigin('', 'http://localhost:5173')).toBe('http://localhost:5173');
  });

  it('falls back to production inside the native shell, whose origin is not reachable from another phone', () => {
    expect(publicWebOrigin(undefined, 'https://localhost')).toBe(DEFAULT_PUBLIC_WEB_ORIGIN);
    expect(publicWebOrigin(undefined, 'capacitor://localhost')).toBe(DEFAULT_PUBLIC_WEB_ORIGIN);
    expect(publicWebOrigin(undefined, undefined)).toBe(DEFAULT_PUBLIC_WEB_ORIGIN);
  });

  it('ignores a configured value that is not an http(s) address', () => {
    expect(publicWebOrigin('javascript:alert(1)', 'https://localhost')).toBe(DEFAULT_PUBLIC_WEB_ORIGIN);
  });
});

describe('parseOwnedInviteLink (what the OS hands the app)', () => {
  it('accepts the custom scheme and our own host, and nothing else', () => {
    expect(parseOwnedInviteLink(`ottchat://add/${TOKEN}`)).toEqual({ kind: 'friend', token: TOKEN });
    expect(parseOwnedInviteLink(`https://chat.phufamily.com/join/${TOKEN}`)).toEqual({
      kind: 'group',
      token: TOKEN,
    });
    expect(parseOwnedInviteLink(`https://evil.example/add/${TOKEN}`)).toBeNull();
    expect(parseOwnedInviteLink(`https://chat.phufamily.com.evil.example/add/${TOKEN}`)).toBeNull();
    expect(parseOwnedInviteLink(`/add/${TOKEN}`)).toBeNull();
  });
});

describe('buildAppInviteLink', () => {
  it('builds the custom-scheme link for both kinds, and parseInviteLink reads it back', () => {
    for (const kind of ['friend', 'group'] as const) {
      const url = buildAppInviteLink({ kind, token: TOKEN });
      expect(url).toBe(`ottchat://${kind === 'friend' ? 'add' : 'join'}/${TOKEN}`);
      expect(parseOwnedInviteLink(url)).toEqual({ kind, token: TOKEN });
    }
  });
});
