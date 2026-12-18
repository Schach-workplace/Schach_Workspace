// T036 on mobile: meetings in the existing calendar screen. The server
// expands every series and resolves every occurrence to UTC; this section
// shows them in the device's own zone (a meeting over midnight on every day
// it spans), answers for the signed-in person only, joins through the T038
// prejoin and lobby (MeetingPrejoinSheet) and POST /meetings/{id}/start (the
// server's T028 seam) and then opens the meeting's conversation, and shares
// the server's .ics file. Organizers edit a series (a running series changes
// for this and following meetings), move or cancel one occurrence and invite
// room members through /invite; a refusal because the meeting changed
// meanwhile offers Refresh.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import { useWorkspace } from "./Workspace";
import { client, NativeApiError } from "./client";
import { shareDocument } from "./shareDocument";
import MeetingGuestsSheet from "./MeetingGuestsSheet";
import MeetingLiveSheet from "./MeetingLiveSheet";
import MeetingLobbySheet from "./MeetingLobbySheet";
import MeetingPrejoinSheet from "./MeetingPrejoinSheet";
import type { PrejoinDevices } from "../../shared/communication/meetingLobby";
import MeetingModerationSheet from "./MeetingModerationSheet";
import { copy as copyStyle } from "./copy";
import {
  MEETING_REMINDER_CHOICES,
  MEETING_WEEKDAYS,
  canJoinNow,
  editScopeNote,
  emptyMeetingForm,
  forgetMeetingDraft,
  meetingDraftKey,
  meetingEditForm,
  meetingEditRequest,
  meetingErrorText,
  meetingFormProblem,
  meetingNeedsRefresh,
  meetingPaths,
  meetingRequest,
  meetingRetryKey,
  occurrenceDays,
  occurrenceLabel,
  occurrenceMoveRequest,
  parseCalendar,
  parseMeeting,
  reminderLabel,
  resolutionNote,
  resolveWallTime,
  responseLabels,
  wallTimeIn,
  type Meeting,
  type MeetingCalendar,
  type MeetingForm,
  type MeetingOccurrence,
  type MeetingResponse,
} from "../../shared/communication/meetings";

/** The device's own IANA zone (an attendee abroad sees their local times). */
export function deviceTimeZone(fallback: string) {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || fallback;
  } catch {
    return fallback;
  }
}

function errorText(e: unknown, fallback: string) {
  if (e instanceof NativeApiError) return meetingErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}

/** A refusal, and whether a refresh resolves it (the meeting changed meanwhile). */
interface Problem {
  text: string;
  refresh: boolean;
}
function problemOf(e: unknown, fallback: string): Problem {
  return { text: errorText(e, fallback), refresh: e instanceof NativeApiError && meetingNeedsRefresh(e.code) };
}
function ProblemNotice({ problem, onRefresh }: { problem: Problem | null; onRefresh: () => void }) {
  if (!problem) return null;
  return (
    <StatusNotice tone="error" action={problem.refresh ? <Action title="Refresh" onPress={onRefresh} /> : undefined}>
      {problem.text}
    </StatusNotice>
  );
}

const responses: MeetingResponse[] = ["accepted", "tentative", "declined"];

type Editing = { kind: "edit" | "move" | "invite"; occurrence: MeetingOccurrence };

export default function MeetingsSection({
  from,
  to,
  fallbackZone,
  now = () => Date.now(),
  prejoinDevices,
}: {
  from: string;
  to: string;
  fallbackZone: string;
  now?: () => number;
  /** T038: the prejoin device seam (permission check by default; tests inject one). */
  prejoinDevices?: PrejoinDevices;
}) {
  const w = useWorkspace();
  const company = w.company;
  const zone = deviceTimeZone(fallbackZone);
  const [calendar, setCalendar] = useState<MeetingCalendar | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Problem | null>(null);
  const [busy, setBusy] = useState("");
  const [scheduling, setScheduling] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  // T037: the occurrence whose guests (lobby and links) are open.
  const [guestsFor, setGuestsFor] = useState<MeetingOccurrence | null>(null);
  // T040: the occurrence whose meeting chat, hands and polls are open.
  const [liveFor, setLiveFor] = useState<MeetingOccurrence | null>(null);
  // T038: the occurrence being joined (prejoin and lobby), and the one whose
  // lobby is open.
  const [joining, setJoining] = useState<MeetingOccurrence | null>(null);
  const [lobbyFor, setLobbyFor] = useState<MeetingOccurrence | null>(null);
  // T039: the occurrence whose people and host controls are open.
  const [controlsFor, setControlsFor] = useState<MeetingOccurrence | null>(null);
  const generation = useRef(0);
  const load = useCallback(async () => {
    if (!company) return;
    const mine = ++generation.current;
    try {
      const next = parseCalendar(await client.request<unknown>(meetingPaths.list(company, from, to, zone)));
      if (mine === generation.current) {
        setCalendar(next);
        setError("");
      }
    } catch (e) {
      if (mine === generation.current) setError(errorText(e, "Meetings could not be loaded. Retry."));
    }
  }, [company, from, to, zone]);
  useEffect(() => {
    setCalendar(null);
    void load();
    // Answers given on another device appear within a minute.
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);
  async function act(key: string, run: () => Promise<unknown>, after?: () => void) {
    setBusy(key);
    setNotice(null);
    try {
      await run();
      after?.();
    } catch (e) {
      setNotice(problemOf(e, "The meeting could not be updated. Retry."));
    } finally {
      setBusy("");
      void load();
    }
  }
  function openRoom(id: string) {
    w.select?.(id);
    router.push({ pathname: "/chat/[id]", params: { id, company } });
  }
  const days = useMemo(() => {
    const out = new Map<string, MeetingOccurrence[]>();
    for (const o of calendar?.occurrences ?? []) {
      // A meeting over midnight is listed on every day it spans.
      for (const day of occurrenceDays(o, zone)) {
        if (day < from || day > to) continue;
        out.set(day, [...(out.get(day) ?? []), o]);
      }
    }
    return [...out.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [calendar, zone, from, to]);
  const name = (id: string) => w.work?.people.find((p) => p.id === id)?.name || "Organizer";
  const done = () => {
    setEditing(null);
    void load();
  };
  return (
    <Surface>
      <SectionHeading title="Meetings" description={`Your times · ${zone}`} />
      <Action title="Schedule meeting" onPress={() => setScheduling(true)} />
      {!!error && (
        <StatusNotice tone="error" action={<Action title="Retry meetings" onPress={() => void load()} />}>
          {error}
        </StatusNotice>
      )}
      <ProblemNotice
        problem={notice}
        onRefresh={() => {
          setNotice(null);
          void load();
        }}
      />
      {calendar && days.length === 0 && <Text style={copyStyle.text}>No meetings in this range.</Text>}
      {days.map(([day, rows]) => (
        <Box key={day} style={copyStyle.stack}>
          <Text style={ui.subtitle}>{day}</Text>
          {rows.map((o) => {
            const cancelled = o.state === "cancelled" || o.meetingState === "cancelled";
            const started = Date.parse(o.startAt) <= now() || !!o.callId;
            return (
              <Box key={o.id} accessibilityLabel={`${o.title ?? "Meeting"}, ${occurrenceLabel(o, zone)}${cancelled ? ", cancelled" : ""}`}>
                <Text style={ui.title}>{o.title ?? "Meeting"}</Text>
                <Text style={copyStyle.text}>
                  {occurrenceLabel(o, zone)}
                  {o.timeZone !== zone ? ` (${o.localStart.slice(11)} ${o.timeZone})` : ""}
                </Text>
                <Text style={ui.subtitle}>
                  {cancelled ? "Cancelled" : responseLabels[o.response ?? "needs_action"]}
                  {o.recurring ? " · Repeats" : ""}
                  {o.overridden ? " · Moved" : ""}
                  {o.organizerId ? ` · Organizer ${name(o.organizerId)}` : ""}
                </Text>
                {!cancelled && (
                  <Box style={ui.row}>
                    {responses.map((r) => (
                      <Action
                        key={r}
                        title={responseLabels[r]}
                        selected={o.response === r}
                        disabled={!!busy}
                        onPress={() =>
                          void act(o.id + r, () =>
                            client.request(meetingPaths.rsvp(company, o.meetingId), "POST", {
                              response: r,
                              occurrenceId: o.id,
                              expectedVersion: o.version,
                            }),
                          )
                        }
                      />
                    ))}
                    {canJoinNow(o, now()) && <Action primary title="Join" disabled={!!busy} onPress={() => setJoining(o)} />}
                    {canJoinNow(o, now()) && <Action title="Lobby" disabled={!!busy} onPress={() => setLobbyFor(o)} />}
                    <Action title="Guests" disabled={!!busy} onPress={() => setGuestsFor(o)} />
                    <Action title="People & controls" disabled={!!busy} onPress={() => setControlsFor(o)} />
                    <Action title="Meeting chat" disabled={!!busy} onPress={() => setLiveFor(o)} />
                    {o.canManage && (
                      <Action
                        title={o.recurring ? "Edit series" : "Edit meeting"}
                        disabled={!!busy}
                        onPress={() => setEditing({ kind: "edit", occurrence: o })}
                      />
                    )}
                    {(o.canManage || o.canManageOccurrence) && o.recurring && !started && (
                      <Action title="Move this one" disabled={!!busy} onPress={() => setEditing({ kind: "move", occurrence: o })} />
                    )}
                    {o.canManage && (
                      <Action title="Invite" disabled={!!busy} onPress={() => setEditing({ kind: "invite", occurrence: o })} />
                    )}
                    {(o.canManage || o.canManageOccurrence) && o.recurring && (
                      <Action
                        title="Cancel this one"
                        disabled={!!busy}
                        onPress={() =>
                          void act(o.id + "cancel1", () =>
                            client.request(meetingPaths.cancel(company, o.meetingId), "POST", {
                              occurrenceId: o.id,
                              expectedVersion: o.version,
                            }),
                          )
                        }
                      />
                    )}
                    {o.canManage && (
                      <Action
                        title={o.recurring ? "Cancel series" : "Cancel meeting"}
                        disabled={!!busy}
                        onPress={() =>
                          void act(o.id + "cancel", () =>
                            client.request(meetingPaths.cancel(company, o.meetingId), "POST", {
                              expectedVersion: o.meetingVersion ?? 0,
                            }),
                          )
                        }
                      />
                    )}
                  </Box>
                )}
                <Action
                  title="Share calendar file"
                  disabled={!!busy}
                  onPress={() =>
                    void act(o.id + "ics", async () => {
                      const text = await client.requestMeetingIcs(company, o.meetingId);
                      const key = company;
                      await shareDocument("meeting.ics", text, () => key === w.company, {
                        mimeType: "text/calendar",
                        UTI: "com.apple.ical.ics",
                        dialogTitle: "Share meeting",
                      });
                    })
                  }
                />
              </Box>
            );
          })}
        </Box>
      ))}
      {liveFor && (
        <MeetingLiveSheet
          company={company}
          meetingId={liveFor.meetingId}
          occurrenceId={liveFor.id}
          title={liveFor.title ?? "Meeting"}
          onClose={() => setLiveFor(null)}
        />
      )}
      {joining && (
        <MeetingPrejoinSheet
          company={company}
          meetingId={joining.meetingId}
          occurrenceId={joining.id}
          conversationId={joining.conversationId}
          title={joining.title ?? "Meeting"}
          devices={prejoinDevices}
          onClose={() => setJoining(null)}
          onJoined={(room) => {
            setJoining(null);
            void load();
            openRoom(room);
          }}
        />
      )}
      {lobbyFor && (
        <MeetingLobbySheet
          company={company}
          meetingId={lobbyFor.meetingId}
          occurrenceId={lobbyFor.id}
          title={lobbyFor.title ?? "Meeting"}
          names={(id) => w.work?.people.find((p) => p.id === id)?.name || "Member"}
          onClose={() => setLobbyFor(null)}
        />
      )}
      {guestsFor && (
        <MeetingGuestsSheet
          company={company}
          meetingId={guestsFor.meetingId}
          occurrenceId={guestsFor.id}
          title={guestsFor.title ?? "Meeting"}
          canManage={!!guestsFor.canManage}
          onClose={() => setGuestsFor(null)}
        />
      )}
      {controlsFor && (
        <MeetingModerationSheet
          company={company}
          meetingId={controlsFor.meetingId}
          occurrenceId={controlsFor.id}
          title={controlsFor.title ?? "Meeting"}
          userId={w.session?.user.id ?? ""}
          onClose={() => setControlsFor(null)}
        />
      )}
      {scheduling && (
        <ScheduleMeetingSheet
          zone={zone}
          date={from}
          onClose={() => setScheduling(false)}
          onScheduled={(conversation, callId) => {
            void load();
            if (callId) openRoom(conversation);
          }}
        />
      )}
      {editing?.kind === "edit" && (
        <EditMeetingSheet meetingId={editing.occurrence.meetingId} zone={zone} now={now} onClose={() => setEditing(null)} onSaved={done} />
      )}
      {editing?.kind === "move" && <MoveOccurrenceSheet occurrence={editing.occurrence} onClose={() => setEditing(null)} onSaved={done} />}
      {editing?.kind === "invite" && (
        <InviteSheet
          meetingId={editing.occurrence.meetingId}
          conversationId={editing.occurrence.conversationId}
          onClose={() => setEditing(null)}
          onSaved={done}
        />
      )}
    </Surface>
  );
}

interface Room {
  id: string;
  title: string;
  kind: string;
}
interface Member {
  userId: string;
  displayName?: string;
  active?: boolean;
}

/** Active members of a room, without `exclude` (the signed-in person when scheduling). */
function useRoomMembers(company: string, conversationId: string, exclude: string) {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    if (!conversationId) {
      setMembers([]);
      return;
    }
    let live = true;
    client
      .request<{ members?: Member[] }>(`/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(conversationId)}`)
      .then((b) => live && setMembers((b.members ?? []).filter((m) => m && m.userId !== exclude && m.active !== false)))
      .catch(() => live && setMembers([]));
    return () => {
      live = false;
    };
  }, [company, conversationId, exclude]);
  return members;
}

const number = (value: string) => Number(value.replace(/[^0-9]/g, "")) || 0;

/** Date, time, zone, duration, repeat rule and reminder (schedule and edit). */
function MeetingTimeFields({
  form,
  set,
  zone,
  repeat,
}: {
  form: MeetingForm;
  set: (patch: Partial<MeetingForm>) => void;
  zone: string;
  repeat: boolean;
}) {
  const preview = form.kind === "instant" ? null : resolveWallTime(`${form.date}T${form.time}`, form.timeZone);
  return (
    <>
      {form.kind !== "instant" && (
        <>
          <TextInput accessibilityLabel="Date (YYYY-MM-DD)" placeholder="YYYY-MM-DD" value={form.date} onChangeText={(v: string) => set({ date: v.trim() })} />
          <TextInput accessibilityLabel="Time (HH:MM)" placeholder="HH:MM" value={form.time} onChangeText={(v: string) => set({ time: v.trim() })} />
        </>
      )}
      <TextInput accessibilityLabel="Time zone" value={form.timeZone} onChangeText={(v: string) => set({ timeZone: v.trim() })} />
      {preview && (
        <Text style={copyStyle.text} accessibilityRole="text">
          {resolutionNote(`${form.date}T${form.time}`, form.timeZone, preview.resolution) ||
            `Starts ${wallTimeIn(preview.ms, zone).replace("T", " ")} your time (${zone}).`}
        </Text>
      )}
      <TextInput
        accessibilityLabel="Duration (minutes)"
        keyboardType="number-pad"
        value={String(form.durationMinutes)}
        onChangeText={(v: string) => set({ durationMinutes: number(v) })}
      />
      {repeat && (
        <>
          <Box style={ui.row}>
            {(["daily", "weekly", "monthly"] as const).map((frequency) => (
              <Action
                key={frequency}
                title={frequency === "daily" ? "Daily" : frequency === "weekly" ? "Weekly" : "Monthly"}
                selected={form.frequency === frequency}
                onPress={() => set({ frequency, byDay: [] })}
              />
            ))}
          </Box>
          <TextInput
            accessibilityLabel="Every (interval)"
            keyboardType="number-pad"
            value={String(form.interval)}
            onChangeText={(v: string) => set({ interval: number(v) })}
          />
          {form.frequency === "weekly" && (
            <Box style={ui.row}>
              {MEETING_WEEKDAYS.map((d) => (
                <Action
                  key={d}
                  title={d}
                  selected={form.byDay.includes(d)}
                  onPress={() => set({ byDay: form.byDay.includes(d) ? form.byDay.filter((x) => x !== d) : [...form.byDay, d] })}
                />
              ))}
            </Box>
          )}
          <TextInput
            accessibilityLabel="Number of meetings"
            keyboardType="number-pad"
            value={String(form.count)}
            onChangeText={(v: string) => set({ end: "count", count: number(v), until: "" })}
          />
        </>
      )}
      {form.kind !== "instant" && (
        <Box style={ui.row}>
          {MEETING_REMINDER_CHOICES.map((m) => (
            <Action key={m} title={reminderLabel(m)} selected={form.reminderMinutes === m} onPress={() => set({ reminderMinutes: m })} />
          ))}
        </Box>
      )}
    </>
  );
}

/** Edits a meeting; a running series changes from its next meeting on. */
export function EditMeetingSheet({
  meetingId,
  zone,
  now = () => Date.now(),
  onClose,
  onSaved,
}: {
  meetingId: string;
  zone: string;
  now?: () => number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const w = useWorkspace();
  const company = w.company;
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [initial, setInitial] = useState<MeetingForm | null>(null);
  const [form, setForm] = useState<MeetingForm | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const clock = useRef(now);
  clock.current = now;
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
      setProblem(problemOf(e, "The meeting could not be loaded. Retry."));
    }
  }, [company, meetingId]);
  useEffect(() => {
    void load();
  }, [load]);
  const set = (patch: Partial<MeetingForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  async function submit() {
    if (!meeting || !initial || !form) return;
    const issue = meetingFormProblem(form);
    if (issue) {
      setProblem({ text: issue, refresh: false });
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await client.request(meetingPaths.one(company, meeting.id), "PATCH", meetingEditRequest(meeting, initial, form));
      onSaved();
    } catch (e) {
      setProblem(problemOf(e, "The meeting could not be saved. Retry."));
    } finally {
      setBusy(false);
    }
  }
  const scope = meeting ? editScopeNote(meeting, now()) : "";
  return (
    <Sheet title={meeting?.kind === "recurring" ? "Edit series" : "Edit meeting"} onClose={onClose} busy={busy}>
      <Text style={copyStyle.text}>Invitees see the change in their calendar.</Text>
      {!!scope && (
        <Text style={copyStyle.text} accessibilityRole="text" accessibilityLabel="Change scope">
          {scope}
        </Text>
      )}
      {form && (
        <>
          <TextInput accessibilityLabel="Title" placeholder="Title" value={form.title} maxLength={200} onChangeText={(title: string) => set({ title })} />
          <MeetingTimeFields form={form} set={set} zone={zone} repeat={form.kind === "recurring"} />
        </>
      )}
      <ProblemNotice problem={problem} onRefresh={() => void load()} />
      <Action primary busy={busy} disabled={busy || !form} title="Save" onPress={() => void submit()} />
    </Sheet>
  );
}

/** Moves one occurrence (its wall time in its own zone). */
export function MoveOccurrenceSheet({
  occurrence,
  onClose,
  onSaved,
}: {
  occurrence: MeetingOccurrence;
  onClose: () => void;
  onSaved: () => void;
}) {
  const w = useWorkspace();
  const company = w.company;
  const [date, setDate] = useState(occurrence.localStart.slice(0, 10));
  const [time, setTime] = useState(occurrence.localStart.slice(11, 16));
  const [duration, setDuration] = useState(Math.round((Date.parse(occurrence.endAt) - Date.parse(occurrence.startAt)) / 60000));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = resolveWallTime(`${date}T${time}`, occurrence.timeZone);
  async function submit() {
    if (!preview) {
      setProblem({ text: "Choose a valid date and time.", refresh: false });
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await client.request(
        meetingPaths.occurrence(company, occurrence.meetingId, occurrence.id),
        "PATCH",
        occurrenceMoveRequest(occurrence, date, time, duration),
      );
      onSaved();
    } catch (e) {
      setProblem(problemOf(e, "The meeting could not be moved. Retry."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title="Move this meeting" onClose={onClose} busy={busy}>
      <Text style={copyStyle.text}>{`Only this meeting moves. Time in ${occurrence.timeZone}.`}</Text>
      <TextInput accessibilityLabel="Date (YYYY-MM-DD)" placeholder="YYYY-MM-DD" value={date} onChangeText={(v: string) => setDate(v.trim())} />
      <TextInput accessibilityLabel="Time (HH:MM)" placeholder="HH:MM" value={time} onChangeText={(v: string) => setTime(v.trim())} />
      <TextInput
        accessibilityLabel="Duration (minutes)"
        keyboardType="number-pad"
        value={String(duration)}
        onChangeText={(v: string) => setDuration(number(v))}
      />
      {preview && preview.resolution !== "exact" && (
        <Text style={copyStyle.text} accessibilityRole="text">
          {resolutionNote(`${date}T${time}`, occurrence.timeZone, preview.resolution)}
        </Text>
      )}
      <ProblemNotice problem={problem} onRefresh={onSaved} />
      <Action primary busy={busy} disabled={busy} title="Move" onPress={() => void submit()} />
    </Sheet>
  );
}

/** Invites room members who are not invited yet (POST /invite). */
export function InviteSheet({
  meetingId,
  conversationId,
  onClose,
  onSaved,
}: {
  meetingId: string;
  conversationId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const w = useWorkspace();
  const company = w.company;
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const members = useRoomMembers(company, conversationId, "");
  const load = useCallback(async () => {
    setProblem(null);
    try {
      setMeeting(parseMeeting(await client.request<unknown>(meetingPaths.one(company, meetingId))));
      setChosen([]);
    } catch (e) {
      setProblem(problemOf(e, "The meeting could not be loaded. Retry."));
    }
  }, [company, meetingId]);
  useEffect(() => {
    void load();
  }, [load]);
  const invited = new Set(meeting?.invitees.map((i) => i.userId) ?? []);
  const candidates = members.filter((m) => !invited.has(m.userId));
  const name = (m: Member) => m.displayName || w.work?.people.find((p) => p.id === m.userId)?.name || "Member";
  async function submit() {
    if (!meeting || chosen.length === 0) return;
    setBusy(true);
    setProblem(null);
    try {
      await client.request(meetingPaths.invite(company, meeting.id), "POST", { expectedVersion: meeting.version, inviteeIds: chosen });
      onSaved();
    } catch (e) {
      setProblem(problemOf(e, "People could not be invited. Retry."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title="Invite people" onClose={onClose} busy={busy}>
      <Text style={copyStyle.text}>Only members of the meeting&apos;s conversation can be invited.</Text>
      {meeting && candidates.length === 0 && <Text style={copyStyle.text}>Everyone in this conversation is invited.</Text>}
      <Box style={ui.row}>
        {candidates.map((m) => (
          <Action
            key={m.userId}
            title={name(m)}
            selected={chosen.includes(m.userId)}
            onPress={() => setChosen(chosen.includes(m.userId) ? chosen.filter((x) => x !== m.userId) : [...chosen, m.userId])}
          />
        ))}
      </Box>
      <ProblemNotice problem={problem} onRefresh={() => void load()} />
      <Action primary busy={busy} disabled={busy || chosen.length === 0} title="Send invitations" onPress={() => void submit()} />
    </Sheet>
  );
}

/**
 * Opening a meeting reminder: the reminded occurrence with Join (when it is
 * open), re-read from the server for this session (a cancelled or moved
 * occurrence says so instead of offering Join).
 */
export function MeetingOccurrenceScreen({
  meetingId,
  occurrenceId,
  fallbackZone = "UTC",
  now = () => Date.now(),
}: {
  meetingId: string;
  occurrenceId: string;
  fallbackZone?: string;
  now?: () => number;
}) {
  const w = useWorkspace();
  const company = w.company;
  const zone = deviceTimeZone(fallbackZone);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setProblem(null);
    try {
      setMeeting(parseMeeting(await client.request<unknown>(`${meetingPaths.one(company, meetingId)}?${new URLSearchParams({ timeZone: zone })}`)));
    } catch (e) {
      setProblem(problemOf(e, "This meeting is no longer available."));
    }
  }, [company, meetingId, zone]);
  useEffect(() => {
    void load();
  }, [load]);
  const occurrence = meeting?.occurrences.find((o) => o.id === occurrenceId);
  const cancelled = !occurrence || occurrence.state !== "scheduled" || meeting?.state !== "scheduled";
  const open = !!occurrence && !cancelled && canJoinNow(occurrence, now());
  async function join() {
    if (!meeting || !occurrence) return;
    setBusy(true);
    setProblem(null);
    try {
      await client.request(meetingPaths.start(company, meeting.id), "POST", { occurrenceId: occurrence.id, callKind: "video" });
      w.select?.(meeting.conversationId);
      router.push({ pathname: "/chat/[id]", params: { id: meeting.conversationId, company } });
    } catch (e) {
      setProblem(problemOf(e, "The meeting could not be joined. Retry."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Surface>
      <SectionHeading title={meeting?.title ?? "Meeting"} description="Meeting reminder" />
      {meeting && occurrence && <Text style={copyStyle.text}>{`${occurrenceLabel(occurrence, zone)} · ${zone}`}</Text>}
      {meeting && cancelled && <StatusNotice>This meeting was cancelled or moved.</StatusNotice>}
      <ProblemNotice problem={problem} onRefresh={() => void load()} />
      {meeting && open && meeting.canJoin && <Action primary busy={busy} disabled={busy} title="Join" onPress={() => void join()} />}
      {meeting && occurrence && !cancelled && !open && (
        <Text style={copyStyle.text}>You can join from 15 minutes before the start until the end.</Text>
      )}
      {meeting && <Action title="Open conversation" onPress={() => {
        w.select?.(meeting.conversationId);
        router.push({ pathname: "/chat/[id]", params: { id: meeting.conversationId, company } });
      }} />}
    </Surface>
  );
}

export function ScheduleMeetingSheet({
  zone,
  date,
  onClose,
  onScheduled,
}: {
  zone: string;
  date: string;
  onClose: () => void;
  onScheduled: (conversationId: string, callId?: string) => void;
}) {
  const w = useWorkspace();
  const company = w.company;
  const userId = w.session?.user.id ?? "";
  const draftKey = meetingDraftKey({ companyId: company, userId });
  const [form, setForm] = useState<MeetingForm>(() => emptyMeetingForm(zone, date));
  const [rooms, setRooms] = useState<Room[]>([]);
  const members = useRoomMembers(company, form.conversationId, userId);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<MeetingForm>) => setForm((f) => ({ ...f, ...patch }));
  useEffect(() => {
    client
      .request<{ conversations?: Room[] }>(`/companies/${encodeURIComponent(company)}/conversations`)
      .then((b) => setRooms((b.conversations ?? []).filter((r) => r && typeof r.id === "string")))
      .catch(() => setProblem("Conversations could not be loaded. Retry."));
  }, [company]);
  async function submit() {
    const issue = meetingFormProblem(form);
    if (issue) {
      setProblem(issue);
      return;
    }
    setBusy(true);
    setProblem("");
    try {
      const retryKey = meetingRetryKey(draftKey, form, randomUUID);
      const meeting = parseMeeting(
        await client.request<unknown>(meetingPaths.create(company), "POST", { ...meetingRequest(form), retryKey }),
      );
      forgetMeetingDraft(draftKey);
      onScheduled(meeting?.conversationId ?? form.conversationId, meeting?.callId);
      onClose();
    } catch (e) {
      setProblem(errorText(e, "The meeting could not be scheduled. Retry; it will not be created twice."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title="Schedule meeting" onClose={onClose} busy={busy}>
      <Text style={ui.subtitle}>Conversation</Text>
      <Box style={ui.row}>
        {rooms.map((r) => (
          <Action
            key={r.id}
            title={r.title || (r.kind === "dm" ? "Direct message" : "Conversation")}
            selected={form.conversationId === r.id}
            onPress={() => set({ conversationId: r.id, inviteeIds: [] })}
          />
        ))}
      </Box>
      <TextInput accessibilityLabel="Title" placeholder="Title" value={form.title} maxLength={200} onChangeText={(title: string) => set({ title })} />
      <Box style={ui.row}>
        {(["one_time", "recurring", "instant"] as const).map((kind) => (
          <Action
            key={kind}
            title={kind === "one_time" ? "Once" : kind === "recurring" ? "Repeats" : "Now (instant)"}
            selected={form.kind === kind}
            onPress={() => set({ kind })}
          />
        ))}
      </Box>
      <MeetingTimeFields form={form} set={set} zone={zone} repeat={form.kind === "recurring"} />
      {members.length > 0 && (
        <>
          <Text style={ui.subtitle}>Invite</Text>
          <Box style={ui.row}>
            {members.map((m) => (
              <Action
                key={m.userId}
                title={m.displayName || "Member"}
                selected={form.inviteeIds.includes(m.userId)}
                onPress={() =>
                  set({
                    inviteeIds: form.inviteeIds.includes(m.userId)
                      ? form.inviteeIds.filter((x) => x !== m.userId)
                      : [...form.inviteeIds, m.userId],
                  })
                }
              />
            ))}
          </Box>
        </>
      )}
      {!!problem && <StatusNotice tone="error">{problem}</StatusNotice>}
      <Action primary busy={busy} disabled={busy} title={form.kind === "instant" ? "Start meeting" : "Schedule"} onPress={() => void submit()} />
    </Sheet>
  );
}
