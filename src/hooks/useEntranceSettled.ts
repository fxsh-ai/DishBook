import { useEffect, useState } from 'react';

/** The entrance animation lasts this long; after it, will-change hints must be released even if no animationend fires. */
const ENTRANCE_SETTLE_MS = 420;

/** True once a component's entrance animation is over. `markSettled` lets an animationend handler report it sooner. */
export function useEntranceSettled(): [boolean, () => void] {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), ENTRANCE_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return [settled, () => setSettled(true)];
}
