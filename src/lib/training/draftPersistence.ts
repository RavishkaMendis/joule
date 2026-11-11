// ═══════════════════════════════════════════════════════════════════════
// draftPersistence — the typed-but-unticked rows of a live workout, written
// to the database so a killed app does not lose them.
//
// Drafts are NOT sets. Restoring them restores text boxes and greyed
// placeholders; nothing reaches the log, a volume total or a PR until a row
// is ticked, exactly as before.
//
// Parsing is defensive: the blob is data the app wrote, but a half-written
// or older-shape value must degrade to "no drafts", never crash the logger.
// ═══════════════════════════════════════════════════════════════════════

import type { DraftRow } from './sessionRows';
import type { SetKind } from './setKind';

export type DraftMap = Record<string, DraftRow[]>;

const KINDS: readonly SetKind[] = ['normal', 'warmup', 'drop', 'failure'];

/** Is there anything worth keeping? True when any row has typed text. */
export function hasTypedText(drafts: DraftMap): boolean {
  return Object.values(drafts).some((rows) => rows.some((r) => r.kgText.trim().length > 0 || r.repsText.trim().length > 0));
}

/** JSON to store, or null when nothing was typed (the stored blob should then be cleared). */
export function serializeDrafts(drafts: DraftMap): string | null {
  return hasTypedText(drafts) ? JSON.stringify(drafts) : null;
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function parseDrafts(json: string | null | undefined): DraftMap {
  if (!json) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return {};
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: DraftMap = {};
  for (const [exerciseId, rows] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(rows)) continue;
    const clean: DraftRow[] = [];
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      const o = r as Record<string, unknown>;
      if (typeof o.key !== 'string' || typeof o.kgText !== 'string' || typeof o.repsText !== 'string') continue;
      const kind = KINDS.includes(o.kind as SetKind) ? (o.kind as SetKind) : 'normal';
      const row: DraftRow = {
        key: o.key,
        kind,
        kgText: o.kgText,
        repsText: o.repsText,
        placeholderKg: numOrNull(o.placeholderKg),
        placeholderReps: numOrNull(o.placeholderReps),
      };
      if (typeof o.parentSetId === 'string') row.parentSetId = o.parentSetId;
      clean.push(row);
    }
    out[exerciseId] = clean;
  }
  return out;
}

/**
 * Drop what no longer fits the session: drafts for an exercise that has been
 * removed, and drop-segment drafts whose parent set was deleted meanwhile.
 */
export function sanitizeDrafts(drafts: DraftMap, setIdsByExercise: Map<string, Set<string>>): DraftMap {
  const out: DraftMap = {};
  for (const [exerciseId, rows] of Object.entries(drafts)) {
    const sets = setIdsByExercise.get(exerciseId);
    if (!sets) continue;
    out[exerciseId] = rows.filter((r) => !r.parentSetId || sets.has(r.parentSetId));
  }
  return out;
}
