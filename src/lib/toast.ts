// showToast — a short message at the bottom of the screen, optionally with one
// action ("Undo"). Module-level so any code path can raise one; rendered by
// <ToastHost/> (components/ui/ToastHost.tsx), mounted once in App.tsx.
//
// Use a toast for: "Saved", "Deleted · Undo", "Couldn't save. Try again."
// Use Alert.alert only when a decision is needed BEFORE something happens.

export type Toast = {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
  durationMs: number;
};

type Listener = (toast: Toast | null) => void;
let current: Toast | null = null;
let nextId = 1;
const listeners = new Set<Listener>();

export function subscribeToast(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => {
    listeners.delete(listener);
  };
}

export function showToast(
  message: string,
  opts: { actionLabel?: string; onAction?: () => void | Promise<void>; durationMs?: number } = {}
): void {
  current = {
    id: nextId++,
    message,
    actionLabel: opts.actionLabel,
    onAction: opts.onAction,
    // An action needs time to be read and reached.
    durationMs: opts.durationMs ?? (opts.actionLabel ? 6000 : 3000),
  };
  listeners.forEach((l) => l(current));
}

export function hideToast(id?: number): void {
  if (id !== undefined && current?.id !== id) return;
  current = null;
  listeners.forEach((l) => l(null));
}
