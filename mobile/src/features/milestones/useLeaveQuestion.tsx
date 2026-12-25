// M11-T21.4, M11-T32.3: the page asks before typed words are lost: by the arrow, the Android back key or the swipe.
import { usePreventRemove } from "expo-router";
import { useState, type ReactNode } from "react";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { useAsksItself } from "../shell/unsavedForm";

/**
 * @param typed something is typed and not sent
 * @param discard throws the typed words away
 */
export function useLeaveQuestion(typed: boolean, discard: () => void): { freePage: () => void; question: ReactNode } {
  useAsksItself();
  const [leaving, setLeaving] = useState<{ repeat: () => void } | null>(null);
  const freePage = usePreventRemove(typed, ({ repeat }) => setLeaving({ repeat }));
  return {
    /** Before the page closes itself, for example after Save. */
    freePage,
    question: (
      <ConfirmSheet
        open={!!leaving}
        title="Leave this form?"
        detail="What you typed is not sent yet. It will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={() => {
          discard();
          setLeaving(null);
          leaving?.repeat();
        }}
        onClose={() => setLeaving(null)}
      />
    ),
  };
}
