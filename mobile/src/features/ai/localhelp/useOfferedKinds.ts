// M3-T07.1: which kinds of AI help this server has. A page shows its button only when there is at least one.
import { useState } from "react";
import type { IntelligenceCapabilities, IntelligenceOperation } from "../../../../../shared/intelligence/types";
import { useExecutionRead } from "../../../execution";

const KINDS: readonly IntelligenceOperation[] = ["summary", "action_draft", "transcript", "report_explanation"];

export function useOfferedKinds() {
  const read = useExecutionRead<IntelligenceCapabilities>("/intelligence/capabilities", true, undefined, {
    refreshOnWorkspaceUpdate: false,
  });
  const now = read.data
    ? KINDS.filter((kind) => read.data?.operations?.[kind] === true)
    : read.denied
      ? []
      : undefined;
  // Each new reading takes the data away until its answer is there
  const [kept, setKept] = useState<readonly IntelligenceOperation[]>();
  if (now && (!kept || now.join() !== kept.join())) setKept(now);
  return {
    /** Undefined: not known yet. */
    kinds: now ?? kept,
    /** False while the server is asked again. */
    sure: !!now,
    failed: !!read.error && !read.denied,
    readAgain: read.retry,
  };
}
