// ═══════════════════════════════════════════════════════════════════════
// sessionRows — turns one exercise's logged sets plus its uncompleted draft
// rows into the flat, ordered list the set table renders.
//
// Order: every logged set in order, each immediately followed by its drop
// segments, any pending segment draft, and (for a drop-kind set with nothing
// pending) an "add drop" affordance; then the draft rows for further sets.
//
// The badge numbers working sets 1, 2, 3 and lets warm-ups be W without
// consuming a number, so the first working set is always "1". "Previous"
// matches by class (warm-up vs working) and ordinal, see previousSets.ts.
// ═══════════════════════════════════════════════════════════════════════

import type { WorkoutSetRow, WorkoutSetSegmentRow } from '../../db/types';
import { kindBadge, kindOfSet, type SetKind } from './setKind';
import { previousLabel } from './draftRows';
import { previousForRow, type PreviousSegment, type PreviousSet } from './previousSets';
import { formatKg } from './finishSummary';
import { formatPerformance } from './exerciseType';
import type { ExerciseType } from '../../db/types';

export type DraftRow = {
  key: string;
  kind: SetKind;
  kgText: string;
  repsText: string;
  placeholderKg: number | null;
  placeholderReps: number | null;
  /** Set only for a pending drop segment of that logged set. */
  parentSetId?: string;
};

export type RowItem =
  | {
      type: 'set';
      key: string;
      completed: boolean;
      kind: SetKind;
      badge: string;
      setId: string | null;
      draftKey: string | null;
      previousText: string | null;
      /** The previous set itself, for "tap Previous to fill". */
      previous: PreviousSet | null;
      kg: string;
      reps: string;
      placeholderKg: number | null;
      placeholderReps: number | null;
    }
  | {
      type: 'segment';
      key: string;
      completed: boolean;
      parentSetId: string;
      segmentId: string | null;
      draftKey: string | null;
      previousText: string | null;
      kg: string;
      reps: string;
      placeholderKg: number | null;
      placeholderReps: number | null;
    }
  | {
      type: 'addDrop';
      key: string;
      setId: string;
      /** Weight of the segment (or set) directly above, the basis for the placeholder. */
      weightAboveKg: number;
      /** Last time's matching drop, if any. */
      previousSegment: PreviousSegment | null;
    };

type LoggedSet = { row: WorkoutSetRow; segments: WorkoutSetSegmentRow[] };

export function buildRows(sets: LoggedSet[], previous: PreviousSet[], drafts: DraftRow[], exerciseType: ExerciseType = 'weight_reps'): RowItem[] {
  const out: RowItem[] = [];
  let workingOrdinal = 0; // 1-based display number
  let warmupSeen = 0;
  let workingSeen = 0;

  const nextClass = (kind: SetKind) => {
    if (kind === 'warmup') return { ordinal: warmupSeen++, number: 0 };
    workingOrdinal += 1;
    return { ordinal: workingSeen++, number: workingOrdinal };
  };

  for (const { row, segments } of sets) {
    const kind = kindOfSet(row);
    const { ordinal, number } = nextClass(kind);
    const prev = previousForRow(previous, kind, ordinal);
    out.push({
      type: 'set',
      key: `set:${row.id}`,
      completed: true,
      kind,
      badge: kindBadge(kind, number),
      setId: row.id,
      draftKey: null,
      previousText: previousLabel(prev, exerciseType),
      previous: prev,
      kg: formatKg(row.weight_kg),
      reps: String(row.reps),
      placeholderKg: null,
      placeholderReps: null,
    });
    segments.forEach((seg, i) => {
      const prevSeg = prev?.segments[i] ?? null;
      out.push({
        type: 'segment',
        key: `seg:${seg.id}`,
        completed: true,
        parentSetId: row.id,
        segmentId: seg.id,
        draftKey: null,
        previousText: prevSeg ? formatPerformance(exerciseType, prevSeg.weightKg, prevSeg.reps) : null,
        kg: formatKg(seg.weight_kg),
        reps: String(seg.reps),
        placeholderKg: null,
        placeholderReps: null,
      });
    });
    const pending = drafts.filter((d) => d.parentSetId === row.id);
    for (const d of pending) {
      const prevSeg = prev?.segments[segments.length] ?? null;
      out.push({
        type: 'segment',
        key: `draft:${d.key}`,
        completed: false,
        parentSetId: row.id,
        segmentId: null,
        draftKey: d.key,
        previousText: prevSeg ? formatPerformance(exerciseType, prevSeg.weightKg, prevSeg.reps) : null,
        kg: d.kgText,
        reps: d.repsText,
        placeholderKg: d.placeholderKg,
        placeholderReps: d.placeholderReps,
      });
    }
    if (kind === 'drop' && pending.length === 0) {
      const last = segments[segments.length - 1];
      out.push({
        type: 'addDrop',
        key: `adddrop:${row.id}`,
        setId: row.id,
        weightAboveKg: last ? last.weight_kg : row.weight_kg,
        previousSegment: prev?.segments[segments.length] ?? null,
      });
    }
  }

  for (const d of drafts.filter((x) => !x.parentSetId)) {
    const { ordinal, number } = nextClass(d.kind);
    const prev = previousForRow(previous, d.kind, ordinal);
    out.push({
      type: 'set',
      key: `draft:${d.key}`,
      completed: false,
      kind: d.kind,
      badge: kindBadge(d.kind, number),
      setId: null,
      draftKey: d.key,
      previousText: previousLabel(prev, exerciseType),
      previous: prev,
      kg: d.kgText,
      reps: d.repsText,
      placeholderKg: d.placeholderKg,
      placeholderReps: d.placeholderReps,
    });
  }
  return out;
}
