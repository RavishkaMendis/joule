// ═══════════════════════════════════════════════════════════════════════
// The weight door — "the owner can always log a weight in one tap".
//
// ⚠️ THIS FILE IS THE RELOCATION OF StatusBlock.test.tsx, not a new idea.
// That file pinned a row in StatusBlock whose whole purpose was to be a
// permanent door into WeightEntryScreen, because the only other route in
// (the WeightPrompt card) appeared solely on days nothing was logged yet.
// Both of those are now gone — weight moved to Trends — so the row it
// tested no longer exists and neither does its file. The GUARANTEE did not
// go with them: Trends' weight figure is the door now, and this file holds
// it to exactly the same standard the old one held the row to:
//
//   - it exists in the EMPTY state too, so a first-ever weigh-in is
//     reachable (the old test: "the door is not gated on engine state")
//   - it is genuinely pressable, and pressing it fires the handler
//   - the handler routes onward — WeightChart's onPressWeight is wired by
//     TrendsScreen to navigate('WeightHistory'), which is itself the only
//     remaining path to WeightEntryScreen
//
// ⚠️ If you are here because you are about to remove the weight figure
// from WeightChart: don't, until you have put a door somewhere else
// first. With no door the owner cannot log a weight at all, and the TDEE
// engine silently starves of the input it most needs — a failure with no
// error message anywhere, which is why it is pinned by a test rather than
// left to a comment.
// ═══════════════════════════════════════════════════════════════════════

import { act, create } from 'react-test-renderer';

// The card's ⓘ sheet reads safe-area insets; there is no provider here.
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
import { WeightChart } from '../charts/WeightChart';
import type { WeightChartPoint } from '../../lib/useTrendsData';

const SERIES: WeightChartPoint[] = [
  { date: '2026-08-01', rawKg: 84.0, smoothedKg: 84.0 },
  { date: '2026-08-02', rawKg: 83.6, smoothedKg: 83.8 },
];

function render(series: WeightChartPoint[], onPressWeight: () => void, onLogWeight: () => void = () => {}) {
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(
      <WeightChart series={series} onPressWeight={onPressWeight} onLogWeight={onLogWeight} />
    );
  });
  return renderer;
}

/**
 * The door itself: the labelled "Log weight" button, present in every state.
 * (The card also has an ⓘ, "See all weigh-ins" and the figure, so "the only
 * button" no longer identifies it.)
 */
function findDoor(renderer: ReturnType<typeof create>, label = /^Log weight$/) {
  return renderer.root.findAll(
    (node) =>
      node.props.accessibilityRole === 'button' &&
      typeof node.props.onPress === 'function' &&
      label.test(String(node.props.accessibilityLabel))
  )[0];
}

describe('the weight door', () => {
  test('exists with no weigh-ins at all — a first reading is reachable', () => {
    // The case that matters most: a fresh install has no weight data, so a
    // door that only rendered alongside a figure would be a door nobody
    // could reach on the one day they most need it.
    const renderer = render([], () => {});
    expect(findDoor(renderer)).toBeDefined();
  });

  test('exists once there are readings, too', () => {
    const renderer = render(SERIES, () => {});
    expect(findDoor(renderer)).toBeDefined();
  });

  // Two tests rather than one: building a second renderer inside the same
  // act() as a press nests the acts and react-test-renderer rejects the
  // second root. Each state gets its own render and its own press.
  test('pressing it fires the handler — with readings', () => {
    const onLog = jest.fn();
    const renderer = render(SERIES, () => {}, onLog);
    act(() => {
      findDoor(renderer).props.onPress();
    });
    expect(onLog).toHaveBeenCalledTimes(1);
  });

  test('pressing it fires the handler — with no readings', () => {
    const onLog = jest.fn();
    const renderer = render([], () => {}, onLog);
    act(() => {
      findDoor(renderer).props.onPress();
    });
    expect(onLog).toHaveBeenCalledTimes(1);
  });

  test('the figure and "See all" open the history, and say so', () => {
    const onHistory = jest.fn();
    const renderer = render(SERIES, onHistory);
    const figure = findDoor(renderer, /Weight trend .*See all weigh-ins/);
    expect(figure).toBeDefined();
    act(() => {
      figure.props.onPress();
      findDoor(renderer, /^See all weigh-ins$/).props.onPress();
    });
    expect(onHistory).toHaveBeenCalledTimes(2);
  });
});
