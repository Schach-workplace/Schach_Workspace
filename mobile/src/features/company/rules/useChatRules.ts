// M11-T06.1: the rules for chats, recordings and guests of a company. No look. The server decides every right and counts
// what a change deletes; nothing that deletes can be saved without those numbers.
import { useEffect, useState } from "react";
import {
  changedRetention,
  CONFIRMATION_REQUIRED,
  effectText,
  parseDays,
  policyPath,
  releaseText,
  RETENTION_FIELDS,
  type ConnectPolicy,
  type EditorRole,
  type RetentionClass,
  type RetentionHold,
  type RetentionValues,
} from "../../../../../shared/communication/policy";
import { client } from "../../../client";
import { previewRetention } from "../../../retentionReview";
import { useAdminAction } from "../../../useAdminAction";
import { isRefused } from "../../shell/accessRule";
import { answerLost, isConflict, sentenceOf } from "../../tasks/taskErrors";

export const MOST_HOLD_REASON = 500;

export type SimpleChange = {
  guestsAllowed?: boolean;
  guestLinkMaxMinutes?: number | null;
  guestLinkMaxUses?: number | null;
  retentionEditor?: EditorRole;
  guestEditor?: EditorRole;
  holdEditor?: EditorRole;
  exportEditor?: EditorRole;
};
export type NewHold = { kind: string; reason: string; includeFiles: boolean };
/** What the server counted. It belongs to exactly this change. */
export type Checked = { of: string; words: string; deletes: boolean; confirmation: string };

const DAYS_KEY = (kind: RetentionClass) => RETENTION_FIELDS.find((one) => one.kind === kind)!.field;

type ReadDays = { change?: Partial<RetentionValues>; problem?: string };

/** The days as they are written, or why they cannot be saved. */
export function readDays(policy: ConnectPolicy, kind: RetentionClass, written: string): ReadDays {
  const parsed = parseDays(written, policy.limits[kind]);
  if (parsed.error)
    return { problem: `Write a whole number from 1 to ${policy.limits[kind].toLocaleString("en-IN")}, or leave it empty.` };
  const key = DAYS_KEY(kind);
  const next: RetentionValues = { ...policy.overrides, [key]: parsed.value };
  const change = changedRetention(policy.overrides, next);
  return Object.keys(change).length ? { change } : { problem: "This is the rule of now. Write another number." };
}

function wordsOf(error: unknown): string {
  if (isConflict(error)) return "Somebody changed the rules. Load them again.";
  switch ((error as { code?: unknown } | null)?.code) {
    case CONFIRMATION_REQUIRED:
      return "The numbers have changed. Check again before you save.";
    case "hold_exists":
      return "This is on hold already.";
    case "hold_released":
      return "This hold has ended already. Load the rules again.";
  }
  if (isRefused(error)) return "Nothing was saved. You cannot change this any more.";
  return sentenceOf(error);
}

/**
 * @param allowed this person leads the company: nobody else may read the rules
 * @param live the app is in front and the access is sure
 */
export function useChatRules(company: string, allowed: boolean, live: boolean) {
  const path = `/companies/${encodeURIComponent(company)}${policyPath}`;
  const [policy, setPolicy] = useState<ConnectPolicy | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed" | "denied">("loading");
  const [round, setRound] = useState(0);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [stale, setStale] = useState(false);
  const { busy, error, setError, run } = useAdminAction();

  useEffect(() => {
    if (!allowed || !live) return;
    let open = true;
    const generation = client.generation;
    client
      .request<ConnectPolicy>(path)
      .then((next) => {
        if (!open || generation !== client.generation) return;
        setPolicy(next);
        setState("ready");
        setStale(false);
      })
      .catch((problem) => {
        if (!open || generation !== client.generation) return;
        if (isRefused(problem)) setPolicy(null); // nothing of it may stay on the page
        setState(isRefused(problem) ? "denied" : "failed");
      });
    return () => {
      open = false;
    };
  }, [allowed, live, path, round]);

  function reload() {
    setError("");
    setChecked(null);
    setState("loading");
    setRound((one) => one + 1);
  }

  /** true: the server said yes. */
  async function attempt(work: (current: () => boolean) => Promise<void>): Promise<boolean> {
    let done = false;
    await run(async (current) => {
      try {
        await work(current);
        done = current();
      } catch (problem) {
        if (!current()) return;
        setChecked(null);
        // After a conflict or a lost answer only the rules of the server say what is true
        const lost = answerLost(problem);
        if (lost || isConflict(problem) || isRefused(problem)) setStale(true);
        throw Error(lost ? "No answer came. Load the rules again to see what is saved." : wordsOf(problem));
      }
    });
    return done;
  }

  async function preview(at: string, change: object, of: string, release: boolean) {
    setChecked(null);
    await attempt(async (current) => {
      let effect;
      try {
        effect = await previewRetention(at, change);
      } catch (problem) {
        // A check changes nothing, so it can simply be asked again
        if (answerLost(problem)) throw Error("No answer came. Check your internet, then try again.");
        throw problem;
      }
      if (!current()) return;
      setChecked({
        of,
        words: release ? releaseText(effect) : effectText(effect),
        deletes: effect.total > 0,
        confirmation: effect.confirmation,
      });
    });
  }

  const releasePath = (hold: RetentionHold) => `${path}/holds/${encodeURIComponent(hold.id)}/release`;
  const keepName = (change: object) => `keep:${policy?.version}:${JSON.stringify(change)}`;

  return {
    policy: allowed ? policy : null,
    state: allowed ? state : ("denied" as const),
    /** The rules on the page are not sure: load them before the next change. */
    stale,
    busy,
    error,
    clearError: () => setError(""),
    checked,
    forgetCheck: () => setChecked(null),
    reload,

    /** Guests, and who can change a part. */
    save: (change: SimpleChange) =>
      attempt(async (current) => {
        const next = await client.request<ConnectPolicy>(path, "PATCH", { expectedVersion: policy?.version, ...change });
        if (current()) setPolicy(next);
      }),

    /** Asks what the new days delete. Saves nothing. */
    checkDays: async (kind: RetentionClass, written: string) => {
      const read: ReadDays = policy ? readDays(policy, kind, written) : { problem: "Load the rules first." };
      if (!read.change) return setError(read.problem ?? "");
      await preview(path, read.change, keepName(read.change), false);
    },
    /** Saves the days that were checked, and only those. */
    saveDays: async (kind: RetentionClass, written: string): Promise<boolean> => {
      const { change } = policy ? readDays(policy, kind, written) : ({} as ReadDays);
      if (!policy || !change || checked?.of !== keepName(change)) return false;
      const { confirmation } = checked;
      return attempt(async (current) => {
        const next = await client.request<ConnectPolicy>(path, "PATCH", {
          ...change,
          expectedVersion: policy.version,
          confirmation,
        });
        if (!current()) return;
        setPolicy(next);
        setChecked(null);
      });
    },

    placeHold: async ({ kind, reason, includeFiles }: NewHold): Promise<boolean> => {
      const why = reason.trim();
      if (!why || why.length > MOST_HOLD_REASON) return false;
      const done = await attempt(async () => {
        await client.request(`${path}/holds`, "POST", {
          kind,
          reason: why,
          ...(kind === "messages" ? { includeFiles } : {}),
        });
      });
      if (done) reload();
      return done;
    },
    /** Asks what is deleted when this hold ends. */
    checkHold: (hold: RetentionHold) => preview(releasePath(hold), {}, `hold:${hold.id}`, true),
    endHold: async (hold: RetentionHold): Promise<boolean> => {
      if (checked?.of !== `hold:${hold.id}`) return false;
      const { confirmation } = checked;
      const done = await attempt(async () => {
        await client.request(releasePath(hold), "POST", { confirmation });
      });
      if (done) reload();
      return done;
    },
  };
}

export type ChatRules = ReturnType<typeof useChatRules>;
