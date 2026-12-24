// M10-T05.1: quiet hours, working time and "tell someone else". The quiet time is one choice for the person, but the
// server keeps it in two places: for work alerts in the account, and for messages and calls at this phone.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AttentionPreference } from "../../../../../shared/attention/types";
import { client } from "../../../client";
import { useMessage } from "../../../ui/Message";
import { HOME_ZONE } from "../../home/homeParts";
import { notSentMessage } from "../../shell/keepForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { loadPhoneSettings, savePhoneSettings } from "./notifySettingsApi";

export const LONGEST_HOURS = 90 * 24;

export type QuietDraft = {
  quiet: boolean;
  quietStart: string;
  quietEnd: string;
  working: boolean;
  days: number[]; // 1 is Monday
  workingStart: string;
  workingEnd: string;
  escalate: boolean;
  after: number; // minutes. 0: nothing is chosen
  hours: string | null; // typed by the person, instead of `after`
  who: string;
};

export function quietDraft(saved: AttentionPreference): QuietDraft {
  return {
    quiet: !!(saved.quietStart && saved.quietEnd),
    quietStart: saved.quietStart || "22:00",
    quietEnd: saved.quietEnd || "07:00",
    working: saved.workingHoursEnabled,
    days: [...(saved.workingDays ?? [])].sort((a, b) => a - b),
    workingStart: saved.workingStart || "09:00",
    workingEnd: saved.workingEnd || "18:00",
    escalate: saved.escalationEnabled,
    after: saved.escalationAfterMinutes,
    hours: null,
    who: saved.escalationUserId ?? "",
  };
}

/** The whole object, as the server wants it. A part that is off keeps what was saved in it. */
export function quietBody(draft: QuietDraft, saved: AttentionPreference): AttentionPreference {
  const { working, escalate, quiet } = draft;
  return {
    version: saved.version,
    workingHoursEnabled: working,
    workingDays: working ? draft.days : (saved.workingDays ?? []),
    workingStart: working ? draft.workingStart : saved.workingStart,
    workingEnd: working ? draft.workingEnd : saved.workingEnd,
    quietStart: quiet ? draft.quietStart : "",
    quietEnd: quiet ? draft.quietEnd : "",
    escalationEnabled: escalate,
    escalationAfterMinutes: escalate ? minutesOf(draft) : saved.escalationAfterMinutes,
    escalationUserId: escalate ? draft.who : (saved.escalationUserId ?? ""),
  };
}
const minutesOf = ({ after, hours }: QuietDraft) => (hours === null ? after : Number(hours) * 60);

export type QuietProblem = { place: "quiet" | "days" | "working" | "after" | "who"; note: string; detail: string };

/** @param people the ids that can be told: active, and not the person */
export function quietProblem(draft: QuietDraft, people: readonly string[]): QuietProblem | null {
  if (draft.quiet && draft.quietStart === draft.quietEnd)
    return { place: "quiet", note: "The two quiet times are the same", detail: "Choose another time in To." };
  if (draft.working && !draft.days.length)
    return { place: "days", note: "One day is missing", detail: "Choose at least one working day." };
  if (draft.working && draft.workingStart === draft.workingEnd)
    return { place: "working", note: "The two working times are the same", detail: "Choose another time in To." };
  if (draft.escalate) {
    if (draft.hours !== null) {
      const hours = Number(draft.hours);
      if (!/^\d+$/.test(draft.hours) || hours < 1 || hours > LONGEST_HOURS)
        return {
          place: "after",
          note: "The number of hours is missing",
          detail: `Write a whole number from 1 to ${LONGEST_HOURS}.`,
        };
    } else if (draft.after < 1)
      return { place: "after", note: "The waiting time is missing", detail: "Choose how long we wait for you." };
    if (!draft.who) return { place: "who", note: "The person is missing", detail: "Choose who we tell." };
    if (!people.includes(draft.who))
      return { place: "who", note: "Choose another person", detail: "This person is not active here any more." };
  }
  return null;
}

const same = (a: AttentionPreference, b: AttentionPreference) => JSON.stringify(a) === JSON.stringify(b);

type Loaded = {
  saved: AttentionPreference;
  /** What the page opened with. It can hold the time of the phone, when only the phone had one. */
  opened: QuietDraft;
  behind: boolean; // the phone has another quiet time than the account
};

/** Give the page a key with company, person and access. */
export function useQuietHours(connected: () => boolean) {
  const { company, device, foreground, work } = useWorkspace();
  const say = useMessage();
  const [data, setData] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<QuietDraft | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const alive = useRef(true);
  // Try again stands in a card that stays, and the times can change under it
  const latest = useRef<() => Promise<boolean>>(undefined);
  const path = `/companies/${encodeURIComponent(company)}/attention/preferences`;
  const zone = work?.company.timezone || HOME_ZONE;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const loaded = !!data;
  useEffect(() => {
    if (!foreground || loaded) return;
    let current = true;
    Promise.all([
      client.request<{ preferences: AttentionPreference }>(path),
      device ? loadPhoneSettings(company, device) : null,
    ]).then(
      ([{ preferences: saved }, phone]) => {
        if (!current) return;
        const opened = quietDraft(saved);
        const behind = !!phone && (phone.quietStart !== saved.quietStart || phone.quietEnd !== saved.quietEnd);
        if (behind && phone && !opened.quiet && phone.quietStart && phone.quietEnd)
          Object.assign(opened, { quiet: true, quietStart: phone.quietStart, quietEnd: phone.quietEnd });
        setData({ saved, opened, behind });
        setDraft(opened);
        setFailed(false);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [company, device, foreground, loaded, path, attempt]);

  const dirty = !!data && !!draft && !same(quietBody(draft, data.saved), quietBody(data.opened, data.saved));
  const behind = !!data?.behind;

  /** True when both places have it. */
  async function save(): Promise<boolean> {
    if (!data || !draft || sending.current) return false;
    sending.current = true;
    setBusy(true);
    const { generation } = client;
    const gone = () => !alive.current || generation !== client.generation;
    const body = quietBody(draft, data.saved);
    let { saved } = data;
    try {
      if (!same(body, quietBody(quietDraft(saved), saved))) {
        ({ preferences: saved } = await client.request<{ preferences: AttentionPreference }>(path, "PATCH", body));
        if (gone()) return false;
        const opened = quietDraft(saved);
        setData({ saved, opened, behind: !!device });
        setDraft(opened);
      }
    } catch (error) {
      if (gone()) return false;
      const { status, code } = error as { status?: number; code?: string };
      if (status === 409 && code === "version_conflict") {
        setData(null);
        setDraft(null);
        say({
          kind: "info",
          title: "Changed on another device",
          detail: "The page shows the new values now. Make your change again.",
        });
      } else
        say(
          notSentMessage(error, {
            title: "Your times were not saved",
            connected: connected(),
            tryAgain: () => void latest.current?.(),
          }),
        );
      return false;
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
    return savePhone(saved);
  }

  async function savePhone(saved: AttentionPreference): Promise<boolean> {
    if (device) {
      if (sending.current) return false;
      sending.current = true;
      setBusy(true);
      const { generation } = client;
      const { quietStart, quietEnd } = saved;
      try {
        await savePhoneSettings(company, device, { timezone: zone, quietStart, quietEnd });
      } catch (error) {
        if (!alive.current || generation !== client.generation) return false;
        const title = "This phone has the old quiet time";
        const message = notSentMessage(error, {
          title,
          connected: connected(),
          tryAgain: () => void savePhone(saved),
        });
        say({
          ...message,
          title,
          detail: [
            "Your work alerts have the new time. Messages and calls on this phone do not.",
            message.title === title ? "" : `${message.title}.`,
          ].filter(Boolean).join(" "),
        });
        return false;
      } finally {
        sending.current = false;
        if (alive.current) setBusy(false);
      }
      if (!alive.current || generation !== client.generation) return false;
    }
    setData((old) => old && { ...old, behind: false });
    say({ kind: "done", title: "Quiet hours saved" });
    return true;
  }
  useLayoutEffect(() => {
    latest.current = save;
  });

  return {
    status: data ? ("ready" as const) : failed ? ("failed" as const) : ("loading" as const),
    readAgain: () => {
      setFailed(false);
      setAttempt((old) => old + 1);
    },
    zone,
    draft,
    set: (patch: Partial<QuietDraft>) => {
      if (!sending.current) setDraft((old) => old && { ...old, ...patch });
    },
    discard: () => setDraft(data?.opened ?? null),
    dirty,
    behind,
    noPhone: !device,
    busy,
    save,
  };
}
