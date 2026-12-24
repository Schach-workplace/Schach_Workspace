// M3-T07: the pages open the new AI help sheet through this file, with the same names as before.
import { lazy, Suspense, useState } from "react";
import { Action } from "./ConnectUI";
import type { LocalHelpSheetProps } from "./features/ai/localhelp/LocalHelpSheet";
import { useOfferedKinds } from "./features/ai/localhelp/useOfferedKinds";

// Loaded when it opens: most visits to a page do not need it
const LocalHelpSheet = lazy(async () => ({
  default: (await import("./features/ai/localhelp/LocalHelpSheet")).LocalHelpSheet,
}));

type Launcher = Partial<Omit<LocalHelpSheetProps, "onClose">> & { label?: string };

/** The button of the old pages. Without any kind of help on this server there is no button. */
export default function IntelligenceLauncher({ choices = [], operation, label = "AI help", sourceRead }: Launcher) {
  const [open, setOpen] = useState(false);
  const { kinds, failed } = useOfferedKinds();
  if (!kinds?.length && !failed && !open) return null;
  return (
    <>
      <Action title={label} onPress={() => setOpen(true)} />
      {open && (
        <IntelligenceSheet choices={choices} sourceRead={sourceRead} operation={operation} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

export function IntelligenceSheet(props: LocalHelpSheetProps) {
  return (
    <Suspense fallback={null}>
      <LocalHelpSheet {...props} />
    </Suspense>
  );
}
