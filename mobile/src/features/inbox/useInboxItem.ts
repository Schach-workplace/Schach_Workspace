// M5-T02.1: one item of the Inbox and its extra actions: later, show now, hand over, remove.
// They change only the Inbox of this person. Nothing is approved or rejected here.
import { randomUUID } from "expo-crypto";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  attentionIntent,
  type AttentionTransitionInput,
  type AttentionView,
} from "../../../../shared/attention/types";
import { client } from "../../client";
import { companyDate, DeadlineChoiceError, shiftDate, workDeadline } from "../../workDates";
import { keptForms } from "../shell/keepForm";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { accessLost, answerLost, sentenceOf, statusOf } from "../tasks/taskErrors";

// --- The time of "later" --------------------------------------------------------------------------------

const HOUR_MS = 3_600_000;
/** The server refuses a later time than this. */
export const LATER_DAYS = 90;

/** Keeps the seconds: one hour is one hour. */
export const inOneHour = () => new Date(Date.now() + HOUR_MS).toISOString();
/** 9:00 am on the clock of the company. */
export const tomorrowMorning = (zone: string) =>
  workDeadline(shiftDate(companyDate(new Date(), zone), 1), "09:00", zone).dueAt;

export type LaterChoice = { date: string; time: string; instant?: string };
export type LaterTime = {
  /** Empty while something is wrong. */
  at: string;
  dateError?: string;
  timeError?: string;
  /** The clock goes back that night, so this time comes twice. The person chooses one. */
  choices: string[];
};

export function laterTime({ date, time, instant }: LaterChoice, zone: string, now: Date): LaterTime {
  const wrong = (error: Partial<LaterTime>): LaterTime => ({ at: "", choices: [], ...error });
  if (!date || !time)
    return wrong({ dateError: date ? undefined : "Pick a day.", timeError: time ? undefined : "Pick a time." });
  let at: string;
  try {
    at = workDeadline(date, time, zone, instant).dueAt;
  } catch (error) {
    return error instanceof DeadlineChoiceError
      ? wrong({ timeError: "This time comes twice that night. Choose one of them.", choices: error.candidates })
      : wrong({ timeError: "This time does not exist on that day. Choose another one." });
  }
  const wait = Date.parse(at) - now.getTime();
  if (wait <= 0) return wrong({ timeError: "This time is over. Choose a later one." });
  if (wait > LATER_DAYS * 24 * HOUR_MS) return wrong({ dateError: `Choose a time in the next ${LATER_DAYS} days.` });
  return { at, choices: [] };
}

// --- Words that are typed but not sent ------------------------------------------------------------------

/** The names of the two forms. The words stay when the sheet closes, and go away once they are sent. */
export const itemForms = (company: string, id: string) => ({
  route: `inbox-item:${company}:${id}:route`,
  resolve: `inbox-item:${company}:${id}:resolve`,
});

// --- The hook -------------------------------------------------------------------------------------------

export type ItemChoice = Parameters<typeof attentionIntent>[2];
export type ItemEvents = {
  /** The server has saved it. */
  onDone: (sent: AttentionTransitionInput, item: AttentionView | null) => void;
  /** Someone else was faster. The item loads again by itself, the list must too. */
  onChanged: () => void;
  /** Not in the Inbox of this person any more. */
  onGone: () => void;
};

const sameIntent = (a: AttentionTransitionInput, b: AttentionTransitionInput) =>
  JSON.stringify({ ...a, retryKey: "" }) === JSON.stringify({ ...b, retryKey: "" });

export function useInboxItem(id: string, { onDone, onChanged, onGone }: ItemEvents) {
  const { company, policyEpoch } = useWorkspace();
  const path = `/companies/${encodeURIComponent(company)}/attention/${encodeURIComponent(id)}`;
  const [tries, setTries] = useState(0);
  const ask = `${path}:${policyEpoch}:${tries}`;
  const [loaded, setLoaded] = useState<{ ask: string; item: AttentionView | null }>({ ask: "", item: null });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  // What did not arrive for sure. The same choice is sent again with the same key, so it counts once
  const [attempt, setAttempt] = useState<AttentionTransitionInput | null>(null);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function dropWords() {
    for (const form of Object.values(itemForms(company, id))) keptForms.drop(form);
  }
  const gone = useEffectEvent(() => {
    dropWords();
    onGone();
  });
  useEffect(() => {
    let active = true;
    const generation = client.generation;
    const put = (item: AttentionView | null) => {
      if (active) setLoaded({ ask, item: generation === client.generation ? item : null });
    };
    client.request<{ item: AttentionView }>(path).then(
      ({ item }) => put(item),
      (failure: unknown) => {
        if (active && generation === client.generation && accessLost(failure)) gone();
        else put(null);
      },
    );
    return () => {
      active = false;
    };
  }, [path, ask]);

  const ready = loaded.ask === ask;
  const item = ready ? loaded.item : null;
  const reload = () => setTries((count) => count + 1);

  async function post(intent: AttentionTransitionInput) {
    if (pending.current) return;
    pending.current = true;
    const generation = client.generation;
    setAttempt(intent);
    setSending(true);
    setError("");
    setChanged(false);
    try {
      await client.request(`${path}/transition`, "POST", intent);
      if (!alive.current) return;
      if (generation !== client.generation) return setError("We are not sure that this was saved. Try again.");
      setAttempt(null);
      dropWords();
      onDone(intent, item);
    } catch (failure) {
      if (!alive.current) return;
      if (generation !== client.generation || answerLost(failure))
        return setError("The server did not answer. Check your internet, then try again.");
      if (statusOf(failure) === 409) {
        setAttempt(null);
        setChanged(true);
        reload();
        onChanged();
        return;
      }
      setError(sentenceOf(failure));
      // The item or the chosen person is not open to this person now: the fresh item says which
      if (accessLost(failure)) {
        setAttempt(null);
        reload();
      }
    } finally {
      pending.current = false;
      if (alive.current) setSending(false);
    }
  }

  return {
    item,
    status: !ready ? ("loading" as const) : item ? ("ready" as const) : ("failed" as const),
    reload,
    sending,
    error,
    /** Someone else changed it, and `item` is the new one. */
    changed,
    async send(action: AttentionTransitionInput["action"], choice: ItemChoice = {}) {
      if (!item) return;
      const intent = attentionIntent(item, action, choice, randomUUID());
      await post(attempt && sameIntent(attempt, intent) ? attempt : intent);
    },
    /** The same action again, also for a time that was counted from now. */
    again: attempt && error ? () => void post(attempt) : undefined,
    /** Another action: the error of the last one goes away. */
    forget() {
      setError("");
      setChanged(false);
      setAttempt(null);
    },
  };
}
