// The question before a page with typed words closes. PageFrame has it, and a page without that frame draws it itself.
import { usePreventRemove } from "expo-router";
import { useContext, useState } from "react";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { keptForms } from "./keepForm";
import { FormsContext } from "./unsavedForm";

export function LeaveForm() {
  const page = useContext(FormsContext);
  return page?.forms.length ? <Hold forms={page.forms} release={page.release} /> : null;
}

function Hold({ forms, release }: { forms: readonly string[]; release: () => void }) {
  const [leaving, setLeaving] = useState<{ repeat: () => void } | null>(null);
  const leave = (repeat: () => void) => {
    release();
    repeat();
  };
  usePreventRemove(true, ({ repeat }) => {
    // Sent, or cleared because the access, the company or the person changed: nothing to ask
    if (forms.some((form) => keptForms.has(form))) setLeaving({ repeat });
    else leave(repeat);
  });
  return (
    <ConfirmSheet
      open={!!leaving}
      title="Leave this form?"
      detail="What you typed is not sent yet. It may be lost."
      confirmLabel="Leave"
      cancelLabel="Keep writing"
      onConfirm={() => leaving && leave(leaving.repeat)}
      onClose={() => setLeaving(null)}
    />
  );
}
