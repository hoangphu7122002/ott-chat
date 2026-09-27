import { proportionalScale } from '@web/modules/analytics/model';

const HEIGHT = 100;
const BAR_WIDTH = 32;
const GAP = 16;

export interface BarChartCategory {
  readonly label: string;
  readonly count: number;
}

export interface BarChartProps {
  categories: readonly BarChartCategory[];
}

/**
 * FR-6.3 (distribution by content type) and FR-6.5 (reaction counts by type).
 * Same hand-rolled-SVG argument as `LineChart` — a handful of bars is a
 * `<rect>` per category, no library.
 */
export function BarChart({ categories }: BarChartProps) {
  const heights = proportionalScale(
    categories.map((c) => c.count),
    HEIGHT,
  );
  const width = categories.length * (BAR_WIDTH + GAP);

  return (
    <svg viewBox={`0 0 ${width} ${HEIGHT + 20}`} className="h-32 w-full" role="img" aria-label="bar chart">
      {categories.map((category, index) => {
        const height = heights[index] ?? 0;
        const x = index * (BAR_WIDTH + GAP);
        return (
          <g key={category.label}>
            <rect
              rx={4}
              x={x}
              y={HEIGHT - height}
              width={BAR_WIDTH}
              height={height}
              className="fill-accent"
            />
            <text
              x={x + BAR_WIDTH / 2}
              y={HEIGHT + 14}
              textAnchor="middle"
              className="fill-text-secondary text-[10px]"
            >
              {category.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
