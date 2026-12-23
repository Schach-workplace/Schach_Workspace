// The time for Home: "In 10 minutes", "3 days late", and the month of the number. It stands still while
// nobody looks.
import { useEffect, useState } from "react";

const TICK_MS = 20_000;

export function useClock(running: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(new Date());
    // At once: the phone may have slept, or another page was open for an hour
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, TICK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [running]);
  return now;
}
