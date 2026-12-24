// M5-T01.2: the orange number on the tab Inbox (D-INBOX-01). TabBar shows 99+ above 99.
import { useWorkspace } from "../shell/WorkspaceProvider";
import { countOf, useInboxState } from "./useInbox";

/** Many bars may use it at the same time: they share one load (see useInbox.ts). */
export function useInboxCount(): number {
  return countOf(useWorkspace(), useInboxState(false));
}
