import { describe, expect, it } from 'vitest';
import { cleanText, parseLinkTarget, parsePageMetadata } from '@chat/domain/link-preview.js';
import { isPublicAddress } from '@chat/domain/ip-address.js';

describe('parseLinkTarget (FR-5.16, D-178)', () => {
  it('accepts http and https, drops the fragment, lowercases the host', () => {
    const result = parseLinkTarget('  https://Example.COM/a/b?x=1#section ');
    expect(result).toEqual({
      ok: true,
      value: { href: 'https://example.com/a/b?x=1', protocol: 'https:', hostname: 'example.com' },
    });
  });

  it.each([
    'file:///etc/passwd',
    'ftp://example.com/',
    'gopher://example.com/',
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    'ws://example.com/',
    'not a url',
    '',
    'http://',
    '//example.com',
  ])('refuses %j', (raw) => {
    expect(parseLinkTarget(raw).ok).toBe(false);
  });

  it('refuses credentials in the URL, odd ports and over-long URLs', () => {
    expect(parseLinkTarget('http://user:pass@example.com/').ok).toBe(false);
    expect(parseLinkTarget('http://user@example.com/').ok).toBe(false);
    expect(parseLinkTarget('http://example.com:8080/').ok).toBe(false);
    expect(parseLinkTarget('http://example.com:22/').ok).toBe(false);
    expect(parseLinkTarget('http://example.com:80/').ok).toBe(true);
    expect(parseLinkTarget('https://example.com:443/').ok).toBe(true);
    expect(parseLinkTarget(`https://example.com/${'a'.repeat(2100)}`).ok).toBe(false);
  });

  it.each([
    ['http://2130706433/', '127.0.0.1'],
    ['http://0x7f.1/', '127.0.0.1'],
    ['http://0177.0.0.1/', '127.0.0.1'],
    ['http://127.1/', '127.0.0.1'],
    ['http://017700000001/', '127.0.0.1'],
    ['http://0xa9fea9fe/', '169.254.169.254'],
    ['http://[::ffff:127.0.0.1]/', '[::ffff:7f00:1]'],
    ['http://[::1]/', '[::1]'],
  ])('the URL parser rewrites %s to %s, so the address check sees the real number', (raw, host) => {
    const result = parseLinkTarget(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.hostname).toBe(host);
    expect(isPublicAddress(result.value.hostname)).toBe(false);
  });
});

describe('cleanText', () => {
  it('decodes entities and collapses whitespace', () => {
    expect(cleanText('  Tom &amp; Jerry\n\t&#8212; &#x41;  ', 100)).toBe('Tom & Jerry — A');
  });

  it('removes anything tag-shaped, and the entities that would spell one', () => {
    expect(cleanText('<b>hi</b> there', 100)).toBe('hi there');
    expect(cleanText('&lt;script&gt;alert(1)&lt;/script&gt;', 100)).not.toContain('<');
    expect(cleanText('a <img src=x onerror=alert(1)', 100)).not.toContain('<');
  });

  it('drops control characters, bidi overrides and zero-width characters', () => {
    expect(cleanText('a\u0000b\u202ec\u200bd\u2066e', 100)).toBe('a b c d e');
  });

  it('cuts to a number of characters, not UTF-16 units, without splitting a pair', () => {
    const text = '😀'.repeat(10);
    const cut = cleanText(text, 4);
    expect([...cut]).toHaveLength(4);
    expect(cut.endsWith('…')).toBe(true);
  });

  it('ignores an entity with an invalid code point', () => {
    expect(cleanText('a&#0;b&#xD800;c&#1114112;d', 100)).toBe('abcd');
  });
});

describe('parsePageMetadata', () => {
  it('prefers Open Graph over Twitter over the plain tags', () => {
    const html = `<html><head>
      <title>Plain title</title>
      <meta name="description" content="plain description">
      <meta name="twitter:title" content="Twitter title">
      <meta property="og:title" content="OG title">
      <meta property="og:description" content="OG description">
      <meta property="og:site_name" content="Example Site">
      <meta property="og:image" content="https://evil.example/pixel.png">
    </head><body>x</body></html>`;
    expect(parsePageMetadata(html)).toEqual({
      title: 'OG title',
      description: 'OG description',
      siteName: 'Example Site',
    });
  });

  it('falls back to <title> and the description meta', () => {
    expect(
      parsePageMetadata(
        "<head><title>  Hello &amp; welcome </title><meta name=description content='About us'></head>",
      ),
    ).toEqual({
      title: 'Hello & welcome',
      description: 'About us',
    });
  });

  it('never reads an image: the card has none (D-178)', () => {
    const result = parsePageMetadata(
      '<head><meta property="og:image" content="http://169.254.169.254/x.png"><title>T</title></head>',
    );
    expect(result).toEqual({ title: 'T' });
    expect(JSON.stringify(result)).not.toContain('169.254');
  });

  it('ignores meta inside comments, scripts and the body', () => {
    const html = `<head>
      <!-- <meta property="og:title" content="commented"> -->
      <script>var s = '<meta property="og:title" content="scripted">';</script>
      <style>/* <meta property="og:title" content="styled"> */</style>
      <title>Real</title>
    </head><body><meta property="og:title" content="late"></body>`;
    expect(parsePageMetadata(html)).toEqual({ title: 'Real' });
  });

  it('is sanitised: markup in a title or description is text, never tags', () => {
    const result = parsePageMetadata(
      '<head><meta property="og:title" content="&lt;img src=x onerror=alert(1)&gt; <script>alert(2)</script>Hi"><meta property="og:description" content="<a href=javascript:1>click</a>"></head>',
    );
    for (const value of Object.values(result)) {
      expect(value).not.toMatch(/[<>]/);
    }
    expect(result.title).toContain('Hi');
  });

  it('truncates long values and answers {} for a page with nothing', () => {
    const long = 'x'.repeat(1000);
    const result = parsePageMetadata(
      `<head><meta property="og:title" content="${long}"><meta property="og:description" content="${long}"></head>`,
    );
    expect([...(result.title ?? '')].length).toBeLessThanOrEqual(200);
    expect([...(result.description ?? '')].length).toBeLessThanOrEqual(300);
    expect(parsePageMetadata('<html><body>nothing</body></html>')).toEqual({});
    expect(parsePageMetadata('')).toEqual({});
  });

  it('survives an unterminated tag, comment and title', () => {
    expect(parsePageMetadata('<head><title>Open')).toEqual({ title: 'Open' });
    expect(parsePageMetadata('<head><!-- never closed <title>no</title>')).toEqual({});
    expect(parsePageMetadata('<head><meta property="og:title" content="cut')).toEqual({});
  });

  it('the first of a repeated tag or attribute wins, as in a browser', () => {
    expect(
      parsePageMetadata(
        '<head><meta property="og:title" content="first"><meta property="og:title" content="second"></head>',
      ),
    ).toEqual({ title: 'first' });
  });
});
