// ═══════════════════════════════════════════════════════════════════════
// ZeppImportScreen — pick a Zepp export, preview, confirm, commit (task
// brief "Feature 2 — Zepp import").
//
// ⚠️ Every row this screen ever writes goes to `external_estimate` only,
// via src/lib/import/zeppImport.ts's commitZeppImport — reference-only
// data, never read by src/engine/** (PRD §3, §11; enforced structurally
// by eslint.config.js's engine wall, not by convention here). Nothing on
// this screen writes weight_log or day_intake directly. The ONE exception
// is the auto-confounder step at the very end, and even that only ever
// runs via weightRepo.setConfounder — the exact same call the confounder
// UI elsewhere in the app already uses — and ONLY on a suggestion the
// user has explicitly selected and confirmed. Nothing here is silent:
// picking a file never writes anything until "Confirm import" is tapped,
// and a confounder is never flagged until the user ticks it and taps
// "Apply".
// ═══════════════════════════════════════════════════════════════════════

import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { File } from 'expo-file-system';
import { colors, radii, spacing, type } from '../lib/theme';
import { Button, InfoButton, ScreenHeader } from '../components/ui';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import { formatDate } from '../lib/localDate';
import { formatNumber } from '../lib/format';
import { getDatabase } from '../lib/db';
import {
  parseZeppFile,
  planZeppImport,
  commitZeppImport,
  MAX_ZEPP_FILE_BYTES,
  type ZeppFileParseResult,
  type ZeppImportPlan,
  type ZeppImportResult,
} from '../lib/import/zeppImport';
import { ZEPP_TARGET_FIELDS, type ColumnMapping, type ZeppTargetField } from '../lib/import/zeppMapping';
import { suggestConfounders, type ConfounderSuggestion } from '../lib/import/autoConfounder';
import * as externalEstimateRepo from '../db/repositories/externalEstimateRepo';
import * as weightRepo from '../db/repositories/weightRepo';

type Step = 'pick' | 'mapping' | 'preview' | 'result';

const FIELD_LABELS: Record<ZeppTargetField, string> = {
  date: 'Date (needed)',
  tdee_est: 'Daily burn (watch estimate)',
  active_kcal: 'Active calories',
  steps: 'Steps',
  sleep_minutes: 'Sleep (minutes)',
  readiness: 'Readiness / recovery',
};

const SKIP_REASON_DISPLAY_CAP = 8;

export function ZeppImportScreen() {
  const [step, setStep] = useState<Step>('pick');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [parsed, setParsed] = useState<ZeppFileParseResult | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [openField, setOpenField] = useState<ZeppTargetField | null>(null);
  const [plan, setPlan] = useState<ZeppImportPlan | null>(null);
  const [result, setResult] = useState<ZeppImportResult | null>(null);
  const [suggestions, setSuggestions] = useState<ConfounderSuggestion[]>([]);
  const [selectedSuggestions, setSelectedSuggestions] = useState<Set<string>>(new Set());
  const [applied, setApplied] = useState(false);
  const once = useSingleFlight();

  const reset = () => {
    setStep('pick');
    setError(null);
    setParsed(null);
    setMapping({});
    setOpenField(null);
    setPlan(null);
    setResult(null);
    setSuggestions([]);
    setSelectedSuggestions(new Set());
    setApplied(false);
  };

  const handlePickFile = () =>
    once('zepp', async () => {
      setBusy(true);
      setError(null);
      try {
        const picked = await File.pickFileAsync({
          mimeTypes: ['text/csv', 'text/comma-separated-values', 'application/json', 'text/plain'],
        });
        if (picked.canceled) return;

        // Checked before reading: a huge file would freeze the app.
        if ((picked.result.size ?? 0) > MAX_ZEPP_FILE_BYTES) {
          setError('That file is too big (over 5 MB). Export a shorter date range.');
          return;
        }
        const parsedFile = parseZeppFile(await picked.result.text());
        if (parsedFile.unsupportedFormatError) {
          setError(parsedFile.unsupportedFormatError);
          return;
        }
        if (parsedFile.rawRows.length === 0) {
          setError('This file has no rows to import.');
          return;
        }
        setParsed(parsedFile);
        setMapping(parsedFile.suggestedMapping);
        setStep('mapping');
      } catch (e) {
        console.error('[ZeppImport] read', e);
        setError('Couldn’t read that file. Choose the CSV or JSON file you exported from Zepp.');
      } finally {
        setBusy(false);
      }
    });

  const handleSelectHeader = (field: ZeppTargetField, header: string | undefined) => {
    setMapping((prev) => ({ ...prev, [field]: header }));
    setOpenField(null);
  };

  /** One import step at a time, with a busy spinner and a message if it fails. */
  const runStep = (what: string, action: () => Promise<void>) =>
    once('zepp', async () => {
      setBusy(true);
      setError(null);
      if (!(await runAction(what, action))) setError(`Couldn’t ${what}. Please try again.`);
      setBusy(false);
    });

  const handleBuildPreview = () => {
    if (!parsed) return;
    if (!mapping.date) {
      setError('Choose which column is the date first.');
      return;
    }
    void runStep('check that file', async () => {
      setPlan(await planZeppImport(await getDatabase(), parsed.rawRows, mapping));
      setStep('preview');
    });
  };

  const handleConfirmImport = () => {
    if (!parsed) return;
    void runStep('import that file', async () => {
      const db = await getDatabase();
      const importResult = await commitZeppImport(db, parsed.rawRows, mapping);
      setResult(importResult);
      setStep('result');

      // Offered after the import, over the same dates, never applied by itself.
      if (plan?.dateRangeStart && plan.dateRangeEnd) {
        const [estimates, weights] = await Promise.all([
          externalEstimateRepo.getRange(db, plan.dateRangeStart, plan.dateRangeEnd),
          weightRepo.getRange(db, plan.dateRangeStart, plan.dateRangeEnd),
        ]);
        setSuggestions(suggestConfounders(estimates, weights));
      }
    });
  };

  const toggleSuggestion = (date: string) => {
    setSelectedSuggestions((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  const handleApplySuggestions = () => {
    const toApply = suggestions.filter((s) => selectedSuggestions.has(s.date));
    if (toApply.length === 0) return;
    Alert.alert(
      'Tag these mornings as poor sleep?',
      `${toApply.length} ${toApply.length === 1 ? 'weigh-in gets' : 'weigh-ins get'} the “poor sleep” tag. You can remove it on the weigh-in any time.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Tag',
          onPress: () =>
            void runStep('tag those weigh-ins', async () => {
              const db = await getDatabase();
              for (const s of toApply) await weightRepo.setConfounder(db, s.date, s.suggested);
              setApplied(true);
            }),
        },
      ]
    );
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <ScreenHeader title="Watch data" info="watchData" style={styles.header} />

      {error && <Text style={styles.errorText}>{error}</Text>}

      {step === 'pick' && (
        <View style={styles.section}>
          <Text style={styles.sectionText}>
            Export your data from the Zepp app as CSV or JSON, then choose the file. You’ll see it before anything is
            imported.
          </Text>
          <ActionButton primary label={busy ? 'Opening picker…' : 'Choose file'} onPress={() => void handlePickFile()} disabled={busy} />
        </View>
      )}

      {step === 'mapping' && parsed && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Match columns ({formatNumber(parsed.rawRows.length)} rows)</Text>
          <Text style={styles.sectionText}>Check each one, especially the date.</Text>
          {ZEPP_TARGET_FIELDS.map((field) => (
            <View key={field} style={styles.mappingRow}>
              <Text style={styles.mappingLabel}>{FIELD_LABELS[field]}</Text>
              <Pressable
                style={styles.mappingValue}
                onPress={() => setOpenField(openField === field ? null : field)}
                accessibilityRole="button"
                accessibilityLabel={`${FIELD_LABELS[field]} column: ${mapping[field] ?? 'none'}`}
              >
                <Text style={styles.mappingValueText}>{mapping[field] ?? 'None'}</Text>
              </Pressable>
              {openField === field && (
                <View style={styles.headerList}>
                  <Pressable style={styles.headerOption} onPress={() => handleSelectHeader(field, undefined)} accessibilityRole="button">
                    <Text style={styles.headerOptionText}>None</Text>
                  </Pressable>
                  {parsed.headers.map((h) => (
                    <Pressable key={h} style={styles.headerOption} onPress={() => handleSelectHeader(field, h)} accessibilityRole="button">
                      <Text style={styles.headerOptionText}>{h}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          ))}
          <ActionButton primary label={busy ? 'Working…' : 'Preview import'} onPress={handleBuildPreview} disabled={busy} />
          <ActionButton label="Choose a different file" onPress={reset} disabled={busy} />
        </View>
      )}

      {step === 'preview' && plan && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Preview</Text>
          <Text style={styles.sectionText}>
            {plan.totalParseable} of {plan.totalRows} rows will import
            {plan.totalSkipped > 0 ? ` (${plan.totalSkipped} skipped)` : ''}.
          </Text>
          {plan.dateRangeStart && plan.dateRangeEnd && (
            <Text style={styles.sectionText}>
              From {formatDate(plan.dateRangeStart)} to {formatDate(plan.dateRangeEnd)}
            </Text>
          )}
          {plan.conflictDates.length > 0 && (
            <Text style={styles.sectionText}>
              {plan.conflictDates.length === 1 ? '1 day was' : `${plan.conflictDates.length} days were`} imported before.
              This file’s numbers replace them.
            </Text>
          )}
          {plan.ambiguityNotes.length > 0 && (
            <View style={styles.noteBox}>
              <Text style={styles.noteText}>{plan.ambiguityNotes[0]}</Text>
              {plan.ambiguityNotes.length > 1 && (
                <Text style={styles.noteText}>
                  {plan.ambiguityNotes.length - 1} more dates were read the same way.
                </Text>
              )}
            </View>
          )}
          {plan.skipReasons.length > 0 && (
            <View style={styles.noteBox}>
              <Text style={styles.sectionText}>Skipped rows:</Text>
              {plan.skipReasons.slice(0, SKIP_REASON_DISPLAY_CAP).map((reason, i) => (
                <Text key={i} style={styles.noteText}>
                  {reason}
                </Text>
              ))}
              {plan.skipReasons.length > SKIP_REASON_DISPLAY_CAP && (
                <Text style={styles.noteText}>…and {plan.skipReasons.length - SKIP_REASON_DISPLAY_CAP} more.</Text>
              )}
            </View>
          )}
          {plan.sampleRows.length > 0 && (
            <View style={styles.noteBox}>
              <Text style={styles.sectionText}>First rows:</Text>
              {plan.sampleRows.map((row) => (
                <Text key={row.date} style={styles.noteText}>
                  {formatDate(row.date)}: steps {formatNumber(row.steps)}, sleep {formatNumber(row.sleep_minutes)} min, burn{' '}
                  {formatNumber(row.tdee_est)}
                </Text>
              ))}
            </View>
          )}
          <ActionButton
            primary
            label={busy ? 'Importing…' : 'Import'}
            onPress={handleConfirmImport}
            disabled={busy || plan.totalParseable === 0}
          />
          <ActionButton label="Back to columns" onPress={() => setStep('mapping')} disabled={busy} />
        </View>
      )}

      {step === 'result' && result && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Import complete</Text>
          <Text style={styles.sectionText}>
            {result.rowsImported} {result.rowsImported === 1 ? 'row' : 'rows'} imported
            {result.rowsSkipped > 0 ? `, ${result.rowsSkipped} skipped` : ''}.
          </Text>

          {suggestions.length > 0 && !applied && (
            <View style={styles.noteBox}>
              <View style={styles.tagRow}>
                <Text style={[styles.sectionText, styles.tagText]}>
                  Short sleep on {suggestions.length === 1 ? '1 morning' : `${suggestions.length} mornings`}. Tick any to tag.
                </Text>
                <InfoButton id="toughDay" />
              </View>
              {suggestions.map((s) => {
                const selected = selectedSuggestions.has(s.date);
                return (
                  <Pressable
                    key={s.date}
                    onPress={() => toggleSuggestion(s.date)}
                    style={styles.suggestionRow}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={`${formatDate(s.date)}. ${s.reason}`}
                  >
                    <View style={[styles.checkbox, selected && styles.checkboxChecked]}>
                      {selected && <Ionicons name="checkmark" size={14} color={colors.onAccent} />}
                    </View>
                    <View style={styles.suggestionText}>
                      <Text style={styles.mappingLabel}>{formatDate(s.date)}</Text>
                      <Text style={styles.noteText}>{s.reason}</Text>
                    </View>
                  </Pressable>
                );
              })}
              <ActionButton
                primary
                label={
                  busy ? 'Tagging…' : selectedSuggestions.size > 0 ? `Tag ${selectedSuggestions.size} as poor sleep` : 'Tick a morning first'
                }
                onPress={handleApplySuggestions}
                disabled={busy || selectedSuggestions.size === 0}
              />
            </View>
          )}
          {applied && <Text style={styles.sectionText}>Tagged. You can remove a tag on the weigh-in any time.</Text>}

          <ActionButton label="Import another file" onPress={reset} disabled={busy} />
        </View>
      )}

      {busy && <ActivityIndicator color={colors.accent} style={styles.spinner} />}
    </ScrollView>
  );
}

function ActionButton({
  label,
  onPress,
  disabled,
  primary,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Button
      label={label}
      onPress={onPress}
      disabled={disabled}
      variant={primary ? 'primary' : 'secondary'}
      fullWidth
      style={styles.actionButton}
    />
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: spacing.gutter,
    paddingBottom: spacing.xxl,
  },
  header: {
    paddingHorizontal: 0,
    marginBottom: spacing.sm,
  },
  errorText: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  section: {
    marginBottom: spacing.xl,
  },
  sectionTitle: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginBottom: spacing.sm,
  },
  sectionText: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  mappingRow: {
    marginBottom: spacing.sm,
  },
  mappingLabel: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  mappingValue: {
    backgroundColor: colors.surface,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 48,
    justifyContent: 'center',
  },
  mappingValueText: {
    ...type.body,
    color: colors.text,
  },
  headerList: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    marginTop: spacing.xs,
    overflow: 'hidden',
  },
  headerOption: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.cozy,
    minHeight: 44,
    justifyContent: 'center',
  },
  headerOptionText: {
    ...type.caption,
    color: colors.text,
  },
  noteBox: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  noteText: {
    ...type.small,
    color: colors.textTertiary,
    marginBottom: 2,
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    minHeight: 44,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    marginRight: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  tagText: { flex: 1 },
  checkboxChecked: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  suggestionText: {
    flex: 1,
  },
  actionButton: {
    marginTop: spacing.sm,
  },
  spinner: {
    marginTop: spacing.md,
  },
});
