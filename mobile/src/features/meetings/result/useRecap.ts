// M9-T15.1: the recaps of one call, from the old sheet MeetingRecap.tsx: choose parts of the transcript, check the draft
// of the AI, approve it, make a task from each step. Nothing is shared and no task exists before a person approves.
// The page gives this hook a new key for another company or call.
import * as Crypto from "expo-crypto";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  RECAP_POLL_MS,
  chooseThatFit,
  createRecapBody,
  parseRecap,
  parseRecapList,
  parseRecapSources,
  parseReviewPreview,
  parseTaskPreview,
  recapPath,
  recapSourcesPath,
  recapTaskPath,
  recapsPath,
  reviewBody,
  selectionFits,
  selectionSize,
  startReview,
  type Recap,
  type RecapItem,
  type RecapSources,
  type RecapTaskPreview,
} from "../../../../../shared/communication/meetingRecap";
import { client } from "../../../client";
import { isRefused, notAvailableText } from "../../shell/accessRule";
import type { RecapEdit, StepEdit } from "./recapWords";

/** none: this person never had a recap or a transcript here. refused: it was taken away. */
export type RecapStatus = "loading" | "ready" | "none" | "refused" | "failed";
export type RecapWork = "open" | "create" | "check" | "approve" | "discard" | "checkTask" | "makeTask";

export interface RecapOptions {
  company: string;
  call: string;
  foreground: boolean;
  /** The recap that opens with the page, "" for none. */
  pick: (recaps: readonly Recap[]) => string;
}

const emptyStep = { reviewerId: "", departmentId: "", priority: "medium" };

const startEdit = (recap: Recap): RecapEdit => {
  const review = startReview(recap);
  return { ...review, actions: review.actions.map((step) => ({ ...step, ...emptyStep })) };
};

/** The body of the check and of the approval must be the same: the server compares them. */
function editBody(recap: Recap, edit: RecapEdit, reviewHash = "") {
  const body = reviewBody(recap, edit, reviewHash);
  return {
    ...body,
    items: body.items.map((item, i) => {
      const { reviewerId, departmentId, priority } = edit.actions[i];
      return {
        ...item,
        priority,
        ...(reviewerId ? { reviewerId } : {}),
        ...(departmentId ? { departmentId } : {}),
      };
    }),
  };
}

const wordsOf = (e: unknown) => (e as Error)?.message || "That did not work. Try again.";

export function useRecap({ company, call, foreground, pick }: RecapOptions) {
  const [status, setStatus] = useState<RecapStatus>("loading");
  const [sources, setSources] = useState<RecapSources | null>(null);
  const [recaps, setRecaps] = useState<Recap[]>([]);
  const [recap, setRecap] = useState<Recap | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [edit, setEdit] = useState<RecapEdit | null>(null);
  const [preview, setPreview] = useState<{ reviewHash: string; blockedUserIds: string[] } | null>(null);
  const [task, setTask] = useState<{ item: RecapItem; preview: RecapTaskPreview } | null>(null);
  const [problem, setProblem] = useState("");
  const [working, setWorking] = useState<RecapWork | null>(null);
  const [linesState, setLinesState] = useState<"" | "loading" | "failed">("");
  const moreRunning = useRef(false);
  const alive = useRef(true);
  const running = useRef(false);
  const reading = useRef(0);
  const shown = useRef("");
  // One key per selection: a retry after a lost answer is the same recap
  const attempt = useRef("");

  // A 404 (older server, or no right to the transcript) is told on this page and does not reset the app
  const ask = (path: string, method = "GET", body?: unknown) =>
    client.requestRecap<unknown>(`/companies/${encodeURIComponent(company)}${path}`, method, body);

  function show(next: Recap | null) {
    shown.current = next?.id ?? "";
    setRecap(next);
    setEdit(next?.draft ? startEdit(next) : null);
    setPreview(null);
    setTask(null);
  }
  function choose(ids: string[]) {
    setChosen(ids);
    attempt.current = "";
  }
  /** The call itself is refused: nothing of its transcript or recaps may stay. */
  function dropAll() {
    show(null);
    setRecaps([]);
    setSources(null);
    choose([]);
    setProblem(notAvailableText);
    setStatus("refused");
  }
  /** null: refused, and its words are gone from the page. */
  async function read(id: string): Promise<Recap | null> {
    try {
      const answer = parseRecap(await ask(recapPath(call, id)));
      if (!answer) throw new Error("The recap did not load. Try again.");
      return answer;
    } catch (e) {
      if (!isRefused(e)) throw e;
      if (alive.current) {
        setRecaps((list) => list.filter((one) => one.id !== id));
        if (shown.current === id) show(null);
        setProblem(notAvailableText);
      }
      return null;
    }
  }

  async function load() {
    const mine = ++reading.current;
    const current = () => alive.current && mine === reading.current;
    try {
      const [list, available] = await Promise.all([ask(recapsPath(call)), ask(recapSourcesPath(call))]);
      if (!current()) return;
      const next = parseRecapList(list);
      setProblem("");
      setRecaps(next);
      setSources(parseRecapSources(available));
      setLinesState((now) => (now === "failed" ? "" : now));
      const id = pick(next);
      const opened = id ? await read(id) : null;
      if (!current()) return;
      show(opened);
      setStatus("ready");
    } catch (e) {
      if (!current()) return;
      if (isRefused(e)) {
        const never = status === "loading" && (e as { status?: unknown }).status === 404;
        dropAll();
        if (never) {
          setProblem("");
          setStatus("none");
        }
        return;
      }
      setProblem(wordsOf(e));
      setStatus((now) => (now === "ready" ? now : "failed"));
    }
  }

  const loadEvent = useEffectEvent(load);
  useEffect(() => {
    let open = true;
    alive.current = true;
    void Promise.resolve().then(() => {
      if (open) void loadEvent();
    });
    return () => {
      open = false;
      alive.current = false;
    };
  }, [company, call]);

  const waiting = recap?.state === "generating" && foreground ? recap.id : "";
  const poll = useEffectEvent(async (id: string) => {
    try {
      const next = await read(id);
      if (alive.current && next && shown.current === id && next.state !== "generating") {
        setProblem("");
        setRecaps((list) => list.map((one) => (one.id === id ? { ...one, state: next.state } : one)));
        show(next);
      }
    } catch (e) {
      if (alive.current && shown.current === id) setProblem(wordsOf(e));
    }
  });
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void poll(waiting), RECAP_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting]);

  /** One thing at a time. @returns true when it worked and the page is still open. */
  async function act(kind: RecapWork, work: () => Promise<void>): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setWorking(kind);
    setProblem("");
    try {
      await work();
      return alive.current;
    } catch (e) {
      if (!alive.current) return false;
      // It went out of date while the person checked it: show that, not the old words
      if (shown.current && (e as { code?: unknown }).code === "recap_stale") {
        const next = await read(shown.current).catch(() => null);
        if (!alive.current) return false;
        if (next) show(next);
      }
      setProblem(wordsOf(e));
      return false;
    } finally {
      running.current = false;
      if (alive.current) setWorking(null);
    }
  }

  /** The next lines. Not in `act`: the page asks by itself, and a tap on "Write a draft" must work meanwhile. */
  async function more(): Promise<void> {
    if (!sources || sources.nextOffset === undefined || moreRunning.current) return;
    const { transcriptId, nextOffset } = sources;
    moreRunning.current = true;
    if (linesState === "failed") setProblem("");
    setLinesState("loading");
    try {
      const next = parseRecapSources(await ask(recapSourcesPath(call, transcriptId, nextOffset)));
      if (!alive.current) return;
      // Only under the lines that it belongs to: the page may have been read again meanwhile
      setSources((now) =>
        now?.transcriptId === transcriptId && now.nextOffset === nextOffset
          ? { ...next, segments: [...now.segments, ...next.segments] }
          : now,
      );
      setLinesState("");
    } catch (e) {
      if (!alive.current) return;
      setLinesState("failed");
      if (isRefused(e)) dropAll();
      else setProblem(wordsOf(e));
    } finally {
      moreRunning.current = false;
    }
  }

  const selectable = sources?.segments.filter((one) => one.selectable) ?? [];
  const picked = selectable.filter((one) => chosen.includes(one.segmentId));
  const size = selectionSize(picked);

  return {
    status,
    sources,
    recaps,
    recap,
    problem,
    working,
    clearProblem: () => setProblem(""),
    /** Reads everything again. A draft that is being checked would lose its changes. */
    load,
    open: (id: string) =>
      act("open", async () => {
        const answer = await read(id);
        if (alive.current && answer) show(answer);
      }),

    // Step 1: the parts of the transcript
    chosen,
    choose,
    chooseAll: () => sources && choose(chooseThatFit(selectable, sources.limits).map((one) => one.segmentId)),
    size,
    fits: !!sources && selectionFits(size, sources.limits),
    more,
    linesState,
    create: () =>
      act("create", async () => {
        if (!sources || !picked.length) return;
        attempt.current ||= Crypto.randomUUID();
        const answer = parseRecap(
          await ask(recapsPath(call), "POST", createRecapBody(sources, picked, attempt.current)),
        );
        if (!alive.current) return;
        if (!answer) throw new Error("The draft did not open. Try again.");
        setRecaps((list) => [answer, ...list.filter((one) => one.id !== answer.id)]);
        choose([]);
        show(answer);
      }),
    /** Back to step 1, for example after a draft that failed. */
    startAgain: () => {
      show(null);
      setProblem("");
    },

    // Step 2: the draft
    edit,
    changed: !!recap && !!edit && JSON.stringify(edit) !== JSON.stringify(startEdit(recap)),
    change: (patch: Partial<RecapEdit>) => {
      setEdit((now) => now && { ...now, ...patch });
      setPreview(null); // a change always needs a new check
    },
    changeStep: (index: number, patch: Partial<StepEdit>) => {
      setEdit((now) => now && { ...now, actions: now.actions.map((step, i) => (i === index ? { ...step, ...patch } : step)) });
      setPreview(null);
    },
    /** @param segmentIds the lines it comes from: the server takes no step without them */
    addStep: (segmentIds: string[]) => {
      setEdit(
        (now) =>
          now && {
            ...now,
            actions: [...now.actions, { title: "", description: "", segmentIds, ownerId: "", dueDate: "", ...emptyStep }],
          },
      );
      setPreview(null);
    },
    preview,
    closePreview: () => setPreview(null),
    check: () =>
      act("check", async () => {
        if (!recap || !edit) return;
        const answer = parseReviewPreview(await ask(recapPath(call, recap.id, "preview"), "POST", editBody(recap, edit)));
        if (alive.current) setPreview(answer);
      }),
    approve: () =>
      act("approve", async () => {
        if (!recap || !edit || !preview?.reviewHash) throw new Error("Check the recap again.");
        const answer = parseRecap(
          await ask(recapPath(call, recap.id, "approve"), "POST", editBody(recap, edit, preview.reviewHash)),
        );
        if (alive.current) show(answer);
      }),
    /** Discards a draft, or takes back an approved recap: then nobody can read it any more. */
    discard: () =>
      act("discard", async () => {
        if (!recap) return;
        await ask(recapPath(call, recap.id, "discard"), "POST");
        if (!alive.current) return;
        setRecaps((list) => list.filter((one) => one.id !== recap.id));
        show(null);
      }),

    // A task from a step: first the server says who will see it, then a person confirms
    task,
    closeTask: () => {
      setTask(null);
      setProblem("");
    },
    checkTask: (item: RecapItem) =>
      act("checkTask", async () => {
        if (!recap) return;
        const answer = parseTaskPreview(await ask(recapTaskPath(call, recap.id, item.id, true), "POST"));
        if (!alive.current) return;
        if (answer.reviewHash) return setTask({ item, preview: answer });
        // Somebody made the task a moment ago: the step shows it
        const next = await read(recap.id);
        if (alive.current && next) show(next);
      }),
    makeTask: () =>
      act("makeTask", async () => {
        if (!recap || !task) return;
        await ask(recapTaskPath(call, recap.id, task.item.id), "POST", {
          reviewHash: task.preview.reviewHash,
          confirmAudience: true,
        });
        const next = await read(recap.id);
        if (alive.current && next) show(next);
      }),
  };
}

export type RecapState = ReturnType<typeof useRecap>;
