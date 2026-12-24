// M7-T19.1, from src/PublicationSheet.tsx: makes a task, a request or an expense out of a chat message. The server first
// says who will see the text. A second try sends exactly the same with the same key, so nothing is ever made twice.
import * as Crypto from "expo-crypto";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { client } from "../../../client";
import { exactMinor } from "../../../publication";
import { useRamInput } from "../../../ramInput";
import { DeadlineChoiceError, workDeadline } from "../../../workDates";
import type { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation, Message } from "../../shell/workspaceTypes";

export type WorkKind = "task" | "request" | "expense";

// Mirrors backend previewTaskConversion. "existing" means this instruction
// action already has a task: no new task is created, the message links to
// that task and the audience listed is the existing task's audience.
export interface PublicationPreview {
  outcome?: "created" | "existing";
  existingTaskId?: string;
  existingTaskTitle?: string;
  audienceUserIds: string[];
  notice: string;
}
/** One of the tasks that a message was split into. */
export interface WorkAction {
  id: string;
  title: string;
  sourceRevision: number;
}
export interface MadeWork {
  kind: WorkKind;
  id: string; // "" when the server did not say it
  existing: boolean; // the message had this task already
}

export type PublicationOptions = {
  w: Pick<ReturnType<typeof useWorkspace>, "company" | "session" | "work" | "refresh">;
  source: Message;
  conversation: Conversation;
  /** One kind with its own frozen key and attempt. Without it the person chooses, as on the page of before. */
  only?: WorkKind;
  firstTitle?: string; // the title at the start. Without it the raw text of the message
  toMinor?: (amount: string) => number; // how the page writes an amount
  onClose?: () => void; // at once after it is made
  onCreated?: (made: MadeWork) => void; // after the lists were read again
};

const formOf = (conversation: string, source: string, only?: WorkKind) => {
  const part = !only ? ":publication:" : only === "task" ? ":task-conversion:" : `:publication-${only}:`;
  return conversation + part + source;
};

/** The server looked at it and said no: nothing was made. Without an answer nobody knows. */
const isRefusal = (error: unknown) => {
  const status = Number((error as { status?: unknown } | null)?.status);
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
};

export function usePublication({
  w,
  source,
  conversation,
  only,
  firstTitle = source.body.slice(0, 200),
  toMinor = exactMinor,
  onClose,
  onCreated,
}: PublicationOptions) {
  // Each kind keeps its own frozen key/attempt, separate from the other work of the same message.
  const form = formOf(conversation.id, source.id, only);
  const [storedMode, setMode, retireMode] = useRamInput<string>(form, "mode", "request");
  const mode = only ?? storedMode;
  const [title, setTitle, retireTitle] = useRamInput(form, "title", firstTitle);
  const [excerpt, setExcerpt, retireExcerpt] = useRamInput(form, "excerpt", "");
  const [owner, setOwner, retireOwner] = useRamInput(form, "owner", w.session!.user.id);
  const [reviewer, setReviewer, retireReviewer] = useRamInput(form, "reviewer", "");
  const [department, setDepartment, retireDepartment] = useRamInput(form, "department", w.work?.me.departmentId ?? "");
  const [dueDate, setDueDate, retireDueDate] = useRamInput(form, "dueDate", "");
  const [timed, setTimed, retireTimed] = useRamInput(form, "timed", false);
  const [instant, setInstant, retireInstant] = useRamInput(form, "instant", "");
  const [zone] = useRamInput(form, "zone", w.work?.company.timezone ?? "Asia/Kolkata");
  const [vendor, setVendor, retireVendor] = useRamInput(form, "vendor", "");
  const [amount, setAmount, retireAmount] = useRamInput(form, "amount", "");
  const [category, setCategory, retireCategory] = useRamInput(form, "category", "");
  const [localTime, setLocalTime, retireLocalTime] = useRamInput(form, "localTime", "");
  const [actionId, setActionId, retireActionId] = useRamInput(form, "actionId", "primary");
  const [key, , retireKey] = useRamInput(form, "key", () => Crypto.randomUUID());
  const [pending, setPending, retirePending] = useRamInput<{ path: string; body: unknown } | null>(form, "pending", null);

  const [preview, setPreview] = useState<PublicationPreview | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState(false);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState(false);
  const [choices, setChoices] = useState<string[]>([]);
  const [workActions, setWorkActions] = useState<WorkAction[]>([]);
  const [actionListVersion, setActionListVersion] = useState(0);
  const active = useRef(true);
  const attemptBusy = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const root = `/companies/${w.company}/conversations/${conversation.id}`;
  const splits = only === "task";
  useEffect(() => {
    if (!splits) return;
    let alive = true;
    const generation = client.generation;
    // Only current server-issued split identifiers may be selected.
    client
      .request<{ actions: WorkAction[] }>(`${root}/work-actions?anchorMessageId=${encodeURIComponent(source.id)}`)
      .then((v) => {
        if (alive && generation === client.generation)
          setWorkActions(v.actions.filter((a) => a.sourceRevision === source.revision));
      })
      .catch(() => {
        if (alive) setWorkActions([]);
      });
    return () => {
      alive = false;
    };
  }, [splits, root, source.id, source.revision, actionListVersion]);

  // Another message, a changed message or other rules of the chat: what was checked is not true any more
  const ownerKey = JSON.stringify([root, source.id, source.revision, conversation.version]);
  const [previewOwner, setPreviewOwner] = useState(ownerKey);
  if (previewOwner !== ownerKey) {
    setPreviewOwner(ownerKey);
    setPreview(null);
    setAck(false);
  }
  const ownership = useRef({ ownerKey });
  const previewRequest = useRef(0);
  useLayoutEffect(() => {
    ownership.current = { ownerKey };
    previewRequest.current++;
  }, [ownerKey]);

  function change() {
    previewRequest.current++;
    setPreview(null);
    setAck(false);
  }

  function input() {
    const common = { retryKey: key, anchorMessageId: source.id, expectedPolicyVersion: conversation.version };
    if (mode === "request")
      return {
        path: root + "/requests",
        body: { ...common, sourceRevision: source.revision, departmentId: department, title, summary: excerpt },
      };
    const publication = { excerpt, attachmentIds: [] };
    const sources = [{ messageId: source.id, revision: source.revision }];
    if (mode === "expense")
      return {
        path: root + "/expense-conversions",
        body: {
          ...common,
          sources,
          publication,
          expense: {
            departmentId: department,
            categoryId: category,
            title,
            description: "",
            vendor,
            invoiceNumber: "",
            expenseDate: dueDate,
            amountMinor: toMinor(amount),
            projectId: "",
            taskId: "",
            receiptExceptionReason: "",
          },
        },
      };
    return {
      path: root + "/task-conversions",
      body: {
        ...common,
        sources,
        publication,
        actionId: splits ? actionId : "primary",
        task: {
          title,
          description: "",
          ownerId: owner,
          reviewerId: reviewer,
          departmentId: w.work?.people.find((p) => p.id === owner)?.departmentId ?? "",
          projectId: "",
          parentId: "",
          priority: "medium",
          status: "todo",
          ...workDeadline(dueDate, timed ? localTime : "", zone, instant),
          startDate: "",
          estimatedHours: 0,
          tags: [],
          checklist: [],
          dependencies: [],
          collaborators: [],
          recurrence: "none",
          requiresApproval: !!reviewer,
        },
      },
    };
  }

  function retireAll() {
    retireMode();
    retireTitle();
    retireExcerpt();
    retireOwner();
    retireReviewer();
    retireDepartment();
    retireDueDate();
    retireTimed();
    retireInstant();
    retireVendor();
    retireAmount();
    retireCategory();
    retireLocalTime();
    retireActionId();
    retireKey();
  }

  /** @param create false: only ask the server who will see it. */
  async function perform(create: boolean) {
    if (attemptBusy.current) return;
    attemptBusy.current = true;
    setBusy(true);
    setError("");
    setRefused(false);
    const generation = client.generation;
    const target = ownership.current;
    const request = ++previewRequest.current;
    const current = () => active.current && target === ownership.current && generation === client.generation;
    try {
      const attempt = pending ?? input();
      if (create) {
        setPending(attempt);
        const answer = await client.request<{ id?: string; outcome?: string } | null>(attempt.path, "POST", attempt.body);
        if (generation !== client.generation) return;
        let closed = false;
        if (retirePending(attempt)) {
          retireAll();
          if (current()) {
            setPreview(null);
            setAck(false);
            setMade(true);
            closed = true;
            onClose?.();
          }
        }
        try {
          await w.refresh();
        } finally {
          if (closed)
            onCreated?.({ kind: mode as WorkKind, id: answer?.id ?? "", existing: answer?.outcome === "existing" });
        }
      } else {
        // A new preview always needs a fresh confirmation.
        setAck(false);
        const result = await client.request<PublicationPreview>(attempt.path + "/preview", "POST", attempt.body);
        if (current() && request === previewRequest.current) {
          setAck(false);
          setPreview(result);
        }
      }
    } catch (e) {
      if (current()) {
        if (e instanceof DeadlineChoiceError) setChoices(e.candidates);
        setRefused(isRefusal(e));
        setError((e as Error).message);
      }
    } finally {
      attemptBusy.current = false;
      if (active.current) setBusy(false);
    }
  }

  return {
    mode, setMode,
    title, setTitle,
    excerpt, setExcerpt,
    owner, setOwner,
    reviewer, setReviewer,
    department, setDepartment,
    dueDate, setDueDate,
    timed, setTimed,
    instant, setInstant,
    localTime, setLocalTime,
    zone,
    vendor, setVendor,
    amount, setAmount,
    category, setCategory,
    actionId, setActionId,
    choices, setChoices,
    workActions,
    reloadActions: () => setActionListVersion((old) => old + 1),
    ownerKey,
    preview,
    ack, setAck,
    pending,
    busy,
    made, // it is there; the lists are being read again
    error,
    typed: title !== firstTitle || !!(excerpt || reviewer || dueDate || vendor || amount),
    locked: !!pending || busy,
    /** The server said no to a try: the fields may be changed. The same key is used, because nothing was made. */
    mayChange: !!pending && refused && !busy,
    unlock() {
      retirePending(pending);
      setError("");
      setRefused(false);
      change();
    },
    change,
    perform,
  };
}
export type Publication = ReturnType<typeof usePublication>;
