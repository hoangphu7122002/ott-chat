/**
 * WCAG 2.x contrast, pure. Used by the theme test to prove that every colour
 * pair the UI actually draws clears AA in both themes — a palette is a claim
 * about readability, and an eyeballed one is how a `#ff3b30` badge shipped at
 * 3.5:1 white-on-red.
 */

export type Rgb = readonly [number, number, number];

/** `#rgb` or `#rrggbb` → [r, g, b] in 0–255. Throws on anything else: a test must not guess. */
export function parseHex(hex: string): Rgb {
  const value = hex.trim().replace(/^#/, '');
  const full =
    value.length === 3
      ? value
          .split('')
          .map((c) => c + c)
          .join('')
      : value;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`not a hex colour: "${hex}"`);
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance, 0 (black) – 1 (white). */
export function luminance([r, g, b]: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Contrast ratio, 1 – 21. Order of the two colours does not matter. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `over` painted at `alpha` on top of `under`, as an opaque colour. */
export function blend(over: Rgb, under: Rgb, alpha: number): Rgb {
  return [
    Math.round(over[0] * alpha + under[0] * (1 - alpha)),
    Math.round(over[1] * alpha + under[1] * (1 - alpha)),
    Math.round(over[2] * alpha + under[2] * (1 - alpha)),
  ];
}
