// A backup is a file, and a file can be truncated, hand edited or written by an
// old build with a bug. This checks every row against the real table shapes
// before anything is wiped, so one bad row is left out instead of crashing the
// app (or the whole restore) later.

import type { Database } from '../../db/database';
import { isValidLocalISO } from '../localDate';
import { isPlausibleWeightKg } from '../profileLimits';
import { MAX_MEMORY_ITEMS, MAX_MEMORY_TEXT_CHARS } from '../coach/memory';
import type { BackupSnapshot } from './snapshot';

type Row = Record<string, unknown>;

/** Parents before children, so a child can be checked against what survived. */
const TABLES = [
  'day_intake',
  'weight_log',
  'external_estimate',
  'food_entry',
  'saved_food',
  'food_nutrient',
  'pot',
  'pot_container',
  'exercise',
  'workout_session',
  'workout_set',
  'workout_set_segment',
  'workout_session_exercise',
  'routine',
  'routine_exercise',
  'program',
  'program_day',
  'program_exercise',
  'program_substitution',
  'supplement',
  'supplement_log',
  'user_profile',
  'meal_template',
  'template_item',
  'coach_message',
  'coach_memory',
] as const;

type ColumnInfo = { name: string; type: string; notnull: number; dflt_value: string | null; pk: number };
type ForeignKey = { table: string; from: string; to: string };

const isObject = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parsesAsJson(text: unknown, test: (value: unknown) => boolean): boolean {
  if (typeof text !== 'string') return false;
  try {
    return test(JSON.parse(text));
  } catch {
    return false;
  }
}

/** A row with each value fitting its column, or null when the row can't be used. */
function cleanRow(row: unknown, columns: ColumnInfo[]): Row | null {
  if (!isObject(row)) return null;
  const out: Row = {};
  for (const column of columns) {
    const required = column.pk > 0 || (column.notnull === 1 && column.dflt_value === null);
    let value = row[column.name];
    if (value === undefined) {
      if (required) return null;
      // Left missing for columns with a default: the restore fills those in.
      if (column.dflt_value === null) out[column.name] = null;
      continue;
    }
    if (typeof value === 'boolean') value = value ? 1 : 0;
    if (value !== null) {
      const numeric = /INT|REAL/i.test(column.type);
      if (numeric ? !finite(value) : typeof value !== 'string') value = null;
    }
    if (value === null && (required || column.notnull === 1)) return null;
    if (required && value === '') return null;
    if (column.name === 'date' && (typeof value !== 'string' || !isValidLocalISO(value))) return null;
    out[column.name] = value;
  }
  return out;
}

/** Table rules the column types can't express. */
const EXTRA_RULES: Partial<Record<(typeof TABLES)[number], (row: Row) => Row | null>> = {
  weight_log: (r) => (isPlausibleWeightKg(r.weight_kg as number) ? r : null),
  user_profile: (r) =>
    ['male', 'female'].includes(r.sex as string) &&
    ['cut', 'maintain', 'gain'].includes(r.goal as string) &&
    ['sedentary', 'lightly_active', 'moderately_active', 'very_active'].includes(r.activity_seed as string) &&
    finite(r.height_cm) &&
    finite(r.birth_year) &&
    finite(r.rate_kg_per_week)
      ? r
      : null,
  pot: (r) => (parsesAsJson(r.ingredients, Array.isArray) ? r : { ...r, ingredients: '[]' }),
  coach_message: (r) => (r.role === 'user' || r.role === 'assistant' ? r : null),
  program_exercise: (r) => {
    const amrap = r.prescription_type === 'amrap';
    if (amrap) return r.rep_low === null && r.rep_high === null ? r : null;
    return finite(r.rep_low) && finite(r.rep_high) && r.rep_low <= r.rep_high ? r : null;
  },
};

/** The coach's normal limits (lib/coach/memory): newest notes win. */
function clampMemory(rows: Row[]): Row[] {
  return [...rows]
    .sort((a, b) => (a.created_at as number) - (b.created_at as number))
    .slice(-MAX_MEMORY_ITEMS)
    .map((r) => {
      const text = (r.text as string).replace(/\s+/g, ' ').trim();
      return { ...r, text: text.length > MAX_MEMORY_TEXT_CHARS ? `${text.slice(0, MAX_MEMORY_TEXT_CHARS - 1)}…` : text };
    });
}

function cleanSingleton<T>(value: T | null | undefined, numbers: string[], texts: string[] = []): T | null | undefined {
  if (value === undefined || value === null) return value;
  const row = value as Row;
  if (!isObject(row) || !numbers.every((k) => finite(row[k])) || !texts.every((k) => typeof row[k] === 'string')) return null;
  return value;
}

export type Sanitized = { snapshot: BackupSnapshot; skipped: number };

/** `db` must already have every table the app owns (the restore ensures that). */
export async function sanitizeSnapshot(db: Database, snapshot: BackupSnapshot): Promise<Sanitized> {
  const source = snapshot as unknown as Row;
  const out: Row = { ...source };
  const ids = new Map<string, Set<unknown>>();
  let skipped = 0;

  for (const table of TABLES) {
    const rows = source[table];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) throw new Error('This file is damaged, so nothing was changed.');
    const columns = await db.getAllAsync<ColumnInfo>(`PRAGMA table_info(${table})`);
    const foreignKeys = await db.getAllAsync<ForeignKey>(`PRAGMA foreign_key_list(${table})`);
    const keys = columns.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
    const byKey = new Map<unknown, Row>();
    let kept: Row[] = [];

    for (const raw of rows) {
      let row = cleanRow(raw, columns);
      if (row) row = EXTRA_RULES[table]?.(row) ?? (EXTRA_RULES[table] ? null : row);
      const orphan =
        row !== null &&
        foreignKeys.some((fk) => {
          const value = row![fk.from];
          const parents = ids.get(fk.table);
          return value !== null && value !== undefined && parents !== undefined && !parents.has(value);
        });
      if (!row || orphan) continue;
      if (keys.length > 0) byKey.set(JSON.stringify(keys.map((k) => row![k.name])), row);
      else kept.push(row);
    }
    if (keys.length > 0) kept = [...byKey.values()];
    if (table === 'coach_memory') kept = clampMemory(kept);
    skipped += rows.length - kept.length;
    out[table] = kept;
    ids.set(table, new Set(kept.map((r) => r.id)));
  }

  const target = cleanSingleton(snapshot.app_target_snapshot, ['target_kcal', 'protein_g', 'fat_g', 'carbs_g', 'accepted_at']);
  out.app_target_snapshot =
    target && target.rail_reason_json !== null && !parsesAsJson(target.rail_reason_json, isObject)
      ? { ...target, rail_reason_json: null }
      : target;
  out.app_target_override = cleanSingleton(snapshot.app_target_override, [
    'target_kcal',
    'protein_g',
    'fat_g',
    'carbs_g',
    'updated_at',
  ]);
  out.app_household_prefs = cleanSingleton(snapshot.app_household_prefs, [], ['who_cooks']);
  out.app_checkin_history = cleanSingleton(
    snapshot.app_checkin_history,
    [
      'tdee',
      'confidence_low',
      'confidence_high',
      'trend_kg_per_week',
      'smoothed_weight_kg',
      'days_of_data',
      'logged_days_in_window',
      'goal_rate_kg_per_week',
      'recorded_at',
    ],
    ['data_quality']
  );

  return { snapshot: out as unknown as BackupSnapshot, skipped };
}
