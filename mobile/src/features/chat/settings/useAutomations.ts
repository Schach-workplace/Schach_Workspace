// M7-T20.4 (G-CHAT-C20): the automations of one chat, and simple words for what they do. The server checks every
// change again.
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import {
  featuresPath,
  parseFeatures,
  parseRoomAutomation,
  roomAutomationPath,
  workflowDraftProblem,
  type ActionType,
  type RoomAutomation,
  type RunStatus,
  type TriggerType,
  type WorkflowDraft,
  type WorkflowRun,
  type WorkflowSummary,
} from "../../../../../shared/communication/automation";
import { client } from "../../../client";
import type { StatusName } from "../../../ui/StatusBox";
import { isRefused } from "../../shell/accessRule";

export const TRIGGERS: Record<TriggerType, string> = {
  "message.posted": "Somebody writes a message",
  "decision.approved": "A decision is approved",
  "task.linked": "A task is made from a message",
  "meeting.ended": "A meeting ends",
  "form.submitted": "Another app sends a form",
};
export const ACTIONS: Record<ActionType, string> = {
  "message.post": "Write a message",
  "task.create": "Make a task",
  "webhook.call": "Tell another app",
};

type Known = { root: string; state: "ready" | "off" | "failed"; room: RoomAutomation | null };

export function useAutomations(company: string, id: string) {
  const root = `/companies/${company}`;
  const [known, setKnown] = useState<Known | null>(null);
  const load = useCallback(async (): Promise<Known> => {
    try {
      const features = parseFeatures(await client.request<unknown>(root + featuresPath));
      if (!features.workflowAutomation) return { root, state: "off", room: null };
      const raw = await client.request<unknown>(root + roomAutomationPath(id));
      return { root, state: "ready", room: parseRoomAutomation(raw) };
    } catch (error) {
      return { root, state: isRefused(error) ? "off" : "failed", room: null };
    }
  }, [root, id]);
  // Also after the form of an automation closed
  useFocusEffect(
    useCallback(() => {
      let current = true;
      void load().then((next) => {
        if (current) setKnown((old) => (next.state === "failed" && old?.room ? old : next));
      });
      return () => {
        current = false;
      };
    }, [load]),
  );
  const now = known?.root === root ? known : null;
  return {
    root,
    state: now?.state ?? ("loading" as const),
    room: now?.room ?? null,
    /** Reads it again. True when the new state is here. */
    reload: async (): Promise<boolean> => {
      const next = await load();
      setKnown(next);
      return next.state === "ready";
    },
  };
}

export const whenThen = ({ trigger, actionTypes }: Pick<WorkflowSummary, "trigger" | "actionTypes">) =>
  `When: ${TRIGGERS[trigger].toLowerCase()}. Then: ${actionTypes.map((type) => ACTIONS[type].toLowerCase()).join(", ")}`;

/** Before it runs: who will see what. */
export function whoSees(actions: readonly { type: ActionType; endpointId?: string }[], room: RoomAutomation, chat: string) {
  const types = new Set(actions.map(({ type }) => type));
  const apps = [
    ...new Set(
      actions
        .filter(({ type }) => type === "webhook.call")
        .map(({ endpointId }) => room.endpoints.find(({ id }) => id === endpointId)?.name ?? "another app"),
    ),
  ];
  return [
    "It works by itself, without asking again.",
    types.has("message.post") ? `Everybody in ${chat} sees the messages it writes.` : "",
    types.has("task.create") ? "The owner of a new task sees it at once." : "",
    apps.length ? `Data of this chat goes out of the app to ${apps.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export type AutomationProblem = { note: string; text: string; action?: number };

/** The first thing that is missing, in simple words. */
export function automationProblem(
  draft: WorkflowDraft,
  room: RoomAutomation,
  owners: readonly { id: string }[],
): AutomationProblem | null {
  if (!draft.name.trim()) return { note: "Name is missing", text: "Give the automation a name." };
  const account = room.serviceAccounts.find(({ id }) => id === draft.serviceAccountId);
  if (!account) return { note: "Account is missing", text: "Choose the account that does the work." };
  if (!draft.actions.length) return { note: "Action is missing", text: "Choose what happens then." };
  for (const [index, action] of draft.actions.entries()) {
    const at = (note: string, text: string) => ({ note, text, action: index });
    if (!account.actions.includes(action.type))
      return at("Choose another action", `${account.name} is not allowed to do this.`);
    if (action.type === "message.post" && !action.body?.trim()) return at("Message is missing", "Write the message.");
    if (action.type === "task.create" && !action.title?.trim())
      return at("Task title is missing", "Give the task a title.");
    if (action.type === "task.create" && !owners.some(({ id }) => id === action.ownerId))
      return at("Task owner is missing", "Choose who gets the task.");
    if (action.type === "webhook.call" && !room.endpoints.some(({ id }) => id === action.endpointId))
      return at("App is missing", "Choose which app hears about it.");
  }
  const other = workflowDraftProblem(draft);
  return other ? { note: "Check the automation", text: other } : null;
}

const RUN_LOOK: Record<RunStatus, StatusName> = {
  queued: "queued",
  succeeded: "done",
  failed: "failed",
  suppressed: "cancelled",
  rate_limited: "cancelled",
  canceled: "cancelled",
};
export const runLook = ({ status, attempts }: Pick<WorkflowRun, "status" | "attempts">): StatusName =>
  status === "queued" && attempts > 0 ? "retrying" : RUN_LOOK[status];

const RUN_REASON: Record<string, string> = {
  authority_lost: "Its account or the person who made it lost the right for this.",
  loop_prevented: "Another automation started it, so it was skipped.",
  workflow_rate_limit: "It ran too often, so this one was skipped.",
  tenant_rate_limit: "Too many automations ran in your company, so this one was skipped.",
  feature_disabled: "Automations were switched off.",
  workflow_paused: "The automation was paused.",
  endpoint_disabled: "The other app is switched off.",
  attempts_exhausted: "It tried many times without a result.",
  content_rejected: "The message could not be written.",
  message_rejected: "The message could not be written.",
  task_rejected: "The task could not be made.",
  timeout: "The other app did not answer.",
  network: "The other app did not answer.",
};
/** Why a run did not work, or "". */
export function runReason({ error }: Pick<WorkflowRun, "error">): string {
  if (!error) return "";
  return RUN_REASON[error] ?? "The other app did not take it.";
}
