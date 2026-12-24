// M8-T12: a call needs the number of this phone on the server. When it is missing, the phone registers itself.
import { useCallback, useLayoutEffect, useRef } from "react";
import type { useWorkspace } from "../../shell/WorkspaceProvider";

const STEP_MS = 25;
const STEPS = 40;

export function useThisPhone(w: Pick<ReturnType<typeof useWorkspace>, "device" | "registerDevice">) {
  const latest = useRef(w);
  useLayoutEffect(() => {
    latest.current = w;
  });
  /** The number of this phone. Throws when the phone could not register. */
  return useCallback(async (): Promise<string> => {
    if (latest.current.device) return latest.current.device;
    await latest.current.registerDevice();
    // The number arrives with the next render
    for (let step = 0; step < STEPS && !latest.current.device; step++)
      await new Promise((resolve) => setTimeout(resolve, STEP_MS));
    if (!latest.current.device) throw new Error("This phone could not register.");
    return latest.current.device;
  }, []);
}
