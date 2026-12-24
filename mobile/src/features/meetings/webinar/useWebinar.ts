// M9-T16.1: the webinar of a channel, from the old NativeWebinar.tsx and WebinarManager.tsx: a place in it, the questions,
// and what the hosts do. The page gives it a new key for another chat.
import * as Crypto from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import { resolveWallTime } from "../../../../../shared/communication/meetings";
import {
  STAGE_REFRESH_MS,
  normalizeWebinar,
  webinarPath,
  type WebinarQuestion,
  type WebinarRegistration,
  type WebinarState,
} from "../../../../../shared/communication/stage";
import { client } from "../../../client";
import { canAskWebinar } from "../../../sessionAccess";
import { isRefused } from "../../shell/accessRule";
import { useStageReads } from "./useStageReads";

export type WebinarWork = "register" | "leave" | "ask" | "moderate" | "plan" | "questions" | "closed" | "cancelled" | "people";
export type WebinarStatus = "loading" | "ready" | "refused" | "failed";

export interface WebinarPlan {
  title: string;
  day: string;
  time: string; // on the clock of `zone`
}
export const MAX_TITLE = 120;

/** What stops the plan, or null. */
export function planProblem(plan: WebinarPlan, zone: string, now: number): { at: "title" | "day" | "time"; text: string } | null {
  const title = plan.title.trim();
  if (!title) return { at: "title", text: "Give the webinar a title." };
  if (title.length > MAX_TITLE) return { at: "title", text: `Use at most ${MAX_TITLE} characters.` };
  if (!plan.day) return { at: "day", text: "Choose the day." };
  const start = plan.time ? resolveWallTime(`${plan.day}T${plan.time}`, zone) : null;
  if (!start) return { at: "time", text: "Choose the time." };
  if (start.ms <= now) return { at: "time", text: "Choose a time that is still to come." };
  return null;
}

const wordsOf = (e: unknown) => (e as Error)?.message || "That did not work. Try again.";

export interface WebinarOptions {
  company: string;
  conversation: string;
  active: boolean; // false while the app checks the access or the part is closed
}

export function useWebinar({ company, conversation, active }: WebinarOptions) {
  const [status, setStatus] = useState<WebinarStatus>("loading");
  const [state, setState] = useState<WebinarState | null>(null);
  const [questions, setQuestions] = useState<{ rows: WebinarQuestion[]; moderate: boolean }>({ rows: [], moderate: false });
  const [people, setPeople] = useState<WebinarRegistration[] | null>(null);
  const [note, setNote] = useState("");
  const [body, setBody] = useState("");
  const [working, setWorking] = useState<WebinarWork | null>(null);
  const [problem, setProblem] = useState("");
  const sequence = useRef(0);
  const alive = useRef(true);
  const running = useRef(false);
  const shownWebinar = useRef<string | undefined>(undefined);
  // The same question keeps its key, so a retry never asks twice
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const path = "/companies/" + encodeURIComponent(company) + webinarPath(encodeURIComponent(conversation));

  async function load() {
    const mine = ++sequence.current;
    const generation = client.generation;
    const current = () => alive.current && mine === sequence.current && generation === client.generation;
    try {
      const next = normalizeWebinar(await client.request<unknown>(path));
      if (!current()) return;
      if (shownWebinar.current !== next?.webinar?.id) {
        shownWebinar.current = next?.webinar?.id;
        setQuestions({ rows: [], moderate: false });
        setPeople(null);
        setBody("");
        setNote("");
        attempt.current = null;
      }
      if (!next?.canManage) setPeople(null);
      setState(next);
      setStatus(next ? "ready" : "refused");
      if (!next?.webinar) return;
      const answer = await client.request<{ questions: WebinarQuestion[]; canModerate: boolean }>(`${path}/questions`);
      if (current())
        setQuestions({
          rows: Array.isArray(answer?.questions) ? answer.questions : [],
          moderate: answer?.canModerate === true,
        });
    } catch (e) {
      if (!current()) return;
      if (isRefused(e)) {
        // An older server, or a chat that is closed for this person: nothing of it may stay
        shownWebinar.current = undefined;
        setState(null);
        setQuestions({ rows: [], moderate: false });
        setPeople(null);
        setStatus("refused");
        return;
      }
      // What is on the page stays: the next reading comes soon
      setStatus((now) => (now === "ready" ? now : "failed"));
    }
  }
  useStageReads(company, conversation, active, STAGE_REFRESH_MS, load);
  useEffect(() => {
    alive.current = true;
    const cycle = sequence;
    return () => {
      alive.current = false;
      cycle.current++;
    };
  }, []);

  /** One thing at a time. @returns true when it worked and the page is still open. */
  async function run(kind: WebinarWork, work: () => Promise<unknown>, reload = true): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    const generation = client.generation;
    setWorking(kind);
    setProblem("");
    try {
      await work();
      if (!alive.current || generation !== client.generation) return false;
      if (reload) await load();
      return alive.current;
    } catch (e) {
      if (alive.current && generation === client.generation) {
        setProblem(wordsOf(e));
        // Somebody else changed it, or it is over: show how it is now
        if (reload) void load();
      }
      return false;
    } finally {
      running.current = false;
      if (alive.current) setWorking(null);
    }
  }

  const webinar = state?.webinar ?? null;
  const open = webinar?.state === "open";
  const update = (kind: WebinarWork, change: Record<string, unknown>) =>
    run(kind, async () => {
      if (!webinar) return;
      await client.request(path, "PATCH", {
        expectedWebinarId: webinar.id,
        expectedVersion: webinar.version,
        ...change,
      });
    });

  return {
    status,
    state,
    webinar,
    open,
    problem,
    working,
    load,
    clearProblem: () => setProblem(""),

    // A place
    note,
    setNote,
    register: () =>
      run("register", async () => {
        await client.request(`${path}/registration`, "POST", { note: note.trim() });
        if (alive.current) setNote("");
      }),
    leave: () => run("leave", () => client.request(`${path}/registration`, "DELETE")),

    // Questions
    questions: questions.rows,
    canModerate: questions.moderate && open,
    canAsk: !!state && !!webinar && open && webinar.questionsOpen && canAskWebinar(state, webinar.registrationRequired),
    body,
    setBody,
    ask: () =>
      run("ask", async () => {
        const text = body.trim();
        if (!text) return;
        if (attempt.current?.body !== text) attempt.current = { body: text, key: Crypto.randomUUID() };
        await client.request(`${path}/questions`, "POST", { clientKey: attempt.current.key, body: text });
        attempt.current = null;
        if (alive.current) setBody("");
      }),
    moderate: (id: string, next: "approved" | "answered" | "dismissed") =>
      run("moderate", () => client.request(`${path}/questions/${encodeURIComponent(id)}`, "POST", { state: next })),

    // Hosts
    canManage: state?.canManage === true,
    plan: (plan: WebinarPlan, zone: string) =>
      run("plan", async () => {
        const start = resolveWallTime(`${plan.day}T${plan.time}`, zone);
        if (!start) throw new Error("Choose the day and the time.");
        await client.request(path, "POST", { title: plan.title.trim(), startsAt: new Date(start.ms).toISOString() });
      }),
    turnQuestions: () => update("questions", { questionsOpen: !webinar?.questionsOpen }),
    end: (next: "closed" | "cancelled") => update(next, { state: next }),
    /** Who signed up, with the notes. Read only when a host asks, and not kept after that. */
    people,
    loadPeople: () =>
      run(
        "people",
        async () => {
          const id = webinar?.id;
          const answer = await client.request<{ registrations: WebinarRegistration[] }>(`${path}/registrations`);
          if (alive.current && shownWebinar.current === id) setPeople(answer?.registrations ?? []);
        },
        false,
      ),
    closePeople: () => setPeople(null),
  };
}

export type WebinarView = ReturnType<typeof useWebinar>;
