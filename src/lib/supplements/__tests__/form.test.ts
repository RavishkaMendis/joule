import { checkSupplementForm, type SupplementFormValues } from '../form';

const OK: SupplementFormValues = { name: 'Creatine', dose: '5', scheduleType: 'daily', days: [], kcal: '', proteinG: '' };

describe('checkSupplementForm', () => {
  it('treats blank calories as none and accepts a decimal comma', () => {
    expect(checkSupplementForm(OK)).toEqual({ ok: true, kcal: 0, protein_g: 0 });
    expect(checkSupplementForm({ ...OK, proteinG: '2,5' })).toEqual({ ok: true, kcal: 0, protein_g: 2.5 });
  });

  it.each([
    ['no name', { name: ' ' }],
    ['no dose', { dose: '' }],
    ['specific days with none picked', { scheduleType: 'days_of_week' as const }],
    ['negative calories', { kcal: '-5' }],
    ['words for protein', { proteinG: 'lots' }],
  ])('says what to fix: %s', (_label, patch) => {
    expect(checkSupplementForm({ ...OK, ...patch }).ok).toBe(false);
  });
});
