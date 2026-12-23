// M2-T06.3 for the old forms, until their new pages use keepForm.ts themselves: a form only says
// "something is typed here". Then the company sheet asks before it switches, and the page asks before
// it closes: by the tab bar, the back arrow, the Android back key or the swipe of the iPhone.
// The typed text itself is not kept here.
//
// Two parts, because expo-router allows usePreventRemove only inside of a page, and a form can be the
// page itself: UnsavedFormPage stands around the page and collects, HoldUnsavedForms in it asks.
import { usePreventRemove } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";
// eslint-disable-next-line no-restricted-imports -- the question of the old forms, until each has its new page
import { confirmAction } from "../../confirmAction";
import { keptForms } from "./keepForm";

type Report = (form: string, typed: boolean) => void;
type PageForms = { forms: readonly string[]; release: () => void };
const ReportContext = createContext<Report | null>(null);
const FormsContext = createContext<PageForms | null>(null);

/**
 * @param typed true while the form holds something that was typed and not sent.
 * @returns call it when the form was sent, before the page closes: then nothing asks.
 */
export function useUnsavedForm(typed: boolean): () => void {
  const report = useContext(ReportContext);
  const form = "old:" + useId();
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
  const page = useMemo<PageForms>(() => ({ forms, release: () => setForms([]) }), [forms]);
  return (
    <ReportContext.Provider value={report}>
      <FormsContext.Provider value={page}>{children}</FormsContext.Provider>
    </ReportContext.Provider>
  );
}

export const leaveFormQuestion = {
  title: "Leave this form?",
  // "may": some old forms still have the text when they open again
  description: "What you typed is not sent yet. It may be lost.",
  confirmLabel: "Leave",
};

/** Stands once in the frame of a page and draws nothing. */
export function HoldUnsavedForms() {
  const page = useContext(FormsContext);
  return page?.forms.length ? <Hold {...page} /> : null;
}

function Hold({ forms, release }: PageForms) {
  usePreventRemove(true, ({ repeat }) => {
    // Sent, or cleared because the access, the company or the person changed: nothing to ask
    const asks = forms.some((form) => keptForms.has(form));
    void (asks ? confirmAction(leaveFormQuestion) : Promise.resolve(true)).then((yes) => {
      if (!yes) return;
      release();
      repeat();
    });
  });
  return null;
}
