// ChartGrid — faint horizontal gridlines with tabular y-axis labels, shared
// by the line/bar charts so every panel reads the same way. Drawn inside the
// chart's own <Svg>, under the data. The label column is the chart's left
// padding (`CHART_GRID_LEFT`).

import { G, Line, Text as SvgText } from 'react-native-svg';
import { colors, fonts } from '../../lib/theme';
import { formatNumber } from '../../lib/format';

/** Left padding a chart needs to leave for the y-axis labels. */
export const CHART_GRID_LEFT = 40;

type Props = {
  /** Data domain [min, max] shown on the y axis. */
  domain: readonly [number, number];
  yScale: (v: number) => number;
  width: number;
  /** Right padding of the chart. */
  right: number;
  /** How many gridlines (including top and bottom). */
  lines?: number;
  format?: (v: number) => string;
};

const defaultFormat = (v: number) => formatNumber(v);

export function ChartGrid({ domain, yScale, width, right, lines = 3, format = defaultFormat }: Props) {
  const [lo, hi] = domain;
  const ticks = Array.from({ length: lines }, (_, i) => lo + ((hi - lo) * i) / Math.max(lines - 1, 1));
  return (
    <>
      {ticks.map((v) => {
        const y = yScale(v);
        return (
          <G key={v}>
            <Line x1={CHART_GRID_LEFT} x2={width - right} y1={y} y2={y} stroke={colors.border} strokeWidth={1} />
            <SvgText
              x={CHART_GRID_LEFT - 6}
              y={y + 3.5}
              fontSize={10}
              fontFamily={fonts.regular}
              fill={colors.textTertiary}
              textAnchor="end"
            >
              {format(v)}
            </SvgText>
          </G>
        );
      })}
    </>
  );
}
