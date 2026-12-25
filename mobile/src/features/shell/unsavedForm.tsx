// A form only says "something is typed here" (M2-T06.3). Then the company sheet asks before it switches, and the
// page asks before it closes: by the tab bar, the back arrow, the Android back key or the swipe of the iPhone.
// The typed text itself is not kept here.
//
// Two parts, because expo-router allows usePreventRemove only inside of a page, and a form can be the
// page itself: UnsavedFormPage stands around the page and collects, LeaveForm in the page frame asks.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { keptForms } from "./keepForm";

type Report = (form: string, typed: boolean) => void;
type PageForms = { forms: readonly string[]; release: () => void; asksItself: (yes: boolean) => void };
const ReportContext = createContext<Report | null>(null);
export const FormsContext = createContext<PageForms | null>(null);

/**
 * @param typed true while the form holds something that was typed and not sent.
 * @returns call it when the form was sent, before the page closes: then nothing asks.
 */
export function useUnsavedForm(typed: boolean): () => void {
  const report = useContext(ReportContext);
  const form = "form:" + useId();
  useEffect(() => {
    if (!typed) return;
    keptForms.keep(form, true);
    report?.(form, true);
    return () => {
      keptForms.drop(form);
      report?.(form, false);
    };
  }, [form, typed, report]);
  return useCallback(() => keptForms.drop(form), [form]);
}

/** The app layout puts it around every page that can close. The pages in the tabs stay open. */
export function UnsavedFormPage({ children }: { children: ReactNode }) {
  const [forms, setForms] = useState<readonly string[]>([]);
  const report = useCallback<Report>((form, typed) => {
    setForms((now) => [...now.filter((one) => one !== form), ...(typed ? [form] : [])]);
  }, []);
  const [own, setOwn] = useState(false);
  const page = useMemo<PageForms>(
    () => ({ forms: own ? [] : forms, release: () => setForms([]), asksItself: setOwn }),
    [forms, own],
  );
  return (
    <ReportContext.Provider value={report}>
      <FormsContext.Provider value={page}>{children}</FormsContext.Provider>
    </ReportContext.Provider>
  );
}

/** For a page with its own question before it closes (usePreventRemove): the frame does not ask a second time. */
export function useAsksItself() {
  const asksItself = useContext(FormsContext)?.asksItself;
  useEffect(() => {
    asksItself?.(true);
    return () => asksItself?.(false);
  }, [asksItself]);
}
