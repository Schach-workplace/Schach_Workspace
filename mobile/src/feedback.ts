import { createContext, useContext, useState } from "react";

export type FeedbackTone = "success" | "warning" | "error";
export type ShowFeedback = (message: string, tone?: FeedbackTone) => boolean;
export const FeedbackContext = createContext<ShowFeedback | null>(null);

function ignoreFeedback() {
  return false;
}

export function useFeedback(): ShowFeedback {
  return useContext(FeedbackContext) ?? ignoreFeedback;
}

export function useActionNotice() {
  const feedback = useContext(FeedbackContext);
  const [inline, setInline] = useState("");
  const show: ShowFeedback = (message, tone) => {
    const shown = !!message && (feedback?.(message, tone) ?? false);
    setInline(feedback ? "" : message);
    return shown;
  };
  return [inline, show] as const;
}
