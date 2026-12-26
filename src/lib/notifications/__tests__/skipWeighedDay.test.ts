// The reminder must not fire on a day already weighed, must not go silent for
// good, and must never leave duplicates. Runs the real scheduler against a fake
// expo-notifications that holds the pending list.

type Pending = { identifier: string; content: { data: unknown }; trigger: Record<string, unknown> };
let mockPending: Pending[] = [];
let mockNext = 0;
let mockGranted = true;

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: async () => ({ granted: mockGranted, status: mockGranted ? 'granted' : 'denied' }),
  requestPermissionsAsync: async () => ({ granted: mockGranted, status: mockGranted ? 'granted' : 'denied' }),
  setNotificationChannelAsync: async () => {},
  scheduleNotificationAsync: async (request: Omit<Pending, 'identifier'>) => {
    const identifier = `n${++mockNext}`;
    mockPending.push({ identifier, ...request });
    return identifier;
  },
  cancelScheduledNotificationAsync: async (id: string) => {
    mockPending = mockPending.filter((p) => p.identifier !== id);
  },
  getAllScheduledNotificationsAsync: async () => [...mockPending],
  SchedulableTriggerInputTypes: { DAILY: 'daily', WEEKLY: 'weekly', DATE: 'date' },
  AndroidImportance: { DEFAULT: 3 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
}));

import { freshDb } from '../../../db/repositories/__tests__/testHelpers';
import * as weightRepo from '../../../db/repositories/weightRepo';
import { enableReminder, disableReminder, syncWeighInReminder } from '../reminderActions';
import { resetNotificationSettingsStoreForTesting } from '../settingsStore';
import { toLocalISO } from '../../localDate';

/** Saturday 26 December 2026, local time. */
const at = (h: number, m = 0) => new Date(2026, 11, 26, h, m);
const kinds = () => mockPending.map((p) => p.trigger.type);

beforeEach(() => {
  mockPending = [];
  mockGranted = true;
  resetNotificationSettingsStoreForTesting();
});

async function setUp(weighed: boolean) {
  const db = await freshDb();
  if (weighed) await weightRepo.upsertWeight(db, { date: toLocalISO(at(6)), weight_kg: 80, confounder: null, source: 'manual' });
  await enableReminder(db, 7, 0);
  return db;
}

it('leaves today out when the weight is in before the reminder time', async () => {
  const db = await setUp(true);
  await syncWeighInReminder(db, at(6));

  expect(mockPending).toHaveLength(7);
  const weekdays = mockPending.filter((p) => p.trigger.type === 'weekly').map((p) => p.trigger.weekday);
  expect(weekdays.sort()).toEqual([1, 2, 3, 4, 5, 6]); // not Saturday (7)
  const once = mockPending.find((p) => p.trigger.type === 'date')!;
  expect(once.trigger.date).toEqual(new Date(2027, 0, 2, 7, 0));
});

it('goes back to the one daily reminder once the time has passed, without duplicates', async () => {
  const db = await setUp(true);
  await syncWeighInReminder(db, at(6));
  await Promise.all([syncWeighInReminder(db, at(8)), syncWeighInReminder(db, at(8))]);
  expect(kinds()).toEqual(['daily']);
});

it('keeps the daily reminder when today has no weight', async () => {
  const db = await setUp(false);
  await syncWeighInReminder(db, at(6));
  expect(kinds()).toEqual(['daily']);
});

it('turning it off removes all seven', async () => {
  const db = await setUp(true);
  await syncWeighInReminder(db, at(6));
  await disableReminder(db);
  expect(mockPending).toEqual([]);
});

it('does nothing, quietly, when permission is denied', async () => {
  const db = await setUp(false);
  mockGranted = false;
  mockPending = [];
  await expect(syncWeighInReminder(db, at(6))).resolves.toBeUndefined();
  expect(mockPending).toEqual([]);
});
