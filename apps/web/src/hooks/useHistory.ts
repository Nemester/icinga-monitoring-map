import { useCallback, useRef, useState } from 'react';

const LIMIT = 100; // undo steps kept

/**
 * Undo/redo stack of document snapshots. `record` is called *before*
 * a change; a `tag` coalesces bursts (e.g. typing in one field) into one step.
 */
export function useHistory<T>(current: () => T, restore: (s: T) => void) {
  const past = useRef<T[]>([]);
  const future = useRef<T[]>([]);
  const last = useRef<{ tag: string; at: number } | null>(null);
  const [, bump] = useState(0);

  const record = useCallback(
    (tag?: string) => {
      const now = Date.now();
      if (tag && last.current?.tag === tag && now - last.current.at < 1500) {
        last.current.at = now;
        return;
      }
      last.current = tag ? { tag, at: now } : null;
      past.current.push(current());
      if (past.current.length > LIMIT) past.current.shift();
      future.current = [];
      bump((n) => n + 1);
    },
    [current],
  );

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (prev === undefined) return;
    future.current.push(current());
    last.current = null;
    restore(prev);
    bump((n) => n + 1);
  }, [current, restore]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (next === undefined) return;
    past.current.push(current());
    last.current = null;
    restore(next);
    bump((n) => n + 1);
  }, [current, restore]);

  const reset = useCallback(() => {
    past.current = [];
    future.current = [];
    last.current = null;
    bump((n) => n + 1);
  }, []);

  return {
    record,
    undo,
    redo,
    reset,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
  };
}
