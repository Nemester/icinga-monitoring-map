import { useEffect, useState } from 'react';

/** The current time, updated every `intervalMs`, so relative times ("23 s ago") stay current. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
