// M3-T07: AI help of a page. The sheet is loaded when it opens: most visits to a page do not need it.
import { lazy, Suspense } from "react";
import type { LocalHelpSheetProps } from "./LocalHelpSheet";

const LocalHelpSheet = lazy(async () => ({ default: (await import("./LocalHelpSheet")).LocalHelpSheet }));

export function LocalHelp(props: LocalHelpSheetProps) {
  return (
    <Suspense fallback={null}>
      <LocalHelpSheet {...props} />
    </Suspense>
  );
}
