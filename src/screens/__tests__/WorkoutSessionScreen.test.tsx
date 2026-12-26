// Two quick taps on a set's tick used to log it twice. Renders the real
// logger over a real (in-memory) database.

import { act, create } from 'react-test-renderer';
import { freshDb } from '../../db/repositories/__tests__/testHelpers';
import * as workoutRepo from '../../db/repositories/workoutRepo';
import * as sessionRepo from '../../db/repositories/workoutSessionRepo';
import { WorkoutSessionScreen } from '../WorkoutSessionScreen';
import type { Database } from '../../db/database';

let mockDb: Database;
jest.mock('../../lib/db', () => ({ getDatabase: () => Promise.resolve(mockDb) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../../lib/haptics', () => ({ tap: jest.fn(), success: jest.fn(), selection: jest.fn() }));
jest.mock('react-native-gesture-handler', () => ({ Swipeable: ({ children }: { children: unknown }) => children }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@react-navigation/native', () => {
  const react = jest.requireActual('react');
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };
  return {
    useNavigation: () => navigation,
    useRoute: () => ({ params: { sessionId: 's' } }),
    useFocusEffect: (effect: () => void) => react.useEffect(effect, [effect]),
  };
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

it('logs a set once when the tick is tapped twice', async () => {
  mockDb = await freshDb();
  await workoutRepo.startSession(mockDb, { id: 's', date: '2026-10-20', started_at: Date.now() });
  await sessionRepo.addSlot(mockDb, 's', 'seed_bench_press');

  let screen!: ReturnType<typeof create>;
  act(() => {
    screen = create(<WorkoutSessionScreen />);
  });
  await settle();

  const field = (label: string) => screen.root.findAll((n) => n.props.accessibilityLabel === label && n.props.onChangeText)[0];
  act(() => field('Weight in kilograms').props.onChangeText('80'));
  act(() => field('Reps').props.onChangeText('5'));

  const tick = screen.root.findAll((n) => n.props.accessibilityLabel === 'Complete set' && n.props.onPress)[0];
  await act(async () => {
    tick.props.onPress();
    tick.props.onPress();
  });
  await settle();

  const sets = await workoutRepo.getSetsForSession(mockDb, 's');
  expect(sets.map((s) => [s.weight_kg, s.reps])).toEqual([[80, 5]]);
  act(() => screen.unmount());
  await settle();
});
