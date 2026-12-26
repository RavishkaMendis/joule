// ═══════════════════════════════════════════════════════════════════════
// EXPORT / IMPORT — PRD §12
//
// "Export: full JSON dump + per-table CSV, via share sheet. Available
// from day one. Import: generic CSV for weight_log and day_intake."
// "The point of this app is escaping a subscription. Don't build a new
// prison."
//
// This module only builds the strings/objects; wiring to the OS share
// sheet (expo-sharing) is a screens/App concern outside src/db and
// src/lib, so it is deliberately not done here.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from './database';
import { toCsv, parseCsv } from '../lib/csv';
import * as intakeRepo from './repositories/intakeRepo';
import { inTransaction } from '../lib/transaction';
import { UserError } from '../lib/userError';
import { formatDate, isValidLocalISO, todayLocalISO } from '../lib/localDate';
import { isPlausibleWeightKg, WEIGHT_KG } from '../lib/profileLimits';
import type {
  DayIntakeRow,
  WeightLogRow,
  ExternalEstimateRow,
  FoodEntryRow,
  SavedFoodRow,
  PotRow,
  PotContainerRow,
  SupplementRow,
  SupplementLogRow,
  ExerciseRow,
  WorkoutSessionRow,
  WorkoutSetRow,
  WorkoutSetSegmentRow,
  ProgramRow,
  ProgramDayRow,
  ProgramExerciseRow,
  ProgramSubstitutionRow,
  UserProfileRow,
  WorkoutSessionExerciseRow,
  RoutineRow,
  RoutineExerciseRow,
  MealTemplateRow,
  TemplateItemRow,
} from './types';
import type { FoodNutrientRow } from './repositories/nutrientRepo';
import type { CoachMessageRow, CoachMemoryRow } from './repositories/coachRepo';

export type FullExport = {
  exported_at: string; // ISO timestamp
  schema_version: number;
  day_intake: DayIntakeRow[];
  weight_log: WeightLogRow[];
  external_estimate: ExternalEstimateRow[];
  food_entry: FoodEntryRow[];
  saved_food: SavedFoodRow[];
  pot: PotRow[];
  // Schema v6 (pot meal-prep container/tare support) — see schema.ts's v6
  // header. Never read by src/engine; included so a restore doesn't
  // silently lose saved container weights.
  pot_container: PotContainerRow[];
  // Schema v4 (strength training) — see schema.ts's v4 header. Never read
  // by src/engine; included here purely so a restore onto a new/wiped
  // device doesn't silently lose training history (the gap this change
  // closes).
  exercise: ExerciseRow[];
  workout_session: WorkoutSessionRow[];
  workout_set: WorkoutSetRow[];
  // Schema v7 addition — drop/myo-rep/partials segments. Never read by
  // src/engine; included so a restore doesn't silently drop a logged
  // drop set's later, lighter segments.
  workout_set_segment: WorkoutSetSegmentRow[];
  // Schema v7 (training programs/templates) — see schema.ts's v7 header.
  // Never read by src/engine; included so a restore doesn't silently lose
  // a user's defined programs/days/exercises/substitutions.
  program: ProgramRow[];
  program_day: ProgramDayRow[];
  program_exercise: ProgramExerciseRow[];
  program_substitution: ProgramSubstitutionRow[];
  supplement: SupplementRow[];
  // Schema v5 addition — adherence history. Never read by src/engine.
  supplement_log: SupplementLogRow[];
  user_profile: UserProfileRow[];
  // Schema v8 (meal templates) — see schema.ts's v8 header. Never read by
  // src/engine; included so a restore doesn't silently lose saved
  // templates, matching every prior post-launch table addition above.
  meal_template: MealTemplateRow[];
  template_item: TemplateItemRow[];
  // Schema v10 (micronutrients) — see schema.ts's v10 header. Per-100g
  // amounts keyed to a food_entry or saved_food; never read by src/engine.
  // Included so a restore doesn't silently drop every nutrient value.
  food_nutrient: FoodNutrientRow[];
  // Schema v12 (workout logger) — one slot per exercise in a session (order
  // + note). Never read by src/engine. Without it a restored session keeps
  // its sets but loses its exercise order, notes and empty planned slots.
  workout_session_exercise: WorkoutSessionExerciseRow[];
  // Schema v13 (routines) — saved routines and their exercise lists. Never
  // read by src/engine. `workout_session_draft` (also v13) is deliberately
  // NOT here: it is an ephemeral autosave of an in-progress workout,
  // recreated on the next edit, and restoring a stale one onto another
  // device would resurrect a half-logged session nobody is doing.
  routine: RoutineRow[];
  routine_exercise: RoutineExerciseRow[];
  // Schema v11 (AI coach) — the transcript and the durable memory list.
  // Never read by src/engine. `progress_photo` rows are deliberately NOT
  // here and neither are the image files: a row without its file is a
  // broken thumbnail, so a restored coach_message.photo_ids entry simply
  // resolves to "photo is gone" (the coach UI already renders that).
  // `coach_setting` (the one-time AI-service acknowledgement) is also left
  // out on purpose: consent is per install, not something a backup grants.
  coach_message: CoachMessageRow[];
  coach_memory: CoachMemoryRow[];
};

const TABLE_COLUMNS = {
  day_intake: ['date', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'is_complete'],
  weight_log: ['date', 'weight_kg', 'confounder', 'source'],
  external_estimate: ['date', 'source', 'tdee_est', 'active_kcal', 'steps', 'sleep_minutes', 'readiness'],
  food_entry: [
    'id',
    'date',
    'logged_at',
    'name',
    'grams',
    'kcal',
    'protein_g',
    'carbs_g',
    'fat_g',
    'source',
    'confidence',
    'pot_id',
    'raw_input',
    'meal_type',
    'meal_group_id',
    'meal_name',
    'tare_g',
    'photo_scale',
    'pot_fraction',
  ],
  saved_food: [
    'id',
    'name',
    'barcode',
    'kcal_per_100g',
    'protein_per_100g',
    'carbs_per_100g',
    'fat_per_100g',
    'default_grams',
    'use_count',
    'last_used',
    'confidence',
  ],
  pot: [
    'id',
    'name',
    'created_at',
    'total_weight_g',
    'remaining_g',
    'kcal_per_g',
    'protein_per_g',
    'carbs_per_g',
    'fat_per_g',
    'ingredients',
    'is_active',
    'servings',
    'remaining_fraction',
  ],
  pot_container: ['id', 'name', 'tare_g', 'use_count', 'last_used'],
  exercise: ['id', 'name', 'category', 'equipment', 'is_custom', 'is_archived', 'secondary_muscles', 'exercise_type'],
  workout_session: ['id', 'date', 'name', 'started_at', 'notes', 'program_day_id', 'ended_at'],
  workout_set: [
    'id',
    'session_id',
    'exercise_id',
    'set_index',
    'weight_kg',
    'reps',
    'rpe',
    'is_warmup',
    'logged_at',
    'set_type',
  ],
  workout_set_segment: ['id', 'workout_set_id', 'segment_index', 'weight_kg', 'reps'],
  program: ['id', 'name', 'description', 'is_active', 'created_at'],
  program_day: ['id', 'program_id', 'order_index', 'label'],
  program_exercise: [
    'id',
    'program_day_id',
    'exercise_id',
    'order_index',
    'target_sets',
    'prescription_type',
    'rep_low',
    'rep_high',
    'target_rir',
    'rest_seconds',
    'cues',
    'demo_url',
  ],
  program_substitution: ['id', 'program_exercise_id', 'exercise_id', 'note'],
  supplement: ['id', 'name', 'dose', 'schedule', 'kcal', 'protein_g', 'unit', 'notes', 'is_active', 'created_at'],
  supplement_log: ['id', 'supplement_id', 'date', 'logged_at', 'food_entry_id'],
  user_profile: [
    'id',
    'height_cm',
    'birth_year',
    'sex',
    'goal',
    'rate_kg_per_week',
    'activity_seed',
    'protein_override',
    'units',
  ],
  meal_template: ['id', 'name', 'created_at', 'use_count', 'last_used'],
  template_item: [
    'id',
    'meal_template_id',
    'order_index',
    'name',
    'grams',
    'kcal_per_100g',
    'protein_per_100g',
    'carbs_per_100g',
    'fat_per_100g',
    'confidence',
    'source',
  ],
  food_nutrient: ['food_entry_id', 'saved_food_id', 'nutrient_id', 'amount_per_100g', 'source'],
  workout_session_exercise: ['id', 'session_id', 'exercise_id', 'position', 'note', 'superset_group'],
  routine: ['id', 'name', 'created_at', 'last_used_at'],
  routine_exercise: ['id', 'routine_id', 'exercise_id', 'position', 'superset_group'],
  coach_message: ['id', 'role', 'text', 'created_at', 'photo_ids'],
  coach_memory: ['id', 'text', 'created_at'],
} as const satisfies Record<keyof Omit<FullExport, 'exported_at' | 'schema_version'>, readonly string[]>;

type TableName = keyof typeof TABLE_COLUMNS;

async function fetchAll<T>(db: Database, table: TableName): Promise<T[]> {
  return db.getAllAsync<T>(`SELECT * FROM ${table}`);
}

/** Build a full JSON dump of every table (PRD §12). */
export async function exportFullJson(db: Database, schemaVersion: number): Promise<FullExport> {
  const [
    day_intake,
    weight_log,
    external_estimate,
    food_entry,
    saved_food,
    pot,
    pot_container,
    exercise,
    workout_session,
    workout_set,
    workout_set_segment,
    program,
    program_day,
    program_exercise,
    program_substitution,
    supplement,
    supplement_log,
    user_profile,
    meal_template,
    template_item,
    food_nutrient,
    workout_session_exercise,
    routine,
    routine_exercise,
    coach_message,
    coach_memory,
  ] = await Promise.all([
    fetchAll<DayIntakeRow>(db, 'day_intake'),
    fetchAll<WeightLogRow>(db, 'weight_log'),
    fetchAll<ExternalEstimateRow>(db, 'external_estimate'),
    fetchAll<FoodEntryRow>(db, 'food_entry'),
    fetchAll<SavedFoodRow>(db, 'saved_food'),
    fetchAll<PotRow>(db, 'pot'),
    fetchAll<PotContainerRow>(db, 'pot_container'),
    fetchAll<ExerciseRow>(db, 'exercise'),
    fetchAll<WorkoutSessionRow>(db, 'workout_session'),
    fetchAll<WorkoutSetRow>(db, 'workout_set'),
    fetchAll<WorkoutSetSegmentRow>(db, 'workout_set_segment'),
    fetchAll<ProgramRow>(db, 'program'),
    fetchAll<ProgramDayRow>(db, 'program_day'),
    fetchAll<ProgramExerciseRow>(db, 'program_exercise'),
    fetchAll<ProgramSubstitutionRow>(db, 'program_substitution'),
    fetchAll<SupplementRow>(db, 'supplement'),
    fetchAll<SupplementLogRow>(db, 'supplement_log'),
    fetchAll<UserProfileRow>(db, 'user_profile'),
    fetchAll<MealTemplateRow>(db, 'meal_template'),
    fetchAll<TemplateItemRow>(db, 'template_item'),
    fetchAll<FoodNutrientRow>(db, 'food_nutrient'),
    fetchAll<WorkoutSessionExerciseRow>(db, 'workout_session_exercise'),
    fetchAll<RoutineRow>(db, 'routine'),
    fetchAll<RoutineExerciseRow>(db, 'routine_exercise'),
    fetchAll<CoachMessageRow>(db, 'coach_message'),
    fetchAll<CoachMemoryRow>(db, 'coach_memory'),
  ]);

  return {
    exported_at: new Date().toISOString(),
    schema_version: schemaVersion,
    day_intake,
    weight_log,
    external_estimate,
    food_entry,
    saved_food,
    pot,
    pot_container,
    exercise,
    workout_session,
    workout_set,
    workout_set_segment,
    program,
    program_day,
    program_exercise,
    program_substitution,
    supplement,
    supplement_log,
    user_profile,
    meal_template,
    template_item,
    food_nutrient,
    workout_session_exercise,
    routine,
    routine_exercise,
    coach_message,
    coach_memory,
  };
}

/** Build a CSV string for a single table. */
export async function exportTableCsv(db: Database, table: TableName): Promise<string> {
  const rows = await fetchAll<Record<string, unknown>>(db, table);
  return toCsv(rows, TABLE_COLUMNS[table]);
}

/** Build CSV strings for every table, keyed by table name (one file per table, PRD §12). */
export async function exportAllCsv(db: Database): Promise<Record<TableName, string>> {
  const entries = await Promise.all(
    (Object.keys(TABLE_COLUMNS) as TableName[]).map(async (table) => [table, await exportTableCsv(db, table)] as const)
  );
  return Object.fromEntries(entries) as Record<TableName, string>;
}

// ─── Import ──────────────────────────────────────────────────────────────
//
// Two steps: `plan…` reads the file and says what would happen, `commitImport`
// does it, in one transaction. A day that already has data is never touched,
// so importing your own export twice can't double a day.

export type ImportResult = {
  table: 'weight_log' | 'day_intake';
  rowsImported: number;
  /** Days left alone because Joule already has them. */
  skippedExisting: number;
  errors: string[];
};

type WeightImportRow = { date: string; weight_kg: number; confounder: string | null; source: string };
type IntakeImportRow = { date: string; kcal: number; protein_g: number; carbs_g: number; fat_g: number; is_complete: number };

export type ImportPlan = { skippedExisting: number; errors: string[] } & (
  | { table: 'weight_log'; rows: WeightImportRow[] }
  | { table: 'day_intake'; rows: IntakeImportRow[] }
);

/** A day's total past these is a typo or the wrong column. */
const MAX_DAY_KCAL = 20000;
const MAX_DAY_MACRO_G = 2000;

/** Header names trimmed and lower-cased, and Excel's byte-order mark removed. */
function readCsv(csvText: string, required: string[]): Record<string, string>[] {
  const rows = parseCsv(csvText.replace(/^\uFEFF/, '')).map((row) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v.trim()]))
  );
  const missing = required.filter((column) => rows.length > 0 && !(column in rows[0]));
  if (rows.length === 0) throw new UserError('That file has no rows in it.');
  if (missing.length > 0) {
    throw new UserError(`That file needs columns called ${required.join(' and ')}. Missing: ${missing.join(', ')}.`);
  }
  return rows;
}

function checkDate(date: string, line: number, errors: string[]): boolean {
  if (!isValidLocalISO(date)) {
    errors.push(`Row ${line}: the date needs to look like 2026-12-31.`);
    return false;
  }
  if (date > todayLocalISO()) {
    errors.push(`Row ${line}: the date is in the future.`);
    return false;
  }
  return true;
}

/** null for a blank cell, NaN for one that isn't a number. */
const cell = (value: string | undefined): number | null => (value === undefined || value === '' ? null : Number(value));

export async function planWeightImport(db: Database, csvText: string): Promise<ImportPlan> {
  const parsed = readCsv(csvText, ['date', 'weight_kg']);
  const have = new Set((await db.getAllAsync<{ date: string }>('SELECT date FROM weight_log')).map((r) => r.date));
  const seen = new Set<string>();
  const rows: WeightImportRow[] = [];
  const errors: string[] = [];
  let skippedExisting = 0;

  parsed.forEach((row, i) => {
    const line = i + 2;
    if (!checkDate(row.date, line, errors)) return;
    const weight = cell(row.weight_kg);
    if (weight === null || !isPlausibleWeightKg(weight)) {
      errors.push(`Row ${line} (${row.date}): weight needs to be a number of kilograms between ${WEIGHT_KG.min} and ${WEIGHT_KG.max}.`);
      return;
    }
    if (seen.has(row.date)) {
      errors.push(`Row ${line}: a second weight for ${formatDate(row.date)}. The first one is used.`);
      return;
    }
    seen.add(row.date);
    if (have.has(row.date)) {
      skippedExisting += 1;
      return;
    }
    rows.push({
      date: row.date,
      weight_kg: weight,
      confounder: row.confounder || null,
      source: row.source || 'manual',
    });
  });

  return { table: 'weight_log', rows, skippedExisting, errors };
}

/**
 * ⚠️ kcal is required: a day with no usable energy figure is not a day of zero
 * calories (one phantom zero day corrupts the engine's whole window). Blank
 * macros are 0: they never reach the engine.
 */
export async function planDayIntakeImport(db: Database, csvText: string): Promise<ImportPlan> {
  const parsed = readCsv(csvText, ['date', 'kcal']);
  if ('grams' in parsed[0]) {
    throw new UserError('That looks like the food list, not daily totals. Choose the file with one row per day (day_intake).');
  }
  const have = new Set(
    (
      await db.getAllAsync<{ date: string }>(
        'SELECT date FROM food_entry UNION SELECT date FROM day_intake WHERE kcal > 0'
      )
    ).map((r) => r.date)
  );
  const counts = new Map<string, number>();
  for (const row of parsed) counts.set(row.date, (counts.get(row.date) ?? 0) + 1);

  const rows: IntakeImportRow[] = [];
  const errors: string[] = [];
  let skippedExisting = 0;

  parsed.forEach((row, i) => {
    const line = i + 2;
    if (!checkDate(row.date, line, errors)) return;
    if ((counts.get(row.date) ?? 0) > 1) {
      errors.push(`Row ${line}: ${formatDate(row.date)} is in the file more than once, so it was left out.`);
      return;
    }
    const kcal = cell(row.kcal);
    if (kcal === null || !(kcal >= 0 && kcal <= MAX_DAY_KCAL)) {
      errors.push(`Row ${line} (${row.date}): kcal needs to be a number between 0 and ${MAX_DAY_KCAL}.`);
      return;
    }
    const macros = [row.protein_g, row.carbs_g, row.fat_g].map((v) => cell(v) ?? 0);
    if (!macros.every((m) => m >= 0 && m <= MAX_DAY_MACRO_G)) {
      errors.push(`Row ${line} (${row.date}): protein, carbs and fat need to be grams between 0 and ${MAX_DAY_MACRO_G}.`);
      return;
    }
    if (have.has(row.date)) {
      skippedExisting += 1;
      return;
    }
    const complete = (row.is_complete ?? '').toLowerCase();
    rows.push({
      date: row.date,
      kcal,
      protein_g: macros[0],
      carbs_g: macros[1],
      fat_g: macros[2],
      is_complete: complete === '0' || complete === 'false' ? 0 : 1,
    });
  });

  return { table: 'day_intake', rows, skippedExisting, errors };
}

/**
 * Writes a plan in one transaction.
 *
 * ⚠️ day_intake is a rollup of food_entry, so an imported day becomes ONE food
 * entry (confidence 'medium': a real total, not attributable to an item) and the
 * rollup is derived from it like any other. Writing day_intake directly let the
 * next edit on that date recompute the imported total away.
 */
export async function commitImport(db: Database, plan: ImportPlan): Promise<ImportResult> {
  await inTransaction(db, async () => {
    if (plan.table === 'weight_log') {
      for (const row of plan.rows) {
        // DO NOTHING: a weigh-in logged since the preview wins.
        await db.runAsync(
          'INSERT INTO weight_log (date, weight_kg, confounder, source) VALUES (?, ?, ?, ?) ON CONFLICT(date) DO NOTHING',
          [row.date, row.weight_kg, row.confounder, row.source]
        );
      }
      return;
    }
    for (const row of plan.rows) {
      await db.runAsync(
        `INSERT INTO food_entry
           (id, date, logged_at, name, grams, kcal, protein_g, carbs_g, fat_g, source, confidence, pot_id, raw_input)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, 'manual', 'medium', NULL, ?)
         ON CONFLICT(id) DO NOTHING`,
        [
          `csv_import_day_${row.date}`,
          row.date,
          Date.now(),
          'Imported day total',
          row.kcal,
          row.protein_g,
          row.carbs_g,
          row.fat_g,
          'Imported from a spreadsheet file',
        ]
      );
      await intakeRepo.recomputeDay(db, row.date);
      await db.runAsync('UPDATE day_intake SET is_complete = ? WHERE date = ?', [row.is_complete, row.date]);
    }
  });
  return { table: plan.table, rowsImported: plan.rows.length, skippedExisting: plan.skippedExisting, errors: plan.errors };
}

export async function importWeightLogCsv(db: Database, csvText: string): Promise<ImportResult> {
  return commitImport(db, await planWeightImport(db, csvText));
}

export async function importDayIntakeCsv(db: Database, csvText: string): Promise<ImportResult> {
  return commitImport(db, await planDayIntakeImport(db, csvText));
}
