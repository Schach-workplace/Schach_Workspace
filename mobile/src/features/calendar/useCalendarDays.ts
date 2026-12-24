// M9-T08.1: the meetings and the task deadlines of some days. The two come from different places: when one of them
// fails, the other one stays, and `missing` says what the page does not show.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { shiftDate } from "../../workDates";
import type { ListMeeting } from "../meetings/list/groupMeetings";
import { useMeetingCalendar } from "../meetings/useMeetingCalendar";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { useTaskDeadlines, type Deadline, type DeadlineFilters } from "../tasks/useTaskDeadlines";

export interface CalendarDay {
  date: string;
  /** In the time of the phone. */
  meetings: readonly ListMeeting[];
  /** In the time of the company. */
  deadlines: readonly Deadline[];
}
export interface MissingPart {
  part: "meetings" | "deadlines";
  text: string;
  /** Not there when the person may not see this part. */
  retry?: () => void;
}
export interface CalendarDaysOptions {
  from: string;
  to: string;
  filters: DeadlineFilters;
  /** A higher number reads everything again. */
  again?: number;
}

const none: readonly never[] = [];

export function useCalendarDays({ from, to, filters, again = 0 }: CalendarDaysOptions) {
  const { company, work } = useWorkspace();
  const fallbackZone = work?.company.timezone || "Asia/Kolkata";
  const meetings = useMeetingCalendar({ company, from, to, fallbackZone });
  const deadlines = useTaskDeadlines({ from, to, filters });

  const { days: meetingsOn } = meetings;
  const { byDay: deadlinesOn } = deadlines;
  /** Every day from the first to the last one, also the empty ones. */
  const days = useMemo(() => {
    const all: CalendarDay[] = [];
    for (let date = from; date <= to; date = shiftDate(date, 1))
      all.push({ date, meetings: meetingsOn.get(date) ?? none, deadlines: deadlinesOn.get(date) ?? none });
    return all;
  }, [from, to, meetingsOn, deadlinesOn]);

  const reload = () => {
    void meetings.load(true);
    deadlines.retry();
  };
  const latest = useRef(reload);
  useLayoutEffect(() => {
    latest.current = reload;
  });
  const done = useRef(again);
  useEffect(() => {
    if (done.current === again) return;
    done.current = again;
    latest.current();
  }, [again]);

  const missing: MissingPart[] = [];
  const known = meetings.calendar;
  if (meetings.refused) missing.push({ part: "meetings", text: "You cannot see the meetings any more." });
  else if (meetings.error || (known && !known.complete))
    missing.push({
      part: "meetings",
      text: !known
        ? "Meetings could not be loaded. They are missing here."
        : meetings.error
          ? "The meetings could not be updated. You see the ones that were loaded before."
          : "Some meetings could not be loaded.",
      retry: () => void (meetings.error ? meetings.retry() : meetings.load()),
    });
  if (deadlines.denied) missing.push({ part: "deadlines", text: "You cannot see the deadlines any more." });
  else if (deadlines.error || deadlines.incomplete)
    missing.push({
      part: "deadlines",
      text: deadlines.error
        ? "Deadlines could not be loaded. They are missing here."
        : "There are too many deadlines to show. Use a filter to see them.",
      retry: deadlines.retry,
    });

  return {
    days,
    missing,
    loading: (meetings.loading && !known) || deadlines.loading,
    phoneZone: meetings.zone,
    companyZone: deadlines.zone,
    reloadMeetings: () => void meetings.load(true),
  };
}
