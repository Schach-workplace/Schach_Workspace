// useFeedback(message, tone) for logic that does not draw: it gives the message card a text (M2-T03.2).
// It takes nothing after the company, the person or the access changed, also from a late answer.
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { fromFeedback } from "./messages";
import { FeedbackContext, type ShowFeedback } from "../../feedback";
import type { SayMessage } from "../../ui/Message";

export type FeedbackProviderProps = {
  scope: string | null; // server, person, company and access. null: nobody is signed in
  enabled?: boolean; // false while the app is in the background or the access is being checked
  say: SayMessage; // from useMessage(), with the same scope
  children: ReactNode;
};

export function FeedbackProvider({ scope, enabled = true, say, children }: FeedbackProviderProps) {
  // A new object for each scope: company A, signed out and A again are three scopes
  const token = useMemo(() => ({ scope }), [scope]);
  const active = useRef({ token, enabled, say });
  useLayoutEffect(() => {
    active.current = { token, enabled, say };
  }, [token, enabled, say]);

  const show = useCallback<ShowFeedback>(
    (text, tone) => {
      const now = active.current;
      const message = fromFeedback(text, tone);
      if (!message || !now.enabled || now.token !== token || token.scope === null) return false;
      now.say(message);
      return true;
    },
    [token],
  );

  return <FeedbackContext.Provider value={show}>{children}</FeedbackContext.Provider>;
}
