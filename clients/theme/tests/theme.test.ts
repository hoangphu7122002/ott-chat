// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/theme
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AVATAR_COLORS } from '@web/shared/model/avatar';
import { contrastRatio, parseHex } from '@uitheme/contrast';

/**
 * The palette is a claim about readability, so this measures it. Every pair of
 * colours the UI actually draws one on the other is listed below, with the WCAG
 * floor it has to clear: 4.5:1 for text, 3:1 for a UI component or icon
 * (SC 1.4.3, 1.4.11). The pairs are read out of `tokens.css` — the same file the
 * apps ship — so a colour changed there is measured here, in BOTH themes.
 *
 * Not covered, on purpose: `--color-hairline` and the bubble-vs-ground edge.
 * SC 1.4.11 exempts a purely decorative divider, and a bubble is identified by
 * its text, which is measured.
 */

const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), 'utf8');

const tokensCss = read('../tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');

function declarations(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of block.matchAll(/--([\w-]+):\s*([^;]+);/g))
    out[match[1] as string] = (match[2] as string).trim();
  return out;
}

function blockOf(pattern: RegExp): string {
  const match = pattern.exec(tokensCss);
  if (match === null) throw new Error(`tokens.css has no block matching ${pattern}`);
  return match[1] as string;
}

const light = declarations(blockOf(/@theme static \{([\s\S]*?)\n\}/));
const darkByAttribute = declarations(blockOf(/:root\[data-theme='dark'\] \{([\s\S]*?)\n\}/));
const darkBySystem = declarations(
  blockOf(
    /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme='light'\]\) \{([\s\S]*?)\n {2}\}/,
  ),
);
const dark = { ...light, ...darkByAttribute };

const THEMES = { light, dark } as const;

interface Pair {
  readonly fg: string;
  readonly bg: string;
  readonly min: number;
  readonly use: string;
}

const TEXT = 4.5;
const UI = 3;

const PAIRS: readonly Pair[] = [
  // Body text on every surface it sits on.
  ...['panel-bg', 'thread-bg', 'app-bg', 'surface-hover', 'surface-selected', 'popover-bg'].map((bg) => ({
    fg: 'text-primary',
    bg,
    min: TEXT,
    use: `primary text on ${bg}`,
  })),
  ...['panel-bg', 'thread-bg', 'surface-hover', 'surface-selected', 'popover-bg'].map((bg) => ({
    fg: 'text-secondary',
    bg,
    min: TEXT,
    use: `secondary text on ${bg}`,
  })),
  ...['panel-bg', 'thread-bg', 'surface-hover', 'surface-selected', 'popover-bg'].map((bg) => ({
    fg: 'text-muted',
    bg,
    min: TEXT,
    use: `muted text on ${bg}`,
  })),
  // Accent as text: links, active tab, "New message", own-reaction chip.
  ...['panel-bg', 'thread-bg', 'surface-hover', 'surface-selected', 'accent-soft', 'popover-bg'].map(
    (bg) => ({
      fg: 'accent-fg',
      bg,
      min: TEXT,
      use: `accent text on ${bg}`,
    }),
  ),
  { fg: 'accent-contrast', bg: 'accent', min: TEXT, use: 'label on a primary button' },
  { fg: 'accent-contrast', bg: 'accent-strong', min: TEXT, use: 'label on a pressed primary button' },
  { fg: 'text-on-accent', bg: 'accent', min: TEXT, use: 'text on an accent surface' },
  { fg: 'badge-text', bg: 'badge-bg', min: TEXT, use: 'unread count' },
  { fg: 'accent-contrast', bg: 'danger-solid', min: TEXT, use: 'label on a destructive button' },
  // Danger as text: a failed send, a retract action, an error line.
  ...['panel-bg', 'thread-bg', 'surface-hover', 'popover-bg', 'bubble-other-bg'].map((bg) => ({
    fg: 'danger',
    bg,
    min: TEXT,
    use: `error text on ${bg}`,
  })),
  // Bubbles.
  { fg: 'bubble-self-text', bg: 'bubble-self-bg', min: TEXT, use: 'sent message' },
  { fg: 'bubble-self-meta', bg: 'bubble-self-bg', min: TEXT, use: 'time inside a sent bubble' },
  // @mention names (FR-5.13): drawn on a wash inside the bubble, so the pair is wash-on-text.
  { fg: 'mention-self-text', bg: 'mention-self-bg', min: TEXT, use: 'a @name in a sent bubble' },
  { fg: 'mention-other-text', bg: 'mention-other-bg', min: TEXT, use: 'a @name in a received bubble' },
  { fg: 'bubble-other-text', bg: 'bubble-other-bg', min: TEXT, use: 'received message' },
  { fg: 'bubble-other-meta', bg: 'bubble-other-bg', min: TEXT, use: 'time inside a received bubble' },
  { fg: 'bubble-retracted-text', bg: 'thread-bg', min: TEXT, use: 'recalled-message marker' },
  // The nav rail: icons are UI components (3:1); there is no text on it.
  { fg: 'rail-icon', bg: 'rail-bg', min: UI, use: 'rail icon' },
  { fg: 'rail-icon', bg: 'rail-hover-bg', min: UI, use: 'rail icon, hovered' },
  { fg: 'rail-active-icon', bg: 'rail-active-bg', min: UI, use: 'rail icon, current page' },
  { fg: 'rail-active-bg', bg: 'rail-bg', min: 1, use: 'current page marker is a fill change' },
  // Non-text UI against the surface it sits on.
  ...['panel-bg', 'thread-bg'].map((bg) => ({ fg: 'focus-ring', bg, min: UI, use: `focus ring on ${bg}` })),
  { fg: 'focus-ring', bg: 'accent-soft', min: UI, use: 'focus ring on an accent wash' },
  { fg: 'accent', bg: 'panel-bg', min: UI, use: 'send button / unread dot on the panel' },
  { fg: 'presence-online', bg: 'panel-bg', min: UI, use: 'online dot' },
  { fg: 'presence-online', bg: 'surface-selected', min: UI, use: 'online dot on the open row' },
];

function color(theme: Record<string, string>, token: string): ReturnType<typeof parseHex> {
  const value = theme[`color-${token}`];
  if (value === undefined) throw new Error(`no --color-${token}`);
  return parseHex(value);
}

describe('theme contrast (WCAG 2.x)', () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    describe(name, () => {
      for (const pair of PAIRS) {
        it(`${pair.use}: ${pair.fg} on ${pair.bg} >= ${pair.min}:1`, () => {
          const ratio = contrastRatio(color(theme, pair.fg), color(theme, pair.bg));
          expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(pair.min);
        });
      }

      it('every avatar tone carries white initials at 4.5:1', () => {
        for (const tone of AVATAR_COLORS) {
          const ratio = contrastRatio(parseHex('#ffffff'), parseHex(tone));
          expect(ratio, `${tone} ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(TEXT);
        }
      });

      it('every avatar tone stands off the panel it is drawn on at 3:1', () => {
        const panel = color(theme, 'panel-bg');
        for (const tone of AVATAR_COLORS) {
          const ratio = contrastRatio(parseHex(tone), panel);
          expect(ratio, `${tone} ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(UI);
        }
      });
    });
  }
});

describe('theme declarations', () => {
  it('dark by `data-theme` and dark by the OS are the same palette', () => {
    expect(darkBySystem).toEqual(darkByAttribute);
  });

  it('every light colour has a dark counterpart — a forgotten token would stay light-on-dark', () => {
    const missing = Object.keys(light).filter(
      (name) => name.startsWith('color-') && !(name in darkByAttribute),
    );
    expect(missing).toEqual([]);
  });

  it('dark never declares a token light does not have — a typo would silently do nothing', () => {
    const unknown = Object.keys(darkByAttribute).filter((name) => !(name in light));
    expect(unknown).toEqual([]);
  });

  it('declares the type scale 11/12/13/15/17/22', () => {
    const px = (name: string) => Math.round(Number.parseFloat(light[name] ?? '0') * 16);
    expect(['text-micro', 'text-xs', 'text-sm', 'text-base', 'text-lg', 'text-xl'].map(px)).toEqual([
      11, 12, 13, 15, 17, 22,
    ]);
  });

  it('keeps every line height at 1.4 or more, for Vietnamese diacritics', () => {
    const heights = Object.entries(light).filter(([name]) => name.endsWith('--line-height'));
    expect(heights.length).toBeGreaterThan(0);
    for (const [name, value] of heights) expect(Number.parseFloat(value), name).toBeGreaterThanOrEqual(1.4);
  });

  it('collapses every motion duration under prefers-reduced-motion', () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*)$/.exec(tokensCss)?.[1] ?? '';
    for (const name of Object.keys(light).filter((n) => n.startsWith('duration-'))) {
      expect(reduced, name).toMatch(new RegExp(`--${name}:\\s*0ms`));
    }
    expect(reduced).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
    expect(reduced).toMatch(/transition-duration:\s*0\.01ms\s*!important/);
  });
});

describe('the pre-paint script', () => {
  const squash = (text: string) => text.replace(/\s+/g, '').replace(/['"]/g, "'");
  const source = squash(read('../theme-init.js'));

  it.each(['web', 'admin'])('is inlined in clients/%s/index.html exactly as theme-init.js has it', (app) => {
    const html = read(`../../${app}/index.html`);
    const inline = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
    expect(inline, `no inline <script> in clients/${app}/index.html`).toBeDefined();
    expect(squash(inline ?? '')).toBe(source);
  });
});
