// M3-T02.1: the three lists of Home that the server gives. They load side by side, and each one has its
// own failure, so one of them never hides the others (G-HOME-C10). Late work and My tasks need no
// request: they come from the tasks that are there already.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { AttentionView } from "../../../../shared/attention/types";
import { loadMeetingCalendar } from "../../../../shared/communication/meetings";
import { deviceTimeZone } from "../../../../shared/communication/scheduling";
import type { PlanningView } from "../../../../shared/planning/types";
import { client, NativeApiError } from "../../client";
import { companyDate, shiftDate } from "../../workDates";
import { savedData } from "../shell/savedData";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { homeParts, type HomeSource } from "./homeParts";
import {
  needsYou,
  savedMeetings,
  teamWeek,
  yourDay,
  type NeedsYou,
  type TeamMember,
  type YourDayList,
} from "./listRules";

export type HomeList<T> =
  | { state: "loading" }
  | { state: "failed"; retry: () => void }
  | { state: "offline" } // nothing saved on this phone
  | { state: "ready"; data: T };

type Answer<T> = { scope: string; run: number; data?: T };

type Question<T> = {
  /** Whose data it is: another scope never shows an old answer. null: this person has no such list. */
  scope: string | null;
  /** Home is on the screen. If not, nothing is asked and the list stays as it is. */
  visible: boolean;
  /** A new one reads again and keeps the list on the screen meanwhile; so does a failure after a success. */
  reason: string;
  load: () => Promise<T>;
  /** Keeps a copy for the time without internet. The store decides itself if it may. */
  save?: (data: T) => void;
};

function useAnswer<T>({ scope, visible, reason, load, save }: Question<T>): HomeList<T> & { again: () => void } {
  const [answer, setAnswer] = useState<Answer<T> | null>(null);
  const [tries, setTries] = useState(0);
  const runs = useRef(0);
  const read = useEffectEvent(load);
  const copy = useEffectEvent((data: T) => save?.(data));
  useEffect(() => {
    if (!scope || !visible) return;
    const run = ++runs.current;
    const generation = client.generation;
    // A slow answer is still good while no newer one is there. Dropping it at every new reason would
    // leave a weak network without any answer
    const keep = (next: (old: Answer<T> | null) => Answer<T>) => {
      if (generation === client.generation) setAnswer((old) => (old && old.run > run ? old : next(old)));
    };
    read().then(
      (data) => {
        keep(() => ({ scope, run, data }));
        if (generation === client.generation && run === runs.current) copy(data);
      },
      (error: unknown) => {
        const refused = error instanceof NativeApiError && [401, 403, 404].includes(error.status);
        keep((old) => ({ scope, run, data: !refused && old?.scope === scope ? old.data : undefined }));
      },
    );
  }, [scope, visible, reason, tries]);

  const again = () => setTries((n) => n + 1);
  const retry = () => {
    setAnswer(null);
    again();
  };
  if (!scope || answer?.scope !== scope) return { state: "loading", again };
  return answer.data === undefined ? { state: "failed", retry, again } : { state: "ready", data: answer.data, again };
}

const change = <T, R>(list: HomeList<T>, to: (data: T) => R): HomeList<R> =>
  list.state === "ready" ? { state: "ready", data: to(list.data) } : list;

/** Monday of the week of this day. */
const mondayOf = (date: string) => shiftDate(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));

/** The calendar shows meetings in the time of the phone, so Home does it too. */
function meetingZone(company: string): string {
  const phone = deviceTimeZone();
  return phone === "UTC" ? company : phone; // UTC also means that the phone cannot tell
}

const SLOT_MS = 5 * 60_000;

export type HomeLists = {
  needs: HomeList<NeedsYou>;
  day: HomeList<YourDayList>;
  team: HomeList<TeamMember[]>;
  /** Pull to refresh. What is on the screen stays until the new answer is here. */
  reload: () => void;
};

/**
 * @param visible Home is the open page. Coming back reads again: something was answered on another page.
 * @param offline The phone has no internet or no server. After a return to the app the saved copy shows also
 * with internet, until the access is checked: then a list without a copy is loading, not offline.
 */
export function useHomeLists(source: HomeSource | null, now: Date, visible: boolean, offline: boolean): HomeLists {
  const w = useWorkspace();
  const parts = homeParts(source?.me.role ?? "");
  const live = !!source?.live;
  const root = `/companies/${encodeURIComponent(w.company)}`;
  const who = JSON.stringify([client.endpoint, w.company, source?.me.id, w.policyEpoch]);
  const scope = (part: string, of = "") => JSON.stringify([who, part, of]);
  const wants = (part: (typeof parts)[number]) => live && parts.includes(part);

  const needs = useAnswer({
    scope: wants("needs") ? scope("needs") : null,
    visible,
    reason: String(w.attentionEpoch),
    load: () =>
      client.request<{ items?: AttentionView[] | null; hasMore?: boolean }>(
        `${root}/attention?state=open&decisionsOnly=true&limit=100`,
      ),
    save: ({ items, hasMore }) =>
      void savedData.save(
        "inbox",
        { rows: (items ?? []).map((item) => ({ ...item, link: item.link ?? "" })) },
        "",
        hasMore,
      ),
  });

  const zone = meetingZone(source?.zone ?? "UTC");
  const today = companyDate(now, zone);
  const day = useAnswer({
    scope: wants("day") ? scope("day", today + zone) : null,
    visible,
    reason: `${w.recordEpoch}:${Math.floor(now.getTime() / SLOT_MS)}`,
    load: () => loadMeetingCalendar(w.company, today, today, zone, (path) => client.request<unknown>(path)),
    save: ({ occurrences }) =>
      void savedData.save("calendar", { rows: occurrences, from: today, to: today, timeZone: zone }),
  });

  const monday = mondayOf(companyDate(now, source?.zone ?? "UTC"));
  const team = useAnswer({
    scope: wants("team") ? scope("team", monday) : null,
    visible,
    reason: String(w.recordEpoch),
    load: () =>
      client.request<PlanningView>(
        `${root}/planning/summary?from=${monday}&to=${shiftDate(monday, 6)}&ownerId=&departmentId=`,
      ),
  });

  const moment = { company: w.company, zone: source?.zone ?? "UTC", now, me: source?.me.id ?? "", people: source?.people ?? [] };
  const reload = () => {
    needs.again();
    day.again();
    team.again();
  };

  const tasks = source?.tasks ?? null;

  if (!live) {
    // The saved copy of the phone. The team is never saved
    const missing: HomeList<never> = { state: offline ? "offline" : "loading" };
    const inbox = w.saved?.inbox;
    const waiting = inbox && needsYou(inbox.data.rows, { tasks, cut: inbox.cut }, moment);
    const calendar = w.saved?.calendar?.data;
    return {
      // "Nothing waits for you." only when the copy has everything
      needs: waiting && (waiting.first || !inbox.cut) ? { state: "ready", data: waiting } : missing,
      day:
        calendar && covers(calendar, today)
          ? { state: "ready", data: yourDay(savedMeetings(calendar.rows), { zone, now }, { live: false }) }
          : missing,
      team: missing,
      reload,
    };
  }
  return {
    needs: change(needs, ({ items, hasMore }) => needsYou(items ?? [], { hasMore, tasks }, moment)),
    day: change(day, ({ occurrences }) => yourDay(occurrences, { zone, now })),
    team: change(team, teamWeek),
    reload,
  };
}

/** Without this day in the saved copy, "No meetings today." would be a guess. */
const covers = ({ from, to }: { from?: string; to?: string }, day: string) => !!from && !!to && from <= day && day <= to;
