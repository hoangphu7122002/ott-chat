import { MIN_BAR_PX, proportionalScale } from '@admin/modules/analytics/model';
import { useI18n } from '@admin/shared/i18n';

export interface BarChartCategory {
  /** Stable across renders and unique within the chart — two categories may now draw the same label. */
  readonly id: string;
  /** What is drawn under the bar: already translated, already shortened if it had to be. */
  readonly label: string;
  /** The whole, unshortened value. Reaches `title` and a screen reader; defaults to `label`. */
  readonly title?: string;
  /** A code this build has no word for — drawn as visibly not-a-word rather than as a name. */
  readonly unknown?: boolean;
  readonly count: number;
}

export interface BarChartProps {
  categories: readonly BarChartCategory[];
}

/** The track a bar is drawn in. Tall enough to read a shape, short enough for a card. */
const TRACK_CLASS = 'h-24';

/**
 * FR-6.3 (distribution by content type) and FR-6.5 (reaction counts by type).
 *
 * ## Why this stopped being an `<svg>` (EVAL D16, re-measured by T27, rewritten by T21)
 *
 * D16 said "`document` and `reaction` touch at 390px — one line, shorten or
 * rotate at narrow widths". That was measured against `analyticsService.mock.ts`,
 * whose labels are `heart`, `haha`, `like`. T27 turned the mock off and measured
 * the real endpoint: **eight reaction codes of 41 characters each**, overlapping
 * their neighbours by 161–164px at 390 **and 170–173px at 1440**, with five of
 * the eight drawn outside the `<svg>` box entirely. So it was never a
 * narrow-width problem, and neither shortening nor rotating fixes it.
 *
 * Three properties of the old drawing caused that, and all three are structural.
 * **None of them may come back.**
 *
 * 1. **SVG `<text>` cannot ellipsise.** A label is as wide as its string, and
 *    the string is data. Labels are HTML, one grid column each, clipped by
 *    `truncate` — the full value stays in the DOM (so a screen reader still
 *    reads it) and on `title` (so a pointer still gets it).
 * 2. **`viewBox="0 0 n*48 120"` with `className="h-32 w-full"`** scaled the
 *    drawing to the card, so `BAR_WIDTH = 32` was never 32px on screen and
 *    anything wider than the box simply left it. There is no viewBox: the bars
 *    are a CSS grid, so the columns *are* the width available and nothing can
 *    render outside the element.
 * 3. **Nothing anywhere printed a number.** With the mock's varied figures you
 *    could at least read the shape; with real data all eight counts are `1`, so
 *    eight identical full-height bars told the reader precisely nothing. Every
 *    bar carries its count above it. This is the single change on that screen
 *    that turns a picture into a figure.
 *
 * ## What T28 added on top, and why (1) still holds
 *
 * Truncation alone was not enough for the real data. Those eight codes share
 * their first **thirteen** characters, so `truncate` renders eight identical
 * `heart-01a0e4…` — legible, inside the box, and asserting that eight
 * different things are the same thing. `model/labels.ts#shortenCode` keeps the
 * **tail** instead (`…227fae`), which is the part that differs, and the
 * caller marks such a category `unknown` so it is drawn as an identifier
 * rather than as a name. Property (1) is unchanged: the whole code is still on
 * `title` and now also in an `sr-only` span, so the DOM and the screen reader
 * lose nothing that the eye gave up.
 *
 * ## A zero is drawn, not omitted
 *
 * `image`, `video` and `document` really are 0, and `proportionalScale` maps
 * them to a height of 0 — an invisible bar, indistinguishable from a category
 * that is not there. The mock added 1 to every bucket, which is why nobody ever
 * saw it. A zero gets a flat stub on the baseline in the hairline colour and a
 * `0` above it: present, and visibly nothing.
 *
 * Still no charting dependency, and still `proportionalScale` doing the one
 * piece of arithmetic (it is unit-tested, including the all-zero case).
 */
export function BarChart({ categories }: BarChartProps) {
  // `Intl.NumberFormat` at the active locale: 128.473 in Vietnamese, 128,473 in
  // English. This is where dates and numbers genuinely are locale-shaped and
  // there is room for the answer — unlike the conversation row's clock.
  const { formatNumber } = useI18n();
  const heights = proportionalScale(
    categories.map((category) => category.count),
    100,
  );

  return (
    // A list rather than `role="img" aria-label="bar chart"`, which was the
    // only thing a screen reader got from this card and said nothing at all.
    // Every label and every count is real text, so the figure reads aloud.
    <ul
      className="grid gap-1"
      style={{ gridTemplateColumns: `repeat(${Math.max(categories.length, 1)}, minmax(0, 1fr))` }}
    >
      {categories.map((category, index) => {
        const height = heights[index] ?? 0;
        const full = category.title ?? category.label;
        return (
          <li key={category.id} className="flex min-w-0 flex-col items-center gap-1">
            <span className="text-micro leading-none font-semibold tabular-nums text-text-primary">
              {formatNumber(category.count)}
            </span>

            <span className={`flex w-full ${TRACK_CLASS} items-end justify-center`}>
              {/* Capped and centred so a card with four categories draws bars
                  rather than four slabs; `minHeight` rather than a floor inside
                  the scale, which is shared with `RankedList` where 0 must
                  stay 0. */}
              <span
                className={`w-full max-w-10 rounded-t-[4px] ${category.count === 0 ? 'bg-hairline' : 'bg-accent'}`}
                style={{ height: `${height}%`, minHeight: category.count === 0 ? '2px' : `${MIN_BAR_PX}px` }}
              />
            </span>

            {/* `min-w-0` + `truncate` is what an SVG `<text>` could not do. The
                whole string stays on `title` and, when what is drawn is only
                part of it, in an `sr-only` span — which is absolutely
                positioned, so it cannot widen the column it sits in. */}
            <span
              title={full}
              className={`w-full min-w-0 truncate text-center text-micro leading-snug ${
                category.unknown === true ? 'text-text-muted italic' : 'text-text-secondary'
              }`}
            >
              <span aria-hidden={full === category.label ? undefined : true}>{category.label}</span>
              {full !== category.label && <span className="sr-only">{full}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
