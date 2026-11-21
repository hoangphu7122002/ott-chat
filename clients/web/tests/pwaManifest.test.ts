import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * iPhone "Add to Home Screen" (PWA) wiring. Nothing here runs a browser; it checks the
 * files a phone would fetch: the manifest is valid JSON, every icon it names exists as a
 * PNG of the declared size, and index.html links them. No caching service worker on purpose.
 */
const WEB = new URL('../', import.meta.url).pathname; // clients/web/
const read = (rel: string): string => readFileSync(`${WEB}${rel}`, 'utf8');

type Icon = { src: string; sizes: string; type: string; purpose?: string };
const manifest = JSON.parse(read('public/manifest.webmanifest')) as {
  name: string;
  short_name: string;
  display: string;
  start_url: string;
  scope: string;
  theme_color: string;
  background_color: string;
  icons: Icon[];
};

/** Width and height from the PNG IHDR chunk. */
function pngSize(path: string): { w: number; h: number } {
  const b = readFileSync(path);
  expect(b.subarray(1, 4).toString('ascii'), `${path} is not a PNG`).toBe('PNG');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe('web app manifest', () => {
  it('is installable standalone from the site root', () => {
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('declares 192 and 512 icons plus a maskable one', () => {
    const sizes = manifest.icons.map((i) => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
    expect(manifest.icons.some((i) => (i.purpose ?? 'any') === 'any' && i.sizes === '512x512')).toBe(true);
  });

  it.each(manifest.icons)('icon $src exists with its declared size', (icon) => {
    const path = `${WEB}public${icon.src}`;
    expect(existsSync(path)).toBe(true);
    expect(icon.type).toBe('image/png');
    const [w, h] = icon.sizes.split('x').map(Number);
    expect(pngSize(path)).toEqual({ w, h });
  });

  it('ships a 180x180 apple-touch-icon', () => {
    expect(pngSize(`${WEB}public/apple-touch-icon.png`)).toEqual({ w: 180, h: 180 });
  });
});

describe('index.html', () => {
  const html = read('index.html');

  it('links the manifest and the apple-touch-icon', () => {
    expect(html).toMatch(/<link rel="manifest" href="\/manifest\.webmanifest"/);
    expect(html).toMatch(/<link rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
  });

  it('carries the iOS standalone meta tags', () => {
    expect(html).toMatch(/name="apple-mobile-web-app-capable" content="yes"/);
    expect(html).toMatch(/name="apple-mobile-web-app-status-bar-style" content="[a-z-]+"/);
    expect(html).toMatch(/name="apple-mobile-web-app-title" content="[^"]+"/);
  });

  it('keeps viewport-fit=cover so env(safe-area-inset-*) is non-zero on a notch', () => {
    expect(html).toMatch(/name="viewport"[^>]*viewport-fit=cover/);
  });
});

describe('no caching service worker', () => {
  it('registers none that can serve bytes: a cache-first worker would pin old bundles across deploys', () => {
    // D-190, D-191: `public/sw.js` answers a notification click and shows a Web Push message.
    // What D-188 forbids is a worker that can serve bytes: no `fetch` listener, no Cache API, no
    // precache, no background sync. `push` is allowed now, and `tests/serviceWorker.test.ts`
    // drives it.
    const worker = (existsSync(`${WEB}public/sw.js`) ? read('public/sw.js') : '').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    expect(worker).not.toMatch(/addEventListener\(\s*['"](?:fetch|sync|periodicsync)['"]/);
    expect(worker).not.toMatch(/\bcaches\b|importScripts/);
    expect(existsSync(`${WEB}public/service-worker.js`)).toBe(false);
    expect(read('src/main.tsx')).not.toMatch(/serviceWorker\.register/);
  });
});
