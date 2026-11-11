// Smoke renders + the behavioural contracts of the design-system primitives.

import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestInstance } from 'react-test-renderer';
import {
  Button,
  Card,
  HeroCard,
  ListRow,
  Pill,
  ScreenHeader,
  SectionHeader,
  StatNumber,
  statNumberLabel,
} from '..';
import { colors, minTouchTarget } from '../../../lib/theme';
import * as haptics from '../../../lib/haptics';

// The icon font loads asynchronously and updates state outside act(); a glyph is irrelevant to these contracts.
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../../../lib/haptics', () => ({ tap: jest.fn(), success: jest.fn(), selection: jest.fn() }));

function render(node: React.ReactElement) {
  let r!: ReturnType<typeof create>;
  act(() => {
    r = create(node);
  });
  return r;
}

function pressableOf(r: ReturnType<typeof create>): ReactTestInstance {
  return r.root.findAll((n) => typeof n.props.onPress === 'function' && n.props.accessibilityRole === 'button')[0];
}

function flatStyle(inst: ReactTestInstance): Record<string, unknown> {
  const style = inst.props.style;
  const resolved = typeof style === 'function' ? style({ pressed: false }) : style;
  return StyleSheet.flatten(resolved) as Record<string, unknown>;
}

function allText(r: ReturnType<typeof create>): string {
  return JSON.stringify(r.toJSON());
}

beforeEach(() => jest.clearAllMocks());

describe('smoke renders', () => {
  it('renders every primitive without throwing', () => {
    const tree = render(
      <>
        <ScreenHeader title="Today" subtitle="Tue 11 Nov" right={<Pill label="Edit" />} />
        <HeroCard>
          <StatNumber value="2,150" unit="± 90 kcal" label="Expenditure" size="hero" />
        </HeroCard>
        <SectionHeader title="Meals" action={{ label: 'Edit', onPress: () => {} }} />
        <Card>
          <ListRow title="Breakfast" subtitle="Oats" value="420 kcal" onPress={() => {}} divider />
          <ListRow title="Read only" />
        </Card>
        <Card raised padded={false} />
        <Button label="Save" />
      </>,
    );
    const out = allText(tree);
    for (const s of ['Today', 'Expenditure', 'Meals', 'Breakfast', 'Read only', 'Save']) expect(out).toContain(s);
  });
});

describe('Button', () => {
  it('fires onPress with a tap haptic', () => {
    const onPress = jest.fn();
    const r = render(<Button label="Save" onPress={onPress} />);
    act(() => pressableOf(r).props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(haptics.tap).toHaveBeenCalledTimes(1);
  });

  it('swallows presses while disabled or loading, with no haptic', () => {
    for (const props of [{ disabled: true }, { loading: true }]) {
      const onPress = jest.fn();
      const r = render(<Button label="Save" onPress={onPress} {...props} />);
      act(() => pressableOf(r).props.onPress());
      expect(onPress).not.toHaveBeenCalled();
    }
    expect(haptics.tap).not.toHaveBeenCalled();
  });

  it('reports busy/disabled to assistive tech', () => {
    const r = render(<Button label="Save" loading />);
    expect(pressableOf(r).props.accessibilityState).toEqual({ disabled: true, busy: true });
  });

  it('is at least 44dp tall in every size and variant', () => {
    for (const size of ['md', 'sm'] as const) {
      for (const variant of ['primary', 'secondary', 'ghost'] as const) {
        const r = render(<Button label="x" size={size} variant={variant} />);
        expect(flatStyle(pressableOf(r)).minHeight as number).toBeGreaterThanOrEqual(minTouchTarget);
      }
    }
  });

  it('primary is accent-filled with onAccent ink', () => {
    const r = render(<Button label="Save" />);
    expect(flatStyle(pressableOf(r)).backgroundColor).toBe(colors.accent);
    expect(allText(r)).toContain(colors.onAccent);
  });

  it('keeps its label laid out (invisible) while loading so width does not jump', () => {
    const r = render(<Button label="Save changes" loading />);
    expect(allText(r)).toContain('Save changes');
  });
});

describe('Pill', () => {
  it('fires a selection haptic and onPress; exposes selected state', () => {
    const onPress = jest.fn();
    const r = render(<Pill label="Lunch" selected onPress={onPress} />);
    const p = pressableOf(r);
    expect(p.props.accessibilityState).toEqual({ selected: true, disabled: false });
    expect(flatStyle(p).backgroundColor).toBe(colors.accentSubtle);
    act(() => p.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(haptics.selection).toHaveBeenCalledTimes(1);
  });

  it('an unselected pill is on surfaceAlt', () => {
    const r = render(<Pill label="Lunch" />);
    expect(flatStyle(pressableOf(r)).backgroundColor).toBe(colors.surfaceAlt);
  });

  it('pads its hit area up to 44dp', () => {
    const r = render(<Pill label="Lunch" />);
    const p = pressableOf(r);
    const h = flatStyle(p).height as number;
    const slop = p.props.hitSlop as { top: number; bottom: number };
    expect(h + slop.top + slop.bottom).toBeGreaterThanOrEqual(minTouchTarget);
  });
});

describe('ListRow', () => {
  it('is a pressable button only when onPress is given', () => {
    const plain = render(<ListRow title="Read only" />);
    expect(plain.root.findAll((n) => n.props.accessibilityRole === 'button')).toHaveLength(0);

    const onPress = jest.fn();
    const live = render(<ListRow title="Open" subtitle="details" onPress={onPress} />);
    const p = pressableOf(live);
    expect(p.props.accessibilityLabel).toBe('Open, details');
    act(() => p.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('is at least 56dp tall', () => {
    const r = render(<ListRow title="x" onPress={() => {}} />);
    expect(flatStyle(pressableOf(r)).minHeight as number).toBeGreaterThanOrEqual(56);
  });
});

describe('StatNumber', () => {
  it('derives the spoken label from label, value and unit, expanding ±', () => {
    expect(statNumberLabel({ label: 'Expenditure', value: '2,510', unit: '± 90 kcal' })).toBe(
      'Expenditure, 2,510, plus or minus 90 kcal',
    );
    expect(statNumberLabel({ value: 2510 })).toBe('2510');
    expect(statNumberLabel({ value: '2,510', unit: '/ 2,240' })).toBe('2,510, / 2,240');
  });

  it('never announces a bare figure when a band was supplied', () => {
    const r = render(<StatNumber value="2,510" unit="± 90 kcal" />);
    const labelled = r.root.findAll((n) => typeof n.props.accessibilityLabel === 'string' && n.props.accessible === true);
    expect(labelled[0].props.accessibilityLabel).toContain('plus or minus 90');
  });

  it('draws the unit in textSecondary', () => {
    const r = render(<StatNumber value="2,510" unit="kcal" />);
    expect(allText(r)).toContain(colors.textSecondary);
  });
});

describe('Card', () => {
  it('steps up one surface when raised', () => {
    const base = render(<Card testID="c" />).root.findByType(View);
    const raised = render(<Card testID="c" raised />).root.findByType(View);
    expect(flatStyle(base).backgroundColor).toBe(colors.surface);
    expect(flatStyle(raised).backgroundColor).toBe(colors.surfaceAlt);
  });
});
