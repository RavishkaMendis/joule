// useToday — "today" that keeps up with the clock.
//
// `useState(todayLocalISO())` is frozen at mount. Leave the app open
// overnight and the morning still showed last night, and breakfast was logged
// to the wrong day. This re-reads the date when the app comes back to the
// foreground and at the next local midnight.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { todayLocalISO } from './localDate';

export function msUntilNextLocalMidnight(now: Date = new Date()): number {
  // Built from calendar fields, so DST days (23 h / 25 h) come out right.
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  return Math.max(1000, next.getTime() - now.getTime());
}

export function useToday(): string {
  const [today, setToday] = useState(todayLocalISO);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      setToday(todayLocalISO());
      clearTimeout(timer);
      timer = setTimeout(check, msUntilNextLocalMidnight());
    };
    check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, []);
  return today;
}

/**
 * The day a screen is showing. Follows today across midnight while the person
 * is ON today; if they chose another day it stays where they put it.
 */
export function useSelectedDay(initial?: string): { date: string; today: string; setDate: (dateISO: string) => void } {
  const today = useToday();
  const [date, setDateState] = useState(initial ?? today);
  const lastToday = useRef(today);
  useEffect(() => {
    if (today === lastToday.current) return;
    const previous = lastToday.current;
    lastToday.current = today;
    setDateState((d) => (d === previous ? today : d));
  }, [today]);
  const setDate = useCallback((d: string) => setDateState(d), []);
  return { date, today, setDate };
}
