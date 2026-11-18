import { useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  areaPath,
  axisMax,
  formatUtcDay,
  linePath,
  linePoints,
  peakOf,
} from '@admin/modules/analytics/model';
import { INTL_LOCALE, useI18n } from '@admin/shared/i18n';
import type { DailyPoint } from '@admin/modules/analytics/model';

/** The drawing's own coordinate space. Nothing on screen is measured in these. */
const WIDTH = 300;
const HEIGHT = 100;
/**
 * Slack inside the `viewBox` so a stroke sitting on the very top or the very
 * bottom of the domain is not sliced in half by the element's edge. An
 * all-zero window is drawn exactly on the baseline now, so the bottom edge is
 * a real case rather than a precaution.
 */
const PAD = 4;
const VIEW_W = WIDTH + PAD * 2;
const VIEW_H = HEIGHT + PAD * 2;

/** The y-axis gutter, and the indent that keeps the caption under the plot rather than under the gutter. */
const AXIS_CLASS = 'w-9';
const AXIS_INDENT_CLASS = 'pl-11';

export interface LineChartProps {
  /** Already gap-filled (`model/fillGaps`, applied by the query hook's `select`) — always exactly N points. */
  points: readonly DailyPoint[];
  /** The card's heading, repeated into the chart's accessible description so it reads as one sentence. */
  title: string;
}

/**
 * FR-6.1, 6.2, 6.6 — messages/day, DAU, registrations/day. Still hand-rolled
 * SVG (#61: "argue for a charting library before adding one" — ninety points
 * does not need one).
 *
 * ## What was wrong: it answered 16 and showed neither the 16 nor the day
 *
 * `Messages per day` and `Daily active users` were, pixel for pixel, the same
 * picture: a flat line, one spike near the right edge, a grey ISO range in UTC
 * underneath. One of them answers 16 and the other 24 — and because each was
 * normalised to its own maximum with nothing printed, a 16 and a 24 drew
 * **identical** spikes. No y-axis, no x-axis, no hover, no printed endpoint. A
 * reader could not tell 16 from 1600, and could not say which day the spike
 * was without counting pixels.
 *
 * ## The three places a number now comes from, in the order they are reached
 *
 * 1. **The axis, printed, always.** `axisMax(points)` beside the top gridline
 *    and `0` on the baseline. Primary on purpose: it needs no pointer, no
 *    keyboard and no interaction, it survives a screenshot, and it is what
 *    makes two charts of different quantities tell themselves apart — one now
 *    says 16 at its ceiling and the other 24 at its own.
 * 2. **The two days worth marking**, each with its value printed beside it:
 *    the **peak** and the **latest** day. Those are the two questions someone
 *    opens this screen with — how busy did it get, and what about now — so
 *    printing them is what turns "a spike near the right edge" into
 *    `16 · 25 Sept`. When the peak *is* the latest day only one label is
 *    drawn, rather than two on top of each other.
 * 3. **A pointer readout** for each of the other days: a guide line, a dot and
 *    the day with its count, in the rail above the plot.
 *
 * **The two scales are deliberately not shared.** Messages and people are
 * different quantities and a common axis would assert a ratio between them
 * that does not exist. What was wrong was never that the scales differed — it
 * was that the scale was invisible, so two different answers drew one picture.
 * Printing each chart's own ceiling is what separates them.
 *
 * ## Keyboard and screen readers
 *
 * The pointer readout is an enhancement and never the only route to a number:
 * (1) and (2) are static text in the DOM, and `role="img"` carries a sentence
 * naming the peak, its day, the latest day and its value. That is a deliberate
 * choice over making the plot a focusable widget with arrow keys — ninety tab
 * stops, or one stop with a keystroke vocabulary nobody is told about, to
 * reach numbers that are already printed on the card.
 */
export function LineChart({ points, title }: LineChartProps) {
  const { t, locale, formatNumber } = useI18n();
  const [hovered, setHovered] = useState<number | null>(null);

  const intlLocale = INTL_LOCALE[locale];
  const counts = points.map((point) => point.count);
  const max = axisMax(counts);
  const geometry = linePoints(counts, WIDTH, HEIGHT);

  const first = points[0];
  const last = points.at(-1);
  const lastIndex = points.length - 1;
  const peak = peakOf(points);
  const peakIndex = peak === undefined ? -1 : points.indexOf(peak);
  /** Nothing happened on any day in the window — a real answer, not an empty state. */
  const quiet = max === 0;

  // Percentages inside the element, derived from the same `linePoints` the
  // path is built from and offset by the same padding the viewBox carries, so
  // a marker cannot drift off its own line at any card width.
  const leftOf = (index: number) => ((PAD + (geometry[index]?.x ?? 0)) / VIEW_W) * 100;
  const topOf = (index: number) => ((PAD + (geometry[index]?.y ?? HEIGHT)) / VIEW_H) * 100;

  const readout = hovered === null ? undefined : points[hovered];

  const summary = quiet
    ? t('chart.summaryQuiet', {
        title,
        from: first === undefined ? '' : formatUtcDay(first.day, intlLocale),
        to: last === undefined ? '' : formatUtcDay(last.day, intlLocale),
      })
    : t('chart.summary', {
        title,
        peak: formatNumber(peak?.count ?? 0),
        peakDay: peak === undefined ? '' : formatUtcDay(peak.day, intlLocale),
        last: formatNumber(last?.count ?? 0),
        lastDay: last === undefined ? '' : formatUtcDay(last.day, intlLocale),
      });

  function trackPointer(event: ReactPointerEvent<HTMLDivElement>) {
    if (points.length < 2) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const index = Math.round(((event.clientX - box.left) / box.width) * lastIndex);
    setHovered(Math.min(lastIndex, Math.max(0, index)));
  }

  return (
    <div className="min-w-0">
      {/* The readout rail. Always in the layout, empty until a pointer crosses
          the plot, so the card does not jump by a line's height the first time
          one does — and so nothing on a touch screen promises a hover that is
          not available there. */}
      <p className="flex h-5 min-w-0 items-baseline gap-2 text-xs">
        {readout !== undefined && (
          <>
            <span className="font-semibold tabular-nums text-text-primary">
              {formatNumber(readout.count)}
            </span>
            <span className="ellipsis text-text-secondary">{formatUtcDay(readout.day, intlLocale)}</span>
          </>
        )}
      </p>

      <div className="mt-1 flex min-w-0 items-stretch gap-2">
        {/* The y-axis: two printed numbers and nothing else. At ninety points a
            five-line grid is decoration; the ceiling and the floor are what
            place the line between them. An all-zero window prints one `0`
            rather than `0` twice. */}
        <div
          className={`flex ${AXIS_CLASS} shrink-0 flex-col justify-between text-right text-micro leading-none tabular-nums text-text-muted`}
        >
          {!quiet && <span>{formatNumber(max)}</span>}
          <span className="mt-auto">{formatNumber(0)}</span>
        </div>

        <div
          className="relative h-28 min-w-0 flex-1"
          onPointerMove={trackPointer}
          onPointerLeave={() => setHovered(null)}
        >
          {!quiet && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-hairline"
            />
          )}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 border-t border-hairline"
          />

          <svg
            viewBox={`${-PAD} ${-PAD} ${VIEW_W} ${VIEW_H}`}
            className="h-full w-full text-accent-fg"
            preserveAspectRatio="none"
            role="img"
            aria-label={summary}
          >
            <path d={areaPath(counts, WIDTH, HEIGHT)} fill="currentColor" fillOpacity={0.1} stroke="none" />
            <path
              d={linePath(counts, WIDTH, HEIGHT)}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {hovered !== null && (
              <line
                x1={geometry[hovered]?.x ?? 0}
                x2={geometry[hovered]?.x ?? 0}
                y1={-PAD}
                y2={HEIGHT}
                stroke="currentColor"
                strokeWidth={1}
                strokeOpacity={0.45}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>

          {/* Markers are HTML, not SVG. `preserveAspectRatio="none"` is what
              lets one drawing fill a card of any width; it would also turn a
              `<circle>` into an ellipse and stretch any `<text>` with it, which
              is the same reason no number is drawn inside the svg. */}
          {!quiet && peak !== undefined && (
            <Marker
              left={leftOf(peakIndex)}
              top={topOf(peakIndex)}
              label={formatNumber(peak.count)}
              caption={formatUtcDay(peak.day, intlLocale)}
              emphasis
            />
          )}
          {!quiet && last !== undefined && peakIndex !== lastIndex && (
            <Marker left={leftOf(lastIndex)} top={topOf(lastIndex)} label={formatNumber(last.count)} />
          )}
          {hovered !== null && hovered !== peakIndex && hovered !== lastIndex && (
            <span
              className="pointer-events-none absolute z-10 block h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-panel-bg bg-accent"
              style={{ left: `${leftOf(hovered)}%`, top: `${topOf(hovered)}%` }}
            />
          )}
        </div>
      </div>

      {/* The x-axis and the honesty note in one line, indented to sit under the
          plot rather than under the gutter. Its two dates ARE the first and
          last points of the line.
          It used to read `2026-08-30 – 2026-09-28 (UTC)`: raw ISO under a
          Vietnamese heading. The date is the reader's now (`formatUtcDay`); the
          timezone statement stays, because the server buckets by UTC calendar
          day and the seed runs in `Asia/Ho_Chi_Minh`, so a locale-shaped date
          that implied local time would be wrong by an offset for exactly the
          people this app is for. */}
      {first !== undefined && last !== undefined && (
        <p className={`mt-2 ${AXIS_INDENT_CLASS} ellipsis text-micro text-text-muted`}>
          {t('chart.rangeUtc', {
            from: formatUtcDay(first.day, intlLocale),
            to: formatUtcDay(last.day, intlLocale),
          })}
        </p>
      )}

      {quiet && (
        <p className={`mt-1 ${AXIS_INDENT_CLASS} text-xs text-text-secondary`}>{t('chart.noActivity')}</p>
      )}
    </div>
  );
}

interface MarkerProps {
  readonly left: number;
  readonly top: number;
  readonly label: string;
  readonly caption?: string;
  readonly emphasis?: boolean;
}

/**
 * A dot with its value printed beside it.
 *
 * The label is anchored away from whichever edge it is nearest rather than
 * always centred: a peak on the last day is the common case on real data —
 * both line charts do it on this seed — and a centred label there hangs half
 * of itself outside the card.
 */
function Marker({ left, top, label, caption, emphasis = false }: MarkerProps) {
  const shift = left > 70 ? 'translateX(-100%)' : left < 30 ? 'translateX(0)' : 'translateX(-50%)';

  return (
    <>
      <span
        className={`pointer-events-none absolute z-10 block -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-panel-bg ${
          emphasis ? 'h-2.5 w-2.5 bg-accent' : 'h-2 w-2 bg-accent/70'
        }`}
        style={{ left: `${left}%`, top: `${top}%` }}
      />
      <span
        className="pointer-events-none absolute z-10 flex items-baseline gap-1 pb-1.5 whitespace-nowrap"
        style={{ left: `${left}%`, top: `${top}%`, transform: `${shift} translateY(-100%)` }}
      >
        <span
          className={`text-xs leading-none font-semibold tabular-nums ${
            emphasis ? 'text-accent-fg' : 'text-text-secondary'
          }`}
        >
          {label}
        </span>
        {caption !== undefined && <span className="text-micro text-text-muted">{caption}</span>}
      </span>
    </>
  );
}
