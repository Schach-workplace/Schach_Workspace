import { useState } from "react";

/** What was read last, while the same thing is read again. Nothing of it stays when the server says no. */
export function useKept<T>({ data, denied }: { data?: T; denied?: boolean }): T | undefined {
  const [kept, setKept] = useState<T | undefined>(undefined);
  if (denied) {
    if (kept !== undefined) setKept(undefined);
    return undefined;
  }
  if (data !== undefined && data !== kept) setKept(() => data);
  return data ?? kept;
}
