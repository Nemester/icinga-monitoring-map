import { useCallback, useState } from 'react';
import { readStorage, storageKey, writeStorage } from '../lib/storage';

/** A boolean UI preference remembered per browser (falls back to the default without storage). */
export function usePersistentFlag(name: string, fallback: boolean): [boolean, (v: boolean) => void] {
  const key = storageKey(name);
  const [value, setValue] = useState<boolean>(() => {
    const v = readStorage(key);
    return v === null ? fallback : v === '1';
  });
  const set = useCallback(
    (v: boolean) => {
      setValue(v);
      writeStorage(key, v ? '1' : '0');
    },
    [key],
  );
  return [value, set];
}
