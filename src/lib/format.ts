// Number formatting for people. Use these instead of inline toFixed/template
// strings, so "2,329", "170 g" and "−0.4 kg" look the same on every screen.
// Display only: never feed a formatted value back into arithmetic.

const MINUS = '\u2212';

/** "2,329" / "80.4". Fixed decimals, thousands separators, a real minus sign. "—" for anything not finite. */
export function formatNumber(value: number | null | undefined, decimals = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const fixed = Math.abs(value).toFixed(decimals);
  const [whole, frac] = fixed.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const negative = value < 0 && Number(fixed) !== 0;
  return `${negative ? MINUS : ''}${grouped}${frac ? `.${frac}` : ''}`;
}

/** "+103" / "−36" / "0" — for changes, where the direction is the point. */
export function formatSigned(value: number | null | undefined, decimals = 0): string {
  const s = formatNumber(value, decimals);
  if (s === '—' || value === null || value === undefined) return s;
  return value > 0 && Number(value.toFixed(decimals)) !== 0 ? `+${s}` : s;
}

/** "390 kcal" */
export const formatKcal = (v: number | null | undefined): string => `${formatNumber(v)} kcal`;

/** "170 g" — a space before the unit, everywhere. */
export const formatGrams = (v: number | null | undefined, decimals = 0): string => `${formatNumber(v, decimals)} g`;

/** "80.4 kg" — bodyweight always shows one decimal, so a column of weights lines up. */
export const formatWeightKg = (v: number | null | undefined): string => `${formatNumber(v, 1)} kg`;

/** Lifted weight: "80 kg", "32.5 kg" — decimals only when there are any. */
export function formatLoadKg(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const r = Math.round(v * 100) / 100;
  return `${formatNumber(r, Number.isInteger(r) ? 0 : Number.isInteger(r * 10) ? 1 : 2)} kg`;
}
