// M8-T01: the words the call engine uses.
import type { CallKind } from "../../../../../shared/communication/meetings";

export type { CallKind };
export type CameraFacing = "user" | "environment";

/**
 * A call start that has not completed. Its target path and body are frozen
 * when it is first created: a retry re-sends exactly the original kind,
 * conversation and retry key, never the user's current selection.
 */
export interface PendingCall {
  readonly scope: string;
  readonly conversationId: string;
  readonly kind: CallKind;
  readonly path: string;
  readonly body: Readonly<{ kind: CallKind; retryKey: string }>;
  readonly id?: string;
}

export type CallStartPlan =
  | { type: "new" }
  | { type: "retry"; attempt: PendingCall }
  | { type: "conflict"; attempt: PendingCall };
