/** The fields of a call-history row (A09) that decide its timeline label. */
export interface CallHistoryRow {
  state: string;
  /** T028 canonical phase; absent on rows written before it. */
  phase?: string;
  createdBy?: string;
  answered?: boolean;
  declined?: boolean;
}

export type CallHistoryStatus =
  | "Declined"
  | "In progress"
  | "Completed"
  | "No answer"
  | "Missed"
  | "Cancelled"
  | "Failed";

/**
 * Projects a call-history row (server state active/ended/missed plus the
 * derived answered/declined flags) onto the label every client shows. A call
 * closed by the server after everyone left is `ended` + answered; the
 * unanswered sweeper (call_missed) produces `missed`. The T028 phase adds a
 * caller's cancel (Cancelled for the caller, Missed for the callee) and a
 * call that could not connect (Failed).
 */
export function callHistoryStatus(call: CallHistoryRow, user?: string): CallHistoryStatus {
  const outgoing = call.createdBy === user;
  return call.declined || call.state === "declined" || call.phase === "declined" ? "Declined"
    : call.state === "active" ? "In progress"
    : call.answered ? "Completed"
    : call.phase === "cancelled" ? (outgoing ? "Cancelled" : "Missed")
    : call.phase === "failed" ? "Failed"
    : outgoing ? "No answer" : "Missed";
}

export const callKindLabel = (kind: string) => (kind === "video" ? "Video call" : "Voice call");
