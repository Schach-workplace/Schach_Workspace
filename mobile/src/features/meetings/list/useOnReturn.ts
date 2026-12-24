import { useFocusEffect } from "expo-router";
import { useCallback, useLayoutEffect, useRef } from "react";

/** Runs when the person comes back to this page, for example after a meeting was changed. Not at the first look. */
export function useOnReturn(run: () => void) {
  const latest = useRef(run);
  useLayoutEffect(() => {
    latest.current = run;
  });
  const away = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (away.current) {
        away.current = false;
        latest.current();
      }
      return () => {
        away.current = true;
      };
    }, []),
  );
}
