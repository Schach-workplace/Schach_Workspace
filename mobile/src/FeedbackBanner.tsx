// The bridge from the old pages to the new message card (M2-T03.2). Old pages call
// useFeedback(message, tone); the card itself is ui/Message.tsx. The app layout hands the card in,
// so the old sheets, which import this file, do not load the new parts.
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { fromFeedback } from "./features/shell/messages";
import { FeedbackContext, type ShowFeedback } from "./feedback";
import type { SayMessage } from "./ui/Message";

const SheetLayerContext = createContext<ReactNode>(null);

export type FeedbackProviderProps = {
  scope: string | null; // server, person, company and access. null: nobody is signed in
  enabled?: boolean; // false while the app is in the background or the access is being checked
  say: SayMessage; // from useMessage(), with the same scope
  sheetLayer: ReactNode; // draws the card above an open old sheet
  children: ReactNode;
};

export function FeedbackProvider({ scope, enabled = true, say, sheetLayer, children }: FeedbackProviderProps) {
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

  return (
    <FeedbackContext.Provider value={show}>
      <SheetLayerContext.Provider value={sheetLayer}>{children}</SheetLayerContext.Provider>
    </FeedbackContext.Provider>
  );
}

// Every old sheet has one: a sheet is its own window over the app, so it shows the card itself.
export function FeedbackLayer({ sheet = false }: { sheet?: boolean }) {
  const layer = useContext(SheetLayerContext);
  return sheet ? layer : null;
}
