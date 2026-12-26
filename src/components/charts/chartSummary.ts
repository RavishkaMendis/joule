// One spoken sentence per chart, for screen readers. Pure, so it is tested.

import { formatDate } from '../../lib/localDate';
import { formatNumber } from '../../lib/format';

export function seriesSummary(
  name: string,
  points: { date: string; value: number }[],
  unit: string,
  decimals = 0
): string {
  if (points.length === 0) return `${name}: nothing to show yet.`;
  const first = points[0];
  const last = points[points.length - 1];
  const at = (p: { date: string; value: number }) =>
    `${formatNumber(p.value, decimals)} ${unit} on ${formatDate(p.date, { weekday: false })}`;
  if (points.length === 1) return `${name}: ${at(first)}.`;
  return `${name}: from ${at(first)} to ${at(last)}.`;
}
