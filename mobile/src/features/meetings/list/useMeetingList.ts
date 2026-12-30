// M9-T07.4: the meetings of one side of the list. The days beside today are always fresh (useMeetingCalendar).
// Steps of 62 more days are read when the person asks for them.
import { useEffect, useRef, useState } from "react";
import { loadMeetingCalendar, type MeetingCalendar } from "../../../../../shared/communication/meetings";
import { client } from "../../../client";
import { companyDate } from "../../../workDates";
import { isRefused } from "../../shell/accessRule";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { deviceTimeZone, useMeetingCalendar } from "../useMeetingCalendar";
import { windowOf, type ListMeeting, type MeetingSide } from "./groupMeetings";

const none: ListMeeting[] = [];

/** The caller gives it a key of company, person and side: rows are never carried to another one. */
export function useMeetingList(side: MeetingSide, now: Date) {
  const { company, work } = useWorkspace();
  const fallbackZone = work?.company.timezone || "Asia/Kolkata";
  const zone = deviceTimeZone(fallbackZone);
  const today = companyDate(now, zone);
  // The days that were read stay the same over midnight, until the next reload
  const [anchor, setAnchor] = useState(today);
  const beside = windowOf(side, anchor);
  const calendar = useMeetingCalendar({ company, ...beside, fallbackZone });
  const [more, setMore] = useState<MeetingCalendar[]>([]);
  const [moreState, setMoreState] = useState<"" | "loading" | "failed">("");
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current += 1;
    },
    [],
  );

  const readStep = (step: number) => {
    const { from, to } = windowOf(side, anchor, step);
    return loadMeetingCalendar(company, from, to, zone, (path) => client.request<unknown>(path));
  };
  /** A late answer of an older reading or of another session does not count. */
  const begin = () => {
    run.current += 1;
    const mine = run.current;
    const generation = client.generation;
    return () => mine === run.current && generation === client.generation;
  };

  async function loadMore() {
    if (moreState === "loading") return;
    const current = begin();
    setMoreState("loading");
    try {
      const next = await readStep(more.length + 1);
      if (!current()) return;
      setMore((known) => [...known, next]);
      setMoreState("");
    } catch (error) {
      if (!current()) return;
      if (isRefused(error)) setMore([]);
      setMoreState("failed");
    }
  }

  async function reload() {
    const current = begin();
    setMoreState("");
    if (today !== anchor) {
      setMore([]);
      setAnchor(today);
      return;
    }
    const again = more.length
      ? Promise.all(more.map((_, i) => readStep(i + 1))).then(
          (next) => {
            if (current()) setMore(next);
          },
          (error) => {
            // The loaded rows stay, but not after a refusal
            if (current()) {
              if (isRefused(error)) setMore([]);
              else setMoreState("failed");
            }
          },
        )
      : undefined;
    await Promise.all([calendar.load(true), again]);
  }

  const last = windowOf(side, anchor, more.length);
  const loaded = !!calendar.calendar;
  return {
    zone,
    /** Something can be shown, also when a newer reading failed. */
    loaded,
    rows: loaded ? [...calendar.calendar!.occurrences, ...more.flatMap((one) => one.occurrences)] : none,
    /** The days that were read. */
    from: side === "next" ? beside.from : last.from,
    to: side === "next" ? last.to : beside.to,
    loading: calendar.loading,
    error: calendar.error,
    refused: calendar.refused,
    incomplete: loaded && !(calendar.calendar!.complete && more.every((one) => one.complete)),
    /** After a failure: asks only for what did not arrive. */
    retry: calendar.retry,
    reload,
    moreState,
    loadMore,
  };
}
