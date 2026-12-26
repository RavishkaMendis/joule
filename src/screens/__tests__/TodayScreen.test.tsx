// Today: the weigh-in row the owner asked for (lost once in a redesign), and
// the day following the clock across midnight.
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { freshDb } from '../../db/repositories/__tests__/testHelpers';
import * as weightRepo from '../../db/repositories/weightRepo';
import { TodayScreen } from '../TodayScreen';
import { resetTargetsStoreForTesting } from '../../lib/targetsStore';
import { resetMealPromptDismissalForTesting } from '../../lib/mealPromptDismissal';
import type { Database } from '../../db/database';

let mockDb: Database;
const mockNavigate = jest.fn();
const mockEngine = {
  tdee: null,
  targets: null,
  targetsAreManual: false,
  detailsProblem: null,
  loading: false,
  refresh: async () => {},
};

jest.mock('../../lib/db', () => ({ getDatabase: async () => mockDb }));
jest.mock('../../lib/useEngine', () => ({ useEngine: () => mockEngine }));
jest.mock('../../lib/captureJobs', () => ({ useCaptureJobsList: () => [] }));
jest.mock('../../components/capture/CaptureJobsIndicator', () => ({ CaptureJobsIndicator: () => null }));
jest.mock('../../lib/ai/transport', () => ({ isAiConfigured: () => false }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useFocusEffect: () => {},
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const flush = () => act(async () => {
  for (let i = 0; i < 500; i++) await Promise.resolve();
});

async function render(): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<TodayScreen />);
  });
  await flush();
  return renderer;
}

const weightRow = (r: ReactTestRenderer) =>
  r.root.find((n) => n.props.testID === 'today-weight-row' && typeof n.props.onPress === 'function');

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 7, 1, 22, 0) });
  mockNavigate.mockClear();
  resetTargetsStoreForTesting();
  resetMealPromptDismissalForTesting();
  mockDb = await freshDb();
});
afterEach(() => jest.useRealTimers());

test('offers "Log weight", one tap to the weigh-in for the day shown', async () => {
  const r = await render();
  expect(weightRow(r).props.title).toBe('Log weight');
  act(() => weightRow(r).props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('WeightEntry', { date: '2026-08-01' });
  act(() => r.unmount());
});

test('shows the day’s weigh-in', async () => {
  await weightRepo.upsertWeight(mockDb, { date: '2026-08-01', weight_kg: 82.4 });
  const r = await render();
  expect(weightRow(r).props.subtitle).toBe('82.4 kg');
  act(() => r.unmount());
});

test('moves to the new day after midnight', async () => {
  const r = await render();
  await act(async () => {
    jest.advanceTimersByTime(3 * 60 * 60 * 1000);
  });
  await flush();
  act(() => weightRow(r).props.onPress());
  expect(mockNavigate).toHaveBeenLastCalledWith('WeightEntry', { date: '2026-08-02' });
  act(() => r.unmount());
});
