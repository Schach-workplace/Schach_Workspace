// M9-T03.2: what a person can do with a planned meeting. Every change carries the version that the person saw,
// so an older page never overwrites a newer meeting. Nothing is sent again by itself.
import { useEffect, useRef, useState } from "react";
import {
  meetingDurationProblem,
  meetingEditRequest,
  meetingPaths,
  occurrenceMoveRequest,
  parseMeeting,
  resolveWallTime,
  type Meeting,
  type MeetingForm,
  type MeetingOccurrence,
  type MeetingResponse,
} from "../../../../shared/communication/meetings";
import { moderationPaths } from "../../../../shared/communication/meetingModeration";
import { client, NativeApiError } from "../../client";
import { shareDocument } from "../../shareDocument";
import { isRefused } from "../shell/accessRule";
import { useUnsavedForm } from "../shell/unsavedForm";
import { problemOf, readProblemOf, type MeetingProblem } from "./meetingProblem";
import { MEETING_INVITE_LIMIT, useRoomMembers } from "./useRoomMembers";

export interface MeetingActionsOptions {
  company: string;
  /** The signed-in person, for taking over a meeting. */
  userId?: string;
  /** After every answer, also a refusal: the page reads the meetings again. */
  onSettled?: () => void;
}

/** Every action answers true when the server saved it. */
export function useMeetingActions({ company, userId = "", onSettled }: MeetingActionsOptions) {
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState<MeetingProblem | null>(null);
  const running = useRef(false);

  async function run(
    key: string,
    send: () => Promise<unknown>,
    failed = "The meeting could not be updated. Retry.",
    refreshWhenForbidden = false,
  ): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(key);
    setProblem(null);
    let saved = false;
    try {
      await send();
      saved = true;
    } catch (e) {
      const next = problemOf(e, failed);
      if (refreshWhenForbidden && e instanceof NativeApiError && e.status === 403) next.refresh = true;
      setProblem(next);
    } finally {
      running.current = false;
      setBusy("");
      onSettled?.();
    }
    return saved;
  }
  const giveOrganizer = (meetingId: string, expectedVersion: number, to: string) =>
    client.request(moderationPaths.organizer(company, meetingId), "POST", { expectedVersion, userId: to });

  return {
    /** The key of the running action, "" when nothing runs. */
    busy,
    problem,
    setProblem,
    /** Answers one date, or every date of the series. */
    answer: (o: MeetingOccurrence, response: MeetingResponse, wholeSeries: boolean) =>
      run(o.id + response, () =>
        client.request(meetingPaths.rsvp(company, o.meetingId), "POST", {
          response,
          ...(wholeSeries
            ? { expectedVersion: o.meetingVersion ?? 0 }
            : { occurrenceId: o.id, expectedVersion: o.version }),
        }),
      ),
    /** Cancels one date, or the whole meeting. Dates that are over stay. */
    cancel: (o: MeetingOccurrence, wholeMeeting: boolean) =>
      run(o.id + "cancel", () =>
        client.request(
          meetingPaths.cancel(company, o.meetingId),
          "POST",
          wholeMeeting
            ? { expectedVersion: o.meetingVersion ?? 0 }
            : { occurrenceId: o.id, expectedVersion: o.version },
        ),
      ),
    /** The signed-in person becomes the organizer. Only when the server says canTakeOver. */
    takeOver: (o: MeetingOccurrence) =>
      run(o.id + "takeover", () => giveOrganizer(o.meetingId, o.meetingVersion ?? 0, userId)),
    /** Another person becomes the organizer. */
    giveTo: (meeting: Pick<Meeting, "id" | "version">, to: string) =>
      run(
        "organizer",
        () => giveOrganizer(meeting.id, meeting.version, to),
        "The organizer could not be transferred. Retry.",
      ),
    move: (o: MeetingOccurrence, date: string, time: string, minutes: number) =>
      run(
        "move",
        () =>
          client.request(
            meetingPaths.occurrence(company, o.meetingId, o.id),
            "PATCH",
            occurrenceMoveRequest(o, date, time, minutes),
          ),
        "The meeting could not be moved. Retry.",
      ),
    /** Sends only what changed since the form was opened. */
    save: (meeting: Pick<Meeting, "id" | "version">, initial: MeetingForm, form: MeetingForm) =>
      run(
        "save",
        () => client.request(meetingPaths.one(company, meeting.id), "PATCH", meetingEditRequest(meeting, initial, form)),
        "The meeting could not be saved. Retry.",
      ),
    /** A 403 here often means that another person is the organizer now, so loading again helps. */
    invite: (meeting: Pick<Meeting, "id" | "version">, inviteeIds: string[]) =>
      run(
        "invite",
        () =>
          client.request(meetingPaths.invite(company, meeting.id), "POST", {
            expectedVersion: meeting.version,
            inviteeIds,
          }),
        "People could not be invited. Retry.",
        true,
      ),
    /** The phone opens the calendar file of the server. */
    shareFile: (o: MeetingOccurrence) =>
      run(o.id + "ics", async () => {
        const generation = client.generation;
        const text = await client.requestMeetingIcs(company, o.meetingId);
        await shareDocument("meeting.ics", text, () => client.generation === generation, {
          mimeType: "text/calendar",
          UTI: "com.apple.ical.ics",
          dialogTitle: "Share meeting",
        });
      }),
  };
}

/** The form that moves one date. Its times are in the time zone of the meeting. */
export function useMoveMeeting({
  company,
  occurrence,
  onSaved,
}: {
  company: string;
  occurrence: MeetingOccurrence;
  onSaved: () => void;
}) {
  const [opened] = useState(() => ({
    date: occurrence.localStart.slice(0, 10),
    time: occurrence.localStart.slice(11, 16),
    duration: String(Math.round((Date.parse(occurrence.endAt) - Date.parse(occurrence.startAt)) / 60000)),
  }));
  const [form, setForm] = useState(opened);
  const { date, time, duration } = form;
  const sent = useUnsavedForm(date !== opened.date || time !== opened.time || duration !== opened.duration);
  const { busy, problem, setProblem, move } = useMeetingActions({ company });
  async function submit() {
    const issue = !resolveWallTime(`${date}T${time}`, occurrence.timeZone)
      ? "Choose a valid date and time."
      : meetingDurationProblem(duration);
    if (issue) {
      setProblem({ text: issue, refresh: false });
      return;
    }
    if (!(await move(occurrence, date, time, Number(duration)))) return;
    sent();
    onSaved();
  }
  return {
    ...form,
    set: (patch: Partial<typeof opened>) => setForm((now) => ({ ...now, ...patch })),
    busy: !!busy,
    problem,
    submit,
  };
}

/**
 * Inviting more people of the chat. The caller gives it a key of company, person, meeting and chat, so that a
 * choice is never carried to another one.
 */
export function useInvitePeople({
  company,
  meetingId,
  conversationId,
  onSaved,
}: {
  company: string;
  meetingId: string;
  conversationId: string;
  onSaved: () => void;
}) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<string[]>([]);
  const [refused, setRefused] = useState(false);
  const sent = useUnsavedForm(chosen.length > 0);
  const { busy, problem, setProblem, invite } = useMeetingActions({ company });
  const roster = useRoomMembers(company, conversationId, "");
  useEffect(() => {
    let current = true;
    void client
      .request<unknown>(meetingPaths.one(company, meetingId))
      .then((raw) => {
        const next = parseMeeting(raw);
        if (!next || next.id !== meetingId || next.conversationId !== conversationId)
          throw new Error("This meeting is no longer available.");
        if (current) setMeeting(next);
      })
      .catch((e) => {
        if (!current) return;
        setProblem(readProblemOf(e, "The meeting could not be loaded."));
        if (!isRefused(e)) return;
        setRefused(true);
        setMeeting(null);
        setChosen([]);
      });
    return () => {
      current = false;
    };
  }, [company, meetingId, conversationId, attempt, setProblem]);

  const invited = new Set(meeting?.invitees.map((i) => i.userId));
  if (meeting?.organizerId) invited.add(meeting.organizerId);
  const existing = meeting?.invitees.filter((i) => i.role === "attendee").length ?? 0;
  const candidates = roster.members.filter((m) => !invited.has(m.userId));
  const ready = !!meeting && !roster.loading && !roster.error;
  const allowed = !!meeting?.canManage && meeting.state === "scheduled";
  const eligible = chosen.filter((id) => candidates.some((member) => member.userId === id));
  const outdated = ready && eligible.length !== chosen.length;
  const tooMany = existing + chosen.length > MEETING_INVITE_LIMIT;
  const disabled = !!busy || !ready || !allowed || !!problem?.refresh;
  const canSend = !disabled && !outdated && chosen.length > 0 && !tooMany;

  return {
    meeting,
    roster,
    /** Everyone who is invited already, the organizer too. */
    invited,
    /** How many people are invited already, without the organizer. */
    existing,
    candidates,
    ready,
    /** Only the organizer, and only while the meeting is planned. */
    allowed,
    refused,
    chosen,
    setChosen,
    /** Somebody who was chosen is invited by now, or left the chat. */
    outdated,
    dropOutdated: () => setChosen(eligible),
    tooMany,
    disabled,
    canSend,
    busy: !!busy,
    problem,
    refresh: () => {
      if (meeting) roster.retry();
      setMeeting(null);
      setProblem(null);
      setRefused(false);
      setAttempt((n) => n + 1);
    },
    submit: async () => {
      if (!meeting || !canSend || !(await invite(meeting, chosen))) return;
      sent();
      onSaved();
    },
  };
}
