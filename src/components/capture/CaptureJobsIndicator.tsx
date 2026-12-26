// ═══════════════════════════════════════════════════════════════════════
// CaptureJobsIndicator — the Today-screen surface for background scans
// (task brief: "a local notification plus an in-app indicator ... e.g. a
// pill on Today: '1 photo ready to confirm'. Tapping either opens the
// ConfirmSheet for that job.").
//
// This is the ONE component TodayScreen renders from this task (per the
// task's ownership split — "you may add a component but do not
// restructure TodayScreen beyond rendering your indicator"). It owns its
// own runtime wiring entirely: mounting it is what starts hydrating
// src/lib/captureJobs' store from disk and registers the notification-
// tap listener (`initCaptureJobsRuntime`) — TodayScreen doesn't need to
// know any of that happens. Today is the app's initial/default tab, so
// this mounts once at startup and — because react-navigation's bottom
// tabs keep visited tabs mounted rather than unmounting them on tab
// switch — stays mounted (and its listener registered) for the rest of
// the session even while the user is looking at Trends/Foods.
//
// Renders nothing when there are no known jobs. Closing a finished scan keeps
// it here as "ready to review"; only the pill's close button (or "Discard" on a
// failed one) removes it, and that can be undone. A tap on a failed scan never
// retries by itself (see jobPrompt.ts).
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View, type AlertButton } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../../lib/theme';
import * as haptics from '../../lib/haptics';
import { getDatabase } from '../../lib/db';
import { ConfirmSheet } from '../ConfirmSheet';
import { useAiConsent } from '../AiConsent';
import { showToast } from '../../lib/toast';
import { runAction } from '../../lib/runAction';
import {
  captureJobSourceExists,
  describeFailedJobPrompt,
  describeJob,
  dismissJob,
  getJob,
  initCaptureJobsRuntime,
  jobTapAction,
  restoreJob,
  retryJob,
  updateJobEntries,
  useCaptureJobsList,
  type CaptureJob,
} from '../../lib/captureJobs';

export function CaptureJobsIndicator() {
  const jobs = useCaptureJobsList();
  const [openJobId, setOpenJobId] = useState<string | null>(null);

  const { ensureConsent, consentSheet } = useAiConsent();

  // The one path that removes an unconfirmed scan, and it can be undone.
  const discardJob = useCallback((jobId: string) => {
    void runAction('discard that scan', async () => {
      const db = await getDatabase();
      const job = getJob(jobId);
      if (!job) return;
      dismissJob(db, jobId);
      showToast('Scan discarded', { actionLabel: 'Undo', onAction: () => restoreJob(db, job) });
    });
  }, []);

  // Try again / Discard for a failed scan. "Try again" is only offered when
  // the photo is still there to read.
  const promptFailedJob = useCallback(
    (job: CaptureJob) => {
      const prompt = describeFailedJobPrompt(job, captureJobSourceExists(job.input));
      const buttons: AlertButton[] = [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Discard', onPress: () => discardJob(job.id) },
      ];
      if (prompt.canRetry) {
        buttons.push({
          text: 'Try again',
          onPress: () => {
            void runAction('try that scan again', async () => {
              if (!(await ensureConsent())) return;
              retryJob(await getDatabase(), job.id);
            });
          },
        });
      }
      Alert.alert(prompt.title, prompt.message, buttons);
    },
    [discardJob, ensureConsent]
  );

  // Shared by both a tap on the in-app pill and a tap on the OS
  // notification (the task brief's "tapping either opens the ConfirmSheet
  // for that job"). Reads straight from the store (not the `jobs` list
  // closed over by `initCaptureJobsRuntime`'s one-time effect below) so a
  // notification tap always sees the job's current status, not whatever
  // it was when this component last rendered.
  const openOrPromptJob = useCallback(
    (jobId: string) => {
      const job = getJob(jobId);
      if (!job) return;
      const action = jobTapAction(job);
      if (action.kind === 'open_confirm') {
        setOpenJobId(job.id);
      } else if (action.kind === 'prompt_failed') {
        promptFailedJob(job);
      }
    },
    [promptFailedJob]
  );

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    void (async () => {
      const db = await getDatabase();
      unsubscribe = initCaptureJobsRuntime(db, openOrPromptJob);
    })();
    return () => unsubscribe?.();
  }, [openOrPromptJob]);

  const openJob = jobs.find((j) => j.id === openJobId && j.status === 'done');

  const handlePress = (job: CaptureJob) => openOrPromptJob(job.id);

  const closeSheet = () => setOpenJobId(null);

  return (
    <>
      {jobs.length > 0 && (
        <View style={styles.stack}>
          {jobs.map((job) => (
            <View key={job.id} style={styles.pill}>
              <Pressable
                onPress={() => {
                  haptics.tap();
                  handlePress(job);
                }}
                disabled={job.status === 'processing'}
                style={({ pressed }) => [styles.pillMain, pressed && job.status !== 'processing' && styles.pillPressed]}
                accessibilityRole={job.status === 'processing' ? undefined : 'button'}
              >
                {job.status === 'processing' && <ActivityIndicator size="small" color={colors.textSecondary} />}
                <Text style={styles.pillText} numberOfLines={2}>
                  {describeJob(job)}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => discardJob(job.id)}
                accessibilityRole="button"
                accessibilityLabel={`Discard: ${describeJob(job)}`}
                hitSlop={8}
                style={({ pressed }) => [styles.dismissButton, pressed && styles.dismissButtonPressed]}
              >
                <Ionicons name="close" size={18} color={colors.textSecondary} />
              </Pressable>
            </View>
          ))}
        </View>
      )}

      {openJob && (
        <ConfirmSheet
          entries={openJob.entries ?? []}
          date={openJob.date}
          onConfirm={async () => {
            const db = await getDatabase();
            dismissJob(db, openJob.id);
            closeSheet();
          }}
          // Closing keeps the result. Discarding is the pill's close button.
          onCancel={closeSheet}
          onDraftChange={(entries) => {
            void runAction('keep your changes', async () => updateJobEntries(await getDatabase(), openJob.id, entries));
          }}
          fallbackAction={undefined}
        />
      )}
      {consentSheet}
    </>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: spacing.sm,
    marginHorizontal: spacing.gutter,
    marginTop: spacing.sm,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  // The tappable "body" of the pill — everything except the dismiss "✕",
  // which is a separate Pressable so the two never fight over the same
  // touch (see the file header on why dismissal must be its own control).
  pillMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: minTouchTarget,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  pillPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  pillText: {
    ...type.label,
    ...numeric,
    color: colors.text,
    flexShrink: 1,
  },
  // Universal dismiss control (file header) — quiet by default (textTertiary,
  // no fill) so it doesn't compete with the pill's own label, but always a
  // real minTouchTarget-sized button, never a gesture.
  dismissButton: {
    minWidth: minTouchTarget,
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  dismissButtonPressed: {
    opacity: 0.6,
  },
});
