// ═══════════════════════════════════════════════════════════════════════
// SupplementFormScreen — create (no route param) or edit (id set) a
// supplement's regimen (task brief "Feature 1 — Supplements").
//
// Peptides get no special treatment here: they're stored as a
// user-defined supplement with whatever name/dose/unit/schedule the user
// types (task brief: "treat as a user-defined supplement type... store
// what the user types"). There is deliberately no dosing guidance, no
// safety copy, no interaction checking anywhere on this screen — this is
// a personal log, not a medical tool.
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, radii, spacing, type } from '../lib/theme';
import { Button, InfoButton } from '../components/ui';
import { getDatabase } from '../lib/db';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import * as supplementRepo from '../db/repositories/supplementRepo';
import {
  archiveSupplement,
  createSupplement,
  deleteSupplement,
  reactivateSupplement,
  updateSupplement,
} from '../lib/supplements/supplementActions';
import { checkSupplementForm } from '../lib/supplements/form';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';
import { parseSchedule, type ScheduleSpec } from '../lib/supplements/schedule';

type Nav = NativeStackNavigationProp<RootStackParamList, 'SupplementForm'>;
type Route = RouteProp<RootStackParamList, 'SupplementForm'>;

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type ScheduleType = ScheduleSpec['type'];

export function SupplementFormScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const id = route.params?.id;
  const isEditing = id !== undefined;

  const [loading, setLoading] = useState(isEditing);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [dose, setDose] = useState('');
  const [unit, setUnit] = useState('');
  const [scheduleType, setScheduleType] = useState<ScheduleType>('daily');
  const [days, setDays] = useState<number[]>([]);
  const [kcal, setKcal] = useState('');
  const [proteinG, setProteinG] = useState('');
  const [notes, setNotes] = useState('');
  const once = useSingleFlight();
  const [problem, setProblem] = useState<string | null>(null);
  const [archived, setArchived] = useState(false);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!id) return;
    void (async () => {
      const ok = await runAction('open this supplement', async () => {
        const db = await getDatabase();
        const row = await supplementRepo.getSupplement(db, id);
        if (!row) {
          setNotFound(true);
          return;
        }
        setName(row.name);
        setDose(row.dose);
        setUnit(row.unit ?? '');
        const spec = parseSchedule(row.schedule);
        setScheduleType(spec.type);
        setDays(spec.type === 'days_of_week' ? spec.days : []);
        setKcal(row.kcal ? String(row.kcal) : '');
        setProteinG(row.protein_g ? String(row.protein_g) : '');
        setNotes(row.notes ?? '');
        setArchived(row.is_active !== 1);
      });
      // Never show an empty form that would overwrite what's stored.
      if (!ok) setNotFound(true);
      setLoading(false);
    })();
  }, [id]);

  const toggleDay = (d: number) => {
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));
  };

  const buildSchedule = (): ScheduleSpec => {
    if (scheduleType === 'daily') return { type: 'daily' };
    if (scheduleType === 'as_needed') return { type: 'as_needed' };
    return { type: 'days_of_week', days };
  };

  // This screen is a sheet, so failures are shown on it: a toast would sit behind.
  const write = (what: string, action: () => Promise<void>, done: string) =>
    once('write', async () => {
      setSaving(true);
      setProblem(null);
      const ok = await runAction(what, action);
      setSaving(false);
      if (!ok) {
        setProblem(`Couldn’t ${what}. Please try again.`);
        return;
      }
      navigation.goBack();
      showToast(done);
    });

  const handleSave = () => {
    const checked = checkSupplementForm({ name, dose, scheduleType, days, kcal, proteinG });
    if (!checked.ok) {
      setProblem(checked.problem);
      return;
    }
    void write(
      'save this supplement',
      async () => {
        const db = await getDatabase();
        const input = {
          name: name.trim(),
          dose: dose.trim(),
          unit: unit.trim().length > 0 ? unit.trim() : null,
          schedule: buildSchedule(),
          kcal: checked.kcal,
          protein_g: checked.protein_g,
          notes: notes.trim().length > 0 ? notes.trim() : null,
        };
        if (isEditing && id) await updateSupplement(db, id, input);
        else await createSupplement(db, input);
      },
      'Supplement saved'
    );
  };

  const handleToggleArchive = () => {
    if (!id) return;
    void write(
      archived ? 'reactivate this supplement' : 'archive this supplement',
      async () => {
        const db = await getDatabase();
        await (archived ? reactivateSupplement(db, id) : archiveSupplement(db, id));
      },
      archived ? 'Supplement reactivated' : 'Supplement archived'
    );
  };

  const handleDelete = () => {
    if (!id) return;
    Alert.alert(
      'Delete this supplement?',
      'Its history goes too, for good. Food you already added stays. If you’ve just stopped taking it, archive it instead.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          onPress: () => void write('delete this supplement', async () => deleteSupplement(await getDatabase(), id), 'Supplement deleted'),
        },
      ]
    );
  };

  if (notFound) {
    return (
      <View style={[styles.screen, styles.content]}>
        <Text style={styles.loadingText}>Couldn’t open this supplement.</Text>
        <Button label="Close" variant="secondary" onPress={() => navigation.goBack()} />
      </View>
    );
  }

  if (loading) {
    return (
      <View style={styles.screen}>
        <Text style={styles.loadingText}>Loading…</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Text style={styles.title}>{isEditing ? 'Edit supplement' : 'New supplement'}</Text>

        <Text style={styles.label}>Name</Text>
        <TextInput
          style={styles.textInput}
          value={name}
          onChangeText={setName}
          placeholder="e.g. Vitamin D"
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel="Name"
        />

        <View style={styles.row}>
          <View style={styles.doseField}>
            <Text style={styles.label}>Dose</Text>
            <TextInput
              style={styles.textInput}
              value={dose}
              onChangeText={setDose}
              placeholder="e.g. 1 or 5"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Dose"
            />
          </View>
          <View style={styles.doseField}>
            <Text style={styles.label}>Unit</Text>
            <TextInput
              style={styles.textInput}
              value={unit}
              onChangeText={setUnit}
              placeholder="g, mg, capsule"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Unit"
            />
          </View>
        </View>

        <Text style={styles.label}>Schedule</Text>
        <View style={styles.chipRow}>
          <ScheduleChip label="Daily" active={scheduleType === 'daily'} onPress={() => setScheduleType('daily')} />
          <ScheduleChip
            label="Specific days"
            active={scheduleType === 'days_of_week'}
            onPress={() => setScheduleType('days_of_week')}
          />
          <ScheduleChip label="As needed" active={scheduleType === 'as_needed'} onPress={() => setScheduleType('as_needed')} />
        </View>
        {scheduleType === 'days_of_week' && (
          <View style={styles.chipRow}>
            {WEEKDAY_LABELS.map((label, i) => (
              <ScheduleChip key={label} label={label} active={days.includes(i)} onPress={() => toggleDay(i)} />
            ))}
          </View>
        )}

        <View style={styles.infoRow}>
          <Text style={styles.label}>Calories and protein per dose (optional)</Text>
          <InfoButton id="supplements" />
        </View>
        <View style={styles.row}>
          <View style={styles.doseField}>
            <Text style={styles.label}>kcal</Text>
            <TextInput
              style={[styles.textInput, styles.numericTextInput]}
              value={kcal}
              onChangeText={setKcal}
              accessibilityLabel="Calories per dose"
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={colors.textTertiary}
            />
          </View>
          <View style={styles.doseField}>
            <Text style={styles.label}>Protein (g)</Text>
            <TextInput
              style={[styles.textInput, styles.numericTextInput]}
              value={proteinG}
              onChangeText={setProteinG}
              accessibilityLabel="Protein per dose in grams"
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={colors.textTertiary}
            />
          </View>
        </View>

        <Text style={styles.label}>Notes (optional)</Text>
        <TextInput
          style={[styles.textInput, styles.notesInput]}
          value={notes}
          onChangeText={setNotes}
          placeholder="Anything you want to remember"
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel="Notes"
          multiline
        />

        <View style={styles.actions}>
          {problem && (
            <Text style={styles.hint} accessibilityLiveRegion="assertive">
              {problem}
            </Text>
          )}
          <Button label="Save" onPress={handleSave} loading={saving} fullWidth />
          <Button label="Cancel" variant="secondary" onPress={() => navigation.goBack()} disabled={saving} fullWidth />
          {isEditing ? (
            <>
              <Button label={archived ? 'Reactivate' : 'Archive'} variant="ghost" onPress={handleToggleArchive} disabled={saving} fullWidth />
              <Button label="Delete supplement" variant="ghost" onPress={handleDelete} disabled={saving} fullWidth />
            </>
          ) : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ScheduleChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  loadingText: {
    ...type.body,
    color: colors.textSecondary,
    margin: spacing.lg,
  },
  content: {
    paddingHorizontal: spacing.gutter,
    paddingVertical: spacing.lg,
  },
  title: {
    ...type.title,
    color: colors.text,
    marginBottom: spacing.lg,
  },
  label: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  hint: {
    ...type.small,
    color: colors.textTertiary,
    marginBottom: spacing.xs,
  },
  textInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 52,
  },
  numericTextInput: {
    ...numeric,
  },
  notesInput: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  doseField: {
    flex: 1,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  chipActive: {
    backgroundColor: colors.accentSubtle,
    borderColor: colors.accent,
  },
  chipText: {
    ...type.label,
    color: colors.textSecondary,
  },
  chipTextActive: {
    color: colors.text,
  },
  actions: {
    marginTop: spacing.xl,
    gap: spacing.sm,
  },
});
