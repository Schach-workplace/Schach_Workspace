// M8-T04.2: the time of a call: "4:12", after an hour "1:04:12".
import { useEffect, useState } from "react";

const two = (value: number) => String(value).padStart(2, "0");

export function callClock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return hours ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

/** The time since the answer, every second. "" when it is not known: never a wrong time. */
export function useCallClock(answeredAt: number | null | undefined): string {
  const [now, setNow] = useState(() => Date.now());
  const runs = answeredAt !== null && answeredAt !== undefined;
  useEffect(() => {
    if (!runs) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [runs]);
  return runs ? callClock(now - answeredAt) : "";
}

/** "Aditi" of "Aditi Rao". */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;
