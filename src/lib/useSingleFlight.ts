// useSingleFlight — ignore taps while the first one is still working.
//
// `disabled={saving}` is not enough: state updates land on the next render,
// so two taps ~100 ms apart both get through (this logged workout sets twice).
// A ref flips synchronously. `key` lets one hook guard a list, per row.

import { useCallback, useRef } from 'react';

export function useSingleFlight(): <T>(key: string, action: () => Promise<T>) => Promise<T | undefined> {
  const inFlight = useRef(new Set<string>());
  return useCallback(async <T,>(key: string, action: () => Promise<T>): Promise<T | undefined> => {
    if (inFlight.current.has(key)) return undefined;
    inFlight.current.add(key);
    try {
      return await action();
    } finally {
      inFlight.current.delete(key);
    }
  }, []);
}
