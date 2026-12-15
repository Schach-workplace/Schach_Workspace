/** The fields of a call-history row (A09) that decide its timeline label. */
export interface CallHistoryRow {
  state: string;
  createdBy?: string;
  answered?: boolean;
  declined?: boolean;
}

export type CallHistoryStatus = "Declined" | "In progress" | "Completed" | "No answer" | "Missed";

/**
 * Projects a call-history row (server state active/ended/missed plus the
 * derived answered/declined flags) onto the label every client shows. A call
 * closed by the server after everyone left is `ended` + answered; the
 * unanswered sweeper (call_missed) produces `missed`.
 */
export function callHistoryStatus(call: CallHistoryRow, user?: string): CallHistoryStatus {
  const outgoing = call.createdBy === user;
  return call.declined || call.state === "declined" ? "Declined"
    : call.state === "active" ? "In progress"
    : call.answered ? "Completed"
    : outgoing ? "No answer" : "Missed";
}

export const callKindLabel = (kind: string) => (kind === "video" ? "Video call" : "Voice call");
