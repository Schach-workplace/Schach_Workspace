// Connect 2.0 T050: workflow automation helpers shared by web and mobile.
//
// Automations are off by default behind tenant flags (an admin turns them
// on). Every parser here fails closed: a missing or older server, an
// unexpected shape or an unknown type means "not available", never a guess.
// Web offers the room-manager and admin screens; mobile shows the room's
// automations and their status read-only, with a "manage on web" notice.

export const AUTOMATION_CATALOG_VERSION = 1;

export type TriggerType =
  | "message.posted"
  | "decision.approved"
  | "task.linked"
  | "meeting.ended"
  | "form.submitted";
export type ActionType = "message.post" | "task.create" | "webhook.call";
export type WorkflowStatus = "active" | "paused";
export type RunStatus = "queued" | "succeeded" | "failed" | "suppressed" | "rate_limited" | "canceled";

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  "message.posted": "Message posted",
  "decision.approved": "Decision approved",
  "task.linked": "Task created from a message",
  "meeting.ended": "Meeting ended",
  "form.submitted": "Form submitted by an integration",
};

export const ACTION_LABELS: Record<ActionType, string> = {
  "message.post": "Post a message",
  "task.create": "Create a task",
  "webhook.call": "Call a webhook",
};

export const TASK_PRIORITIES = ["critical", "high", "medium", "low"] as const;
export const MAX_WORKFLOW_ACTIONS = 5;

/** Mobile shows automations read-only. */
export const MANAGE_ON_WEB = "Automations are managed on the web app by room owners, moderators and admins.";

export interface TenantFeatures {
  workflowAutomation: boolean;
  calendarConnector: boolean;
  canManage: boolean;
  /** The caller has a stored calendar connection (also while the connector is off). */
  calendarConnected?: boolean;
  /** Raw flag states, sent to admins only. */
  flags?: { workflow_automation: boolean; calendar_connector: boolean };
  calendarConfigured?: boolean;
}

export interface WorkflowAction {
  type: ActionType;
  body?: string;
  title?: string;
  ownerId?: string;
  priority?: string;
  endpointId?: string;
}

export interface WorkflowDefinition {
  version: number;
  name: string;
  trigger: TriggerType;
  triggerConfig: { keyword?: string };
  actions: WorkflowAction[];
  serviceAccountId: string;
  publishedBy: string;
  publishedAt: string;
}

export interface WorkflowSummary {
  id: string;
  name: string;
  trigger: TriggerType;
  status: WorkflowStatus;
  pausedReason?: string;
  currentVersion: number;
  actionTypes: ActionType[];
  definition?: WorkflowDefinition;
}

export interface RunStep {
  action: ActionType;
  status: "pending" | "done";
  messageId?: string;
  taskId?: string;
  httpStatus?: number;
}

export interface WorkflowRun {
  id: string;
  version: number;
  trigger: TriggerType;
  source: "event" | "token";
  status: RunStatus;
  error?: string;
  attempts: number;
  createdAt: string;
  finishedAt?: string;
  nextAttemptAt?: string;
  steps: RunStep[];
}

export interface RoomAutomation {
  workflows: WorkflowSummary[];
  canManage: boolean;
  canSeeRuns: boolean;
  serviceAccounts: { id: string; name: string; actions: ActionType[] }[];
  endpoints: { id: string; name: string; host: string }[];
}

const enc = encodeURIComponent;

// Company-relative paths (callers prefix /companies/{cid} as they do today).
export const featuresPath = "/connect/v2/features";
export const featurePath = (feature: "workflow_automation" | "calendar_connector") => `${featuresPath}/${enc(feature)}`;
export const catalogPath = "/connect/v2/automation/catalog";
export const serviceAccountsPath = "/connect/v2/automation/service-accounts";
export const serviceAccountPath = (id: string) => `${serviceAccountsPath}/${enc(id)}`;
export const serviceTokensPath = (id: string) => `${serviceAccountPath(id)}/tokens`;
export const serviceTokenPath = (id: string, token: string) => `${serviceTokensPath(id)}/${enc(token)}`;
export const webhooksPath = "/connect/v2/automation/webhooks";
export const webhookPath = (id: string) => `${webhooksPath}/${enc(id)}`;
export const roomAutomationPath = (conversationId: string) => `/conversations/${enc(conversationId)}/automation`;
export const workflowsPath = (conversationId: string) => `${roomAutomationPath(conversationId)}/workflows`;
export const workflowPath = (conversationId: string, id: string) => `${workflowsPath(conversationId)}/${enc(id)}`;
export const workflowVersionsPath = (conversationId: string, id: string) => `${workflowPath(conversationId, id)}/versions`;
export const workflowRunsPath = (conversationId: string, id: string) => `${workflowPath(conversationId, id)}/runs`;
export const calendarPath = "/connect/v2/calendar";
export const calendarAuthorizePath = `${calendarPath}/authorize`;
export const calendarCallbackPath = `${calendarPath}/callback`;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const isTrigger = (v: unknown): v is TriggerType => typeof v === "string" && v in TRIGGER_LABELS;
const isAction = (v: unknown): v is ActionType => typeof v === "string" && v in ACTION_LABELS;

/** Fail closed: anything but an explicit true is off. */
export function parseFeatures(raw: unknown): TenantFeatures {
  const out: TenantFeatures = { workflowAutomation: false, calendarConnector: false, canManage: false };
  if (!isObject(raw)) return out;
  const f = isObject(raw.features) ? raw.features : {};
  out.workflowAutomation = f.workflowAutomation === true;
  out.calendarConnector = f.calendarConnector === true;
  out.canManage = raw.canManage === true;
  if (raw.calendarConnected === true) out.calendarConnected = true;
  if (isObject(raw.flags)) {
    out.flags = {
      workflow_automation: raw.flags.workflow_automation === true,
      calendar_connector: raw.flags.calendar_connector === true,
    };
    out.calendarConfigured = raw.calendarConfigured === true;
  }
  return out;
}

function parseAction(raw: unknown): WorkflowAction | null {
  if (!isObject(raw) || !isAction(raw.type)) return null;
  const a: WorkflowAction = { type: raw.type };
  for (const k of ["body", "title", "ownerId", "priority", "endpointId"] as const) {
    if (typeof raw[k] === "string" && raw[k]) a[k] = raw[k] as string;
  }
  return a;
}

function parseDefinition(raw: unknown): WorkflowDefinition | undefined {
  if (!isObject(raw) || !isTrigger(raw.trigger) || !Array.isArray(raw.actions)) return undefined;
  const actions = raw.actions.map(parseAction);
  if (actions.some((a) => a === null)) return undefined;
  const config = isObject(raw.triggerConfig) ? raw.triggerConfig : {};
  return {
    version: typeof raw.version === "number" ? raw.version : 0,
    name: str(raw.name),
    trigger: raw.trigger,
    triggerConfig: typeof config.keyword === "string" && config.keyword ? { keyword: config.keyword } : {},
    actions: actions as WorkflowAction[],
    serviceAccountId: str(raw.serviceAccountId),
    publishedBy: str(raw.publishedBy),
    publishedAt: str(raw.publishedAt),
  };
}

/** Workflows with an unknown trigger or action (a newer catalog) are left out. */
export function parseRoomAutomation(raw: unknown): RoomAutomation {
  const out: RoomAutomation = { workflows: [], canManage: false, canSeeRuns: false, serviceAccounts: [], endpoints: [] };
  if (!isObject(raw) || !Array.isArray(raw.workflows)) return out;
  for (const w of raw.workflows) {
    if (!isObject(w) || !str(w.id) || !isTrigger(w.trigger) || !Array.isArray(w.actionTypes) || !w.actionTypes.every(isAction)) continue;
    const item: WorkflowSummary = {
      id: str(w.id),
      name: str(w.name),
      trigger: w.trigger,
      status: w.status === "active" ? "active" : "paused",
      currentVersion: typeof w.currentVersion === "number" ? w.currentVersion : 0,
      actionTypes: w.actionTypes as ActionType[],
    };
    if (str(w.pausedReason)) item.pausedReason = str(w.pausedReason);
    const definition = parseDefinition(w.definition);
    if (definition) item.definition = definition;
    out.workflows.push(item);
  }
  out.canManage = raw.canManage === true;
  out.canSeeRuns = raw.canSeeRuns === true;
  if (out.canManage && Array.isArray(raw.serviceAccounts)) {
    for (const s of raw.serviceAccounts) {
      if (isObject(s) && str(s.id) && Array.isArray(s.actions))
        out.serviceAccounts.push({ id: str(s.id), name: str(s.name), actions: s.actions.filter(isAction) });
    }
  }
  if (out.canManage && Array.isArray(raw.endpoints)) {
    for (const e of raw.endpoints) {
      if (isObject(e) && str(e.id)) out.endpoints.push({ id: str(e.id), name: str(e.name), host: str(e.host) });
    }
  }
  return out;
}

const RUN_STATUSES: RunStatus[] = ["queued", "succeeded", "failed", "suppressed", "rate_limited", "canceled"];

export function parseRuns(raw: unknown): WorkflowRun[] {
  if (!isObject(raw) || !Array.isArray(raw.runs)) return [];
  const out: WorkflowRun[] = [];
  for (const r of raw.runs) {
    if (!isObject(r) || !str(r.id) || !RUN_STATUSES.includes(r.status as RunStatus) || !isTrigger(r.trigger)) continue;
    const steps: RunStep[] = [];
    for (const s of Array.isArray(r.steps) ? r.steps : []) {
      if (!isObject(s) || !isAction(s.action)) continue;
      const step: RunStep = { action: s.action, status: s.status === "done" ? "done" : "pending" };
      if (str(s.messageId)) step.messageId = str(s.messageId);
      if (str(s.taskId)) step.taskId = str(s.taskId);
      if (typeof s.httpStatus === "number") step.httpStatus = s.httpStatus;
      steps.push(step);
    }
    const run: WorkflowRun = {
      id: str(r.id),
      version: typeof r.version === "number" ? r.version : 0,
      trigger: r.trigger,
      source: r.source === "token" ? "token" : "event",
      status: r.status as RunStatus,
      attempts: typeof r.attempts === "number" ? r.attempts : 0,
      createdAt: str(r.createdAt),
      steps,
    };
    if (str(r.error)) run.error = str(r.error);
    if (str(r.finishedAt)) run.finishedAt = str(r.finishedAt);
    if (str(r.nextAttemptAt)) run.nextAttemptAt = str(r.nextAttemptAt);
    out.push(run);
  }
  return out;
}

export const triggerLabel = (t: string) => (isTrigger(t) ? TRIGGER_LABELS[t] : "Unknown trigger");
export const actionLabel = (a: string) => (isAction(a) ? ACTION_LABELS[a] : "Unknown action");

export function workflowStatusLabel(w: Pick<WorkflowSummary, "status" | "pausedReason">): string {
  if (w.status === "active") return "Active";
  if (w.pausedReason === "circuit_open") return "Paused: too many runs (circuit breaker). Resume when the cause is fixed.";
  return "Paused";
}

const ERROR_LABELS: Record<string, string> = {
  authority_lost: "The publisher or service account lost the access this workflow needs.",
  loop_prevented: "Skipped: started by another automation (loop prevention).",
  workflow_rate_limit: "Skipped: too many runs for this workflow.",
  tenant_rate_limit: "Skipped: too many automation runs in this company.",
  feature_disabled: "Canceled: automations were switched off.",
  workflow_paused: "Canceled: the workflow was paused.",
  endpoint_disabled: "The webhook endpoint is disabled.",
  blocked_destination: "The webhook address is not allowed (private or loopback).",
  redirect: "The webhook answered with a redirect, which is never followed.",
  http_4xx: "The webhook refused the request.",
  http_5xx: "The webhook failed; retried with backoff.",
  attempts_exhausted: "Stopped after too many attempts without a result.",
  http_408: "The webhook timed out; retried with backoff.",
  http_429: "The webhook was rate limited; retried with backoff.",
  timeout: "The webhook timed out; retried with backoff.",
  network: "The webhook could not be reached; retried with backoff.",
  content_rejected: "The message could not be posted.",
  message_rejected: "The message could not be posted.",
  task_rejected: "The task could not be created.",
};

export function runStatusLabel(run: Pick<WorkflowRun, "status" | "error" | "attempts">): string {
  const base: Record<RunStatus, string> = {
    queued: run.attempts > 0 ? "Retrying" : "Queued",
    succeeded: "Succeeded",
    failed: "Failed",
    suppressed: "Suppressed",
    rate_limited: "Rate limited",
    canceled: "Canceled",
  };
  const detail = run.error ? ERROR_LABELS[run.error] ?? "Error: " + run.error : "";
  return detail ? `${base[run.status]} · ${detail}` : base[run.status];
}

export interface WorkflowDraft {
  name: string;
  serviceAccountId: string;
  trigger: TriggerType;
  keyword: string;
  actions: WorkflowAction[];
}

/** Client-side check before sending; the server re-validates everything. */
export function workflowDraftProblem(d: WorkflowDraft): string {
  if (!d.name.trim() || d.name.length > 120) return "Name the workflow (up to 120 characters).";
  if (!isTrigger(d.trigger)) return "Choose a trigger.";
  if (d.keyword.trim() && d.trigger !== "message.posted") return "Only a message trigger takes a keyword.";
  if (!d.serviceAccountId) return "Choose a service account.";
  if (d.actions.length < 1 || d.actions.length > MAX_WORKFLOW_ACTIONS) return "Choose 1–5 actions.";
  for (const a of d.actions) {
    if (a.type === "message.post" && !a.body?.trim()) return "Write the message to post.";
    if (a.type === "task.create" && (!a.title?.trim() || !a.ownerId)) return "A task needs a title and an explicit owner.";
    if (a.type === "webhook.call" && !a.endpointId) return "Choose a webhook endpoint.";
  }
  return "";
}

/** The create/publish body: only the fields each action type takes. */
export function workflowBody(d: WorkflowDraft, expectedVersion?: number) {
  const actions = d.actions.map((a) => {
    if (a.type === "message.post") return { type: a.type, body: (a.body ?? "").trim() };
    if (a.type === "task.create")
      return { type: a.type, title: (a.title ?? "").trim(), ownerId: a.ownerId ?? "", priority: a.priority || "medium" };
    return { type: a.type, endpointId: a.endpointId ?? "" };
  });
  const body: Record<string, unknown> = {
    name: d.name.trim(),
    serviceAccountId: d.serviceAccountId,
    trigger: d.trigger,
    triggerConfig: d.trigger === "message.posted" && d.keyword.trim() ? { keyword: d.keyword.trim() } : {},
    actions,
  };
  if (expectedVersion !== undefined) body.expectedVersion = expectedVersion;
  return body;
}

export function draftFromDefinition(d: WorkflowDefinition): WorkflowDraft {
  return { name: d.name, serviceAccountId: d.serviceAccountId, trigger: d.trigger, keyword: d.triggerConfig.keyword ?? "", actions: d.actions.map((a) => ({ ...a })) };
}
