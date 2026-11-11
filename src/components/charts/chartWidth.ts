// The drawable width of an SVG chart inside a chart panel: the screen minus
// the screen gutter and the panel's own padding, both sides. The charts used
// to hard-code 320, which left a dead strip on wide phones and clipped on
// narrow ones.

import { useWindowDimensions } from 'react-native';
import { spacing } from '../../lib/theme';

/** Panel chrome the SVG sits inside: gutter + inner padding on each side. */
export const CHART_PANEL_INSET = (spacing.gutter + spacing.md) * 2;

export function useChartWidth(): number {
  const { width } = useWindowDimensions();
  return Math.max(Math.round(width - CHART_PANEL_INSET), 200);
}
