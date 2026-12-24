// M9-T03.1: the meetings of a range of days, in the time zone of the phone. The month grid and the list use
// the same read, also when it is incomplete or old.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  loadMeetingCalendar,
  nextMeetingBoundary,
  occurrenceDays,
  type MeetingCalendar,
  type MeetingOccurrence,
} from "../../../../shared/communication/meetings";
import { client, NativeApiError } from "../../client";
import { isRefused, notAvailableText } from "../shell/accessRule";
import { problemOf } from "./meetingProblem";

/** Answers given on another device appear within a minute. */
const REFRESH_MS = 60_000;
const LONGEST_TIMER_MS = 2_147_483_647;

/** The device's own IANA zone (an attendee abroad sees their local times). */
export function deviceTimeZone(fallback: string) {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || fallback;
  } catch {
    return fallback;
  }
}

export interface MeetingCalendarOptions {
  company: string;
  /** First and last day, YYYY-MM-DD. */
  from: string;
  to: string;
  fallbackZone: string;
  now?: () => number;
}

export function useMeetingCalendar({ company, from, to, fallbackZone, now = Date.now }: MeetingCalendarOptions) {
  const zone = deviceTimeZone(fallbackZone);
  const range = JSON.stringify([company, from, to, zone]);
  const [shownRange, setShownRange] = useState(range);
  const [calendar, setCalendar] = useState<MeetingCalendar | null>(null);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState(false);
  const [loading, setLoading] = useState(true);
  if (shownRange !== range) {
    setShownRange(range);
    setCalendar(null);
    setError("");
    setRefused(false);
    setLoading(true);
  }
  const pending = useRef<Promise<MeetingCalendar> | null>(null);
  const rangeBlocked = useRef(false);
  // The parts of a failed read that did arrive. Only retry() uses them.
  const arrived = useRef(new Map<string, unknown>());

  const read = useCallback(
    async (how: "new" | "background" | "missing") => {
      if (!company) return;
      if (how !== "background") setLoading(true);
      if (how !== "missing") arrived.current = new Map();
      const parts = arrived.current;
      rangeBlocked.current = false;
      const request = loadMeetingCalendar(company, from, to, zone, async (path) => {
        if (parts.has(path)) return parts.get(path);
        const part = await client.request<unknown>(path);
        parts.set(path, part);
        return part;
      });
      pending.current = request;
      try {
        const next = await request;
        if (pending.current === request) {
          arrived.current = new Map();
          setCalendar(next);
          setError("");
          setRefused(false);
        }
      } catch (e) {
        if (pending.current === request) {
          rangeBlocked.current = e instanceof NativeApiError && e.code === "range_too_large";
          setRefused(isRefused(e));
          if (isRefused(e) || (e instanceof NativeApiError && e.status === 401)) {
            arrived.current = new Map();
            setCalendar(null);
            setError(isRefused(e) ? notAvailableText : "Meeting access could not be verified.");
          } else {
            setError(
              problemOf(e, "Meetings could not be loaded. Retry.").text +
                " Previously loaded meetings may be out of date.",
            );
          }
        }
      } finally {
        if (pending.current === request) setLoading(false);
      }
    },
    [company, from, to, zone],
  );
  const load = useCallback((background = false) => read(background ? "background" : "new"), [read]);
  const retry = useCallback(() => read("missing"), [read]);

  useEffect(() => {
    let open = true;
    void Promise.resolve().then(() => {
      if (open) void load();
    });
    const timer = setInterval(() => {
      if (!rangeBlocked.current) void load(true);
    }, REFRESH_MS);
    return () => {
      open = false;
      pending.current = null;
      clearInterval(timer);
    };
  }, [load]);

  // Read again at the moment when a meeting can be joined, or ends.
  useEffect(() => {
    const current = now();
    const boundaries = (calendar?.occurrences ?? [])
      .map((o) => nextMeetingBoundary(o, current))
      .filter((n): n is number => n !== null);
    if (!boundaries.length) return;
    const next = boundaries.reduce((earliest, boundary) => Math.min(earliest, boundary), Infinity);
    const timer = setTimeout(
      () => {
        if (!rangeBlocked.current) void load(true);
      },
      Math.max(1, Math.min(LONGEST_TIMER_MS, next - current + 1)),
    );
    return () => clearTimeout(timer);
  }, [calendar, load, now]);

  const days = useMemo(() => {
    const out = new Map<string, MeetingOccurrence[]>();
    for (const o of calendar?.occurrences ?? []) {
      // A meeting over midnight is listed on every day it spans.
      for (const day of occurrenceDays(o, zone)) {
        if (day < from || day > to) continue;
        const rows = out.get(day);
        if (rows) rows.push(o);
        else out.set(day, [o]);
      }
    }
    return out;
  }, [calendar, zone, from, to]);

  return {
    from,
    zone,
    /** The meetings of each day, in the order of the server. */
    days,
    calendar,
    error,
    /** The calendar is gone for this person: every open sheet about one of its meetings must close. */
    refused,
    loading,
    /** Reads everything again. In the background it shows no loading state. */
    load,
    /** After a failure: asks only for the parts that did not arrive. */
    retry,
    now,
  };
}
