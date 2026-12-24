// M9-T03.3: the form of a new meeting and the form that changes one. The text of a new meeting is kept when the
// form closes, and a second try of the same form has the same key, so the server never makes two meetings.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import {
  editRecurrencePreview,
  editScopeNote,
  emptyMeetingForm,
  forgetMeetingDraft,
  meetingDraftKey,
  meetingEditForm,
  meetingFormProblem,
  meetingPaths,
  meetingPersonLabels,
  meetingRequest,
  meetingRetryKey,
  meetingRoomLabels,
  meetingScheduleProblem,
  parseMeeting,
  recallMeetingDraft,
  type Meeting,
  type MeetingForm,
  type MeetingRoom,
} from "../../../../shared/communication/meetings";
import { client } from "../../client";
import { isRefused } from "../shell/accessRule";
import { useUnsavedForm } from "../shell/unsavedForm";
import { problemOf, readProblemOf, type MeetingProblem } from "./meetingProblem";
import { useMeetingActions } from "./useMeetingActions";
import { useRoomMembers, type MeetingPerson } from "./useRoomMembers";

const differs = (a: MeetingForm | null, b: MeetingForm | null) => JSON.stringify(a) !== JSON.stringify(b);

export interface MeetingFormOptions {
  company: string;
  userId: string;
  people?: readonly MeetingPerson[];
  zone: string;
  /** The first day of an empty form, YYYY-MM-DD. */
  date: string;
  /** What the page that opened the form knows already: the chat, or Now. A kept text takes only `kind` from it. */
  start?: Partial<MeetingForm>;
  /** The server confirmed the meeting. */
  onScheduled: (meeting: Meeting) => void;
}

/** A new meeting. */
export function useMeetingForm({ company, userId, people, zone, date, start, onScheduled }: MeetingFormOptions) {
  const draftKey = meetingDraftKey({ companyId: company, userId });
  const [form, setForm] = useState<MeetingForm>(() => {
    const kept = recallMeetingDraft(draftKey);
    return kept ? { ...kept, kind: start?.kind ?? kept.kind } : { ...emptyMeetingForm(zone, date), ...start };
  });
  const [restored, setRestored] = useState(() => !!recallMeetingDraft(draftKey));
  const [initial, setInitial] = useState(form);
  const changed = restored || differs(form, initial);
  const sent = useUnsavedForm(changed);
  // rooms null: the list could not be read
  const [answer, setAnswer] = useState<{ company: string; rooms: MeetingRoom[] | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pendingRoom, setPendingRoom] = useState("");
  const [refusal, setRefusal] = useState<MeetingProblem | null>(null);
  const setProblem = (text: string) => setRefusal(text ? { text, refresh: false } : null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const roster = useRoomMembers(company, form.conversationId, userId);
  useEffect(() => {
    let current = true;
    void client
      .request<{ conversations?: MeetingRoom[] }>(`/companies/${encodeURIComponent(company)}/conversations`)
      .then(({ conversations }) => {
        if (!Array.isArray(conversations)) throw new Error("Invalid conversation list.");
        const rooms = conversations.filter((r) => r && typeof r.id === "string" && r.id);
        if (current) setAnswer({ company, rooms });
      })
      .catch(() => {
        if (current) setAnswer({ company, rooms: null });
      });
    return () => {
      current = false;
    };
  }, [company, attempt]);
  const answered = answer?.company === company ? answer : null;
  const rooms = answered?.rooms ?? null;
  const labels = useMemo(() => meetingRoomLabels(rooms ?? [], people), [rooms, people]);

  const set = (patch: Partial<MeetingForm>) => setForm((f) => ({ ...f, ...patch }));
  function switchRoom(id: string) {
    setPendingRoom("");
    set({ conversationId: id, inviteeIds: [] });
  }
  const eligible = form.inviteeIds.filter((id) => roster.members.some((m) => m.userId === id));
  const unavailable = !roster.error && !roster.loading && eligible.length !== form.inviteeIds.length;
  const disabled =
    busy ||
    !!pendingRoom ||
    !labels.has(form.conversationId) ||
    roster.loading ||
    !!roster.error ||
    unavailable;

  /** @param room a chat that was just made for exactly these people: its list of members need not be read first */
  async function submit(room?: string) {
    if (sending.current || (room ? busy : disabled)) return;
    const asked = room ? { ...form, conversationId: room } : form;
    const issue = meetingScheduleProblem(asked);
    if (issue) {
      setProblem(issue);
      return;
    }
    sending.current = true;
    setBusy(true);
    setProblem("");
    try {
      const retryKey = meetingRetryKey(draftKey, asked, randomUUID);
      const meeting = parseMeeting(
        await client.request<unknown>(meetingPaths.create(company), "POST", { ...meetingRequest(asked), retryKey }),
      );
      if (!meeting) throw new Error("The meeting could not be confirmed. Retry; your request will be reused.");
      forgetMeetingDraft(draftKey);
      sent();
      onScheduled(meeting);
    } catch (e) {
      setRefusal(problemOf(e, "The meeting could not be scheduled. Retry; it will not be created twice."));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return {
    form,
    set,
    /** Something is written here and not sent. */
    changed,
    /** The form came back from an earlier time and was not sent. */
    restored,
    /** Throws the kept text away and starts with an empty form. */
    discard: () => {
      forgetMeetingDraft(draftKey);
      const fresh = { ...emptyMeetingForm(zone, date), ...start };
      setInitial(fresh);
      setForm(fresh);
      setRestored(false);
      setPendingRoom("");
      setProblem("");
    },
    /** Call it before the form closes without sending. */
    keep: () => {
      if (changed) meetingRetryKey(draftKey, form, randomUUID);
    },
    /** null while the chats are on their way, or when that failed. */
    rooms,
    roomError: !!answered && !answered.rooms,
    retryRooms: () => {
      setAnswer(null);
      setAttempt((n) => n + 1);
    },
    /** The names of the chats. Equal names are told apart. */
    labels,
    /** Chooses the chat. With chosen people it asks first, because they are cleared. */
    chooseRoom: (id: string) => {
      if (form.conversationId === id) return;
      if (form.inviteeIds.length) setPendingRoom(id);
      else switchRoom(id);
    },
    /** The chat that waits for a yes, or "". */
    pendingRoom,
    confirmRoom: () => switchRoom(pendingRoom),
    keepRoom: () => setPendingRoom(""),
    roster,
    /** Somebody who was chosen left the chat. */
    unavailable,
    dropUnavailable: () => set({ inviteeIds: eligible }),
    disabled,
    busy,
    problem: refusal?.text ?? "",
    /** The same with the code of the server, for problemWords. A new object for every failed try. */
    refusal,
    submit,
  };
}

export interface EditMeetingOptions {
  company: string;
  meetingId: string;
  people?: readonly MeetingPerson[];
  now?: () => number;
  /** The change or the new organizer was saved. */
  onSaved: () => void;
}

/** Changes a meeting. A running series changes from its next date on. */
export function useEditMeeting({
  company,
  meetingId,
  people,
  now = () => Date.now(),
  onSaved,
}: EditMeetingOptions) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [initial, setInitial] = useState<MeetingForm | null>(null);
  const [form, setForm] = useState<MeetingForm | null>(null);
  const [transferTo, setTransferTo] = useState("");
  const { busy, problem, setProblem, save, giveTo } = useMeetingActions({ company });
  const roster = useRoomMembers(company, meeting?.conversationId ?? "", meeting?.organizerId ?? "");
  const changed = !!form && differs(form, initial);
  const sent = useUnsavedForm(changed);
  const clock = useRef(now);
  useEffect(() => {
    clock.current = now;
  }, [now]);

  const load = useCallback(async () => {
    setProblem(null);
    try {
      const m = parseMeeting(await client.request<unknown>(meetingPaths.one(company, meetingId)));
      if (!m) throw new Error("This meeting is no longer available.");
      const f = meetingEditForm(m, clock.current());
      setMeeting(m);
      setInitial(f);
      setForm(f);
    } catch (e) {
      setProblem(readProblemOf(e, "The meeting could not be loaded. Retry."));
      if (!isRefused(e)) return;
      setMeeting(null);
      setInitial(null);
      setForm(null);
      setTransferTo("");
    }
  }, [company, meetingId, setProblem]);
  useEffect(() => {
    let open = true;
    void Promise.resolve().then(() => {
      if (open) void load();
    });
    return () => {
      open = false;
    };
  }, [load]);

  const set = (patch: Partial<MeetingForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const former =
    meeting && !roster.loading && !roster.error
      ? meeting.invitees.filter(
          (i) => i.role === "attendee" && !roster.members.some((member) => member.userId === i.userId),
        )
      : [];
  const person = (id: string) => people?.find((p) => p.id === id);
  const labels = meetingPersonLabels([
    ...roster.members.map(({ userId, displayName }) => ({
      id: userId,
      name: displayName || person(userId)?.name || "Member",
      employeeId: person(userId)?.employeeId,
    })),
    ...former.map(({ userId }) => ({
      id: userId,
      name: person(userId)?.name ?? "Former room member",
      employeeId: person(userId)?.employeeId,
    })),
  ]);
  const done = () => {
    sent();
    onSaved();
  };

  return {
    meeting,
    /** null until the meeting is here, and after the server refused it. */
    form,
    set,
    /** Something is written here and not saved. */
    changed,
    /** The form as the server knows it. */
    initial,
    load,
    /** Says from which date a change of a running series counts, or "". */
    scope: meeting ? editScopeNote(meeting, now()) : "",
    repeatPreview: meeting && initial && form ? editRecurrencePreview(meeting, initial, form, now()) : undefined,
    roster,
    /** Invited people who left the chat. They can only be taken off. */
    former,
    /** The names of members and former members. Equal names are told apart. */
    labels,
    /** The people who can become the organizer: invited, and still in the chat. */
    successors: roster.members.filter((member) =>
      meeting?.invitees.some((i) => i.role === "attendee" && i.userId === member.userId),
    ),
    removeInvitee: (id: string) => setForm((f) => f && { ...f, inviteeIds: f.inviteeIds.filter((x) => x !== id) }),
    toggleInvitee: (id: string) =>
      setForm(
        (f) =>
          f && {
            ...f,
            inviteeIds: f.inviteeIds.includes(id) ? f.inviteeIds.filter((x) => x !== id) : [...f.inviteeIds, id],
          },
      ),
    /** The person who was chosen as the next organizer and waits for a yes, or "". */
    transferTo,
    setTransferTo,
    transfer: async () => {
      if (meeting && transferTo && (await giveTo(meeting, transferTo))) done();
    },
    busy: !!busy,
    problem,
    submit: async () => {
      if (!meeting || !initial || !form) return;
      const issue = meetingFormProblem(form);
      if (issue) {
        setProblem({ text: issue, refresh: false });
        return;
      }
      if (await save(meeting, initial, form)) done();
    },
  };
}
