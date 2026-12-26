// Turning what was typed on the supplement form into numbers, or into the
// sentence that says what to fix. Tracking only: nothing here judges a dose.

import { parseRequiredNumber } from '../numericInput';

export type SupplementFormValues = {
  name: string;
  dose: string;
  scheduleType: 'daily' | 'days_of_week' | 'as_needed';
  days: number[];
  kcal: string;
  proteinG: string;
};

export type SupplementFormResult = { ok: true; kcal: number; protein_g: number } | { ok: false; problem: string };

/** Blank means none. Anything else must be a number that is not negative. */
function optionalAmount(text: string, max: number): number | null {
  if (text.trim() === '') return 0;
  const parsed = parseRequiredNumber(text);
  return parsed.valid && parsed.value >= 0 && parsed.value <= max ? parsed.value : null;
}

export function checkSupplementForm(v: SupplementFormValues): SupplementFormResult {
  if (v.name.trim() === '') return { ok: false, problem: 'Give it a name.' };
  if (v.dose.trim() === '') return { ok: false, problem: 'Enter how much you take, like 1 or 5.' };
  if (v.scheduleType === 'days_of_week' && v.days.length === 0) return { ok: false, problem: 'Pick at least one day.' };
  const kcal = optionalAmount(v.kcal, 5000);
  if (kcal === null) return { ok: false, problem: 'Calories must be a number from 0 to 5,000, or left blank.' };
  const protein = optionalAmount(v.proteinG, 500);
  if (protein === null) return { ok: false, problem: 'Protein must be a number from 0 to 500 g, or left blank.' };
  return { ok: true, kcal, protein_g: protein };
}
