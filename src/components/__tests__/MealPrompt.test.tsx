// ═══════════════════════════════════════════════════════════════════════
// MealPrompt — the one-tap repeat that replaced the repeat-yesterday chip
// row. Two things are worth pinning here, and neither is pixel-level:
//
//   1. It is ONE touch target. The whole card is pressable, so there is no
//      state where the user taps the visible thing and nothing happens.
//   2. Its copy never mentions what is missing. The component it replaced
//      carried an explicit promise in its header — "deliberately never
//      says 'you haven't logged lunch yet'" — and that promise is the one
//      thing about this UI that the algorithm actually depends on: PRD §10
//      / CLAUDE.md hold that a guilt-toned prompt makes people log
//      dishonestly, which poisons the intake series the engine reads. So
//      it is asserted, not just commented.
// ═══════════════════════════════════════════════════════════════════════

import { act, create } from 'react-test-renderer';
import { MealPrompt } from '../MealPrompt';

function render(mealType: 'breakfast' | 'lunch' | 'dinner' | 'snack', onTap: (m: string) => void) {
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(<MealPrompt mealType={mealType} onTap={onTap as never} />);
  });
  return renderer;
}

describe('MealPrompt', () => {
  test('is a single pressable target that reports the meal it repeats', () => {
    const onTap = jest.fn();
    const renderer = render('lunch', onTap);

    const pressables = renderer.root.findAll(
      (n) => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function'
    );
    expect(pressables).toHaveLength(1);

    act(() => {
      pressables[0].props.onPress();
    });
    expect(onTap).toHaveBeenCalledWith('lunch');
  });

  test('can be hidden for the day: a second, separately labelled control that never fires the repeat', () => {
    const onTap = jest.fn();
    const onDismiss = jest.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(<MealPrompt mealType="lunch" onTap={onTap} onDismiss={onDismiss} />);
    });
    const dismiss = renderer.root.find((n) => /hide this suggestion/i.test(String(n.props.accessibilityLabel)) && typeof n.props.onPress === 'function');
    act(() => {
      dismiss.props.onPress();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onTap).not.toHaveBeenCalled();
    // Its wording is about the suggestion, never the user's conduct.
    expect(String(dismiss.props.accessibilityLabel)).not.toMatch(/skip|missed|haven't/i);
  });

  test('names the meal in its accessibility label', () => {
    const renderer = render('dinner', () => {});
    const label = String(
      renderer.root.find((n) => n.props.accessibilityRole === 'button').props.accessibilityLabel
    );
    expect(label).toMatch(/dinner/i);
  });

  test('never tells the user what they have NOT logged', () => {
    for (const meal of ['breakfast', 'lunch', 'dinner', 'snack'] as const) {
      const text = JSON.stringify(render(meal, () => {}).toJSON());
      // The banned phrasings: any statement about the user's own conduct.
      // "It's lunchtime" is a fact about the clock and is allowed; "you
      // haven't logged lunch" is a judgement and is not.
      expect(text).not.toMatch(/haven't|have not|not logged|no .* logged|missing|still need/i);
    }
  });

  test('says why it appeared — the clock, not the user', () => {
    const text = JSON.stringify(render('lunch', () => {}).toJSON());
    expect(text).toMatch(/lunchtime/i);
  });
});
