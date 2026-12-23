// T036 on mobile: meetings in the existing calendar screen. The server
// expands every series and resolves every occurrence to UTC; this section
// shows them in the device's own zone (a meeting over midnight on every day
// it spans), answers for the signed-in person only, joins through the T038
// prejoin and lobby (MeetingPrejoinSheet) and POST /meetings/{id}/start (the
// server's T028 seam) and opens the granted native media call, and shares
// the server's .ics file. Organizers edit a series (a running series changes
// for this and following meetings), move or cancel one occurrence and invite
// room members through /invite; a refusal because the meeting changed
// meanwhile offers Refresh.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo } from "react-native";
import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import DeadlinePicker from "./DeadlinePicker";
import { DropdownOptions } from "./InlinePicker";
import { useWorkspace } from "./Workspace";
import { client, NativeApiError } from "./client";
import { acquireRealtime } from "./realtime";
import { shareDocument } from "./shareDocument";
import MeetingGuestsSheet from "./MeetingGuestsSheet";
import MeetingLiveSheet from "./MeetingLiveSheet";
import MeetingLobbySheet from "./MeetingLobbySheet";
import MeetingPrejoinSheet from "./MeetingPrejoinSheet";
import type { PrejoinDevices } from "../../shared/communication/meetingLobby";
import MeetingModerationSheet from "./MeetingModerationSheet";
import CallRecordings from "./CallRecordings";
import { moderationPaths } from "../../shared/communication/meetingModeration";
import { copy as copyStyle } from "./copy";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
import {
  MEETING_REMINDER_CHOICES,
  MEETING_WEEKDAYS,
  canJoinNow,
  canRespondToOccurrence,
  editScopeNote,
  editRecurrencePreview,
  emptyMeetingForm,
  forgetMeetingDraft,
  meetingDraftKey,
  meetingDurationProblem,
  meetingEditForm,
  meetingEditRequest,
  meetingErrorText,
  meetingFormProblem,
  meetingScheduleProblem,
  meetingPersonLabels,
  meetingRoomLabels,
  meetingNeedsRefresh,
  meetingRecurrencePreview,
  loadMeetingCalendar,
  meetingPaths,
  nextMeetingBoundary,
  occurrenceStatus,
  meetingRequest,
  meetingRetryKey,
  occurrenceDays,
  occurrenceLabel,
  organizerTimeLabel,
  occurrenceMoveRequest,
  parseMeeting,
  recallMeetingDraft,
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
  type MeetingRoom,
} from "../../shared/communication/meetings";
const MeetingRecap = lazy(() => import("./MeetingRecap"));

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
/** For reading a meeting: a refusal means that it is gone for this person. */
function readProblemOf(e: unknown, fallback: string): Problem {
  return isRefused(e) ? { text: notAvailableText, refresh: false } : problemOf(e, fallback);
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

/** The month grid and meeting list use the same read, including partial and stale results. */
export function useMeetingCalendar(from: string, to: string, fallbackZone: string, now = Date.now) {
  const { company } = useWorkspace();
  const zone = deviceTimeZone(fallbackZone);
  const [calendar, setCalendar] = useState<MeetingCalendar | null>(null);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState(false);
  const [loading, setLoading] = useState(true);
  const pending = useRef<Promise<MeetingCalendar> | null>(null);
  const rangeBlocked = useRef(false);
  const load = useCallback(async (background = false) => {
    if (!company) return;
    if (!background) setLoading(true);
    rangeBlocked.current = false;
    const request = loadMeetingCalendar(company, from, to, zone, (path) => client.request<unknown>(path));
    pending.current = request;
    try {
      const next = await request;
      if (pending.current === request) {
        setCalendar(next);
        setError("");
        setRefused(false);
      }
    } catch (e) {
      if (pending.current === request) {
        rangeBlocked.current = e instanceof NativeApiError && e.code === "range_too_large";
        setRefused(isRefused(e));
        if (isRefused(e) || (e instanceof NativeApiError && e.status === 401)) {
          setCalendar(null);
          setError(isRefused(e) ? notAvailableText : "Meeting access could not be verified.");
        } else {
          setError(errorText(e, "Meetings could not be loaded. Retry.") + " Previously loaded meetings may be out of date.");
        }
      }
    } finally {
      if (pending.current === request) setLoading(false);
    }
  }, [company, from, to, zone]);
  useEffect(() => {
    setCalendar(null);
    setError("");
    setRefused(false);
    void load();
    // Answers given on another device appear within a minute.
    const timer = setInterval(() => { if (!rangeBlocked.current) void load(true); }, 60_000);
    return () => { pending.current = null; clearInterval(timer); };
  }, [load]);
  useEffect(() => {
    const current = now();
    const boundaries = (calendar?.occurrences ?? []).map((o) => nextMeetingBoundary(o, current)).filter((n): n is number => n !== null);
    if (!boundaries.length) return;
    const next = boundaries.reduce((earliest, boundary) => Math.min(earliest, boundary), Infinity);
    const timer = setTimeout(() => { if (!rangeBlocked.current) void load(true); }, Math.max(1, Math.min(2_147_483_647, next - current + 1)));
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
  return { from, zone, days, calendar, error, refused, loading, load, now };
}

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
  const view = useMeetingCalendar(from, to, fallbackZone, now);
  return <CalendarMeetings view={view} prejoinDevices={prejoinDevices} />;
}

export function CalendarMeetings({
  view,
  selectedDay = "",
  prejoinDevices,
}: {
  view: ReturnType<typeof useMeetingCalendar>;
  selectedDay?: string;
  prejoinDevices?: PrejoinDevices;
}) {
  const w = useWorkspace();
  const company = w.company;
  const { from, zone, calendar, error, loading, load, now } = view;
  const [notice, setNotice] = useState<Problem | null>(null);
  const [busy, setBusy] = useState("");
  const [scheduling, setScheduling] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [recapCall, setRecapCall] = useState("");
  const [recordingsFor, setRecordingsFor] = useState<MeetingOccurrence | null>(null);
  const [takeoverFor, setTakeoverFor] = useState<MeetingOccurrence | null>(null);
  const [cancelFor, setCancelFor] = useState<{ occurrence: MeetingOccurrence; series: boolean } | null>(null);
  const [seriesResponse, setSeriesResponse] = useState<string | null>(null);
  // T037: the occurrence whose guests (lobby and links) are open.
  const [guestsFor, setGuestsFor] = useState<MeetingOccurrence | null>(null);
  // T040: the occurrence whose meeting chat, hands and polls are open.
  const [liveFor, setLiveFor] = useState<MeetingOccurrence | null>(null);
  // T038: the occurrence being joined (prejoin and lobby), and the one whose
  // lobby is open.
  const [joining, setJoining] = useState<MeetingOccurrence | null>(null);
  const [joiningCallId, setJoiningCallId] = useState<string>();
  const [lobbyFor, setLobbyFor] = useState<MeetingOccurrence | null>(null);
  // T039: the occurrence whose people and host controls are open.
  const [controlsFor, setControlsFor] = useState<MeetingOccurrence | null>(null);
  // Every open sheet here holds a copy of a meeting of the refused calendar
  if (view.refused && (editing || recapCall || recordingsFor || takeoverFor || cancelFor || guestsFor || liveFor || joining || lobbyFor || controlsFor)) {
    setEditing(null);
    setRecapCall("");
    setRecordingsFor(null);
    setTakeoverFor(null);
    setCancelFor(null);
    setGuestsFor(null);
    setLiveFor(null);
    setJoining(null);
    setJoiningCallId(undefined);
    setLobbyFor(null);
    setControlsFor(null);
  }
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
  const days = [...view.days.entries()]
    .filter(([day]) => !selectedDay || day === selectedDay)
    .sort(([a], [b]) => a.localeCompare(b));
  const name = (id: string) => w.work?.people.find((p) => p.id === id)?.name || "Organizer";
  const done = () => {
    setEditing(null);
    void load();
  };
  return (
    <Surface>
      <SectionHeading title="Meetings" description={`Your times · ${zone}`} />
      <Action title="Schedule meeting" onPress={() => setScheduling(true)} />
      {loading && <Text style={ui.subtitle} accessibilityRole="progressbar">Loading meetings…</Text>}
      {calendar && !calendar.complete && !error && <StatusNotice tone="error" action={<Action title="Retry meetings" onPress={() => void load()} />}>Some meetings could not be loaded.</StatusNotice>}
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
      {calendar?.complete && !error && !loading && days.length === 0 && (
        <Text style={copyStyle.text}>{selectedDay ? "No meetings on this date." : "No meetings in this range."}</Text>
      )}
      {days.map(([day, rows]) => (
        <Box key={day} style={copyStyle.stack}>
          <Text style={ui.subtitle}>{day}</Text>
          {rows.map((o) => {
            const status = occurrenceStatus(o, now());
            const cancelled = status === "cancelled";
            const ended = status === "ended";
            const canRespond = canRespondToOccurrence(o, now()) && o.canRsvp !== false;
            const started = Date.parse(o.startAt) <= now() || !!o.callId;
            const organizerTime = organizerTimeLabel(o, zone);
            return (
              <Box key={o.id} accessibilityLabel={`${o.title ?? "Meeting"}, ${occurrenceLabel(o, zone)}${cancelled ? ", cancelled" : ""}`}>
                <Text style={ui.title}>{o.title ?? "Meeting"}</Text>
                <Text style={copyStyle.text}>
                  {occurrenceLabel(o, zone)}
                  {organizerTime ? ` (${organizerTime})` : ""}
                </Text>
                <Text style={ui.subtitle}>
                  {cancelled ? "Cancelled" : ended ? "Meeting ended" : o.canTakeOver ? "Organizer recovery available" : responseLabels[o.response ?? "needs_action"]}
                  {o.recurring ? " · Repeats" : ""}
                  {o.overridden ? " · Moved" : ""}
                  {o.organizerId ? ` · Organizer ${name(o.organizerId)}` : ""}
                </Text>
                {!cancelled && (
                  <Box style={ui.row}>
                    {canRespond && o.recurring && <Action title={seriesResponse === o.meetingId ? "Respond to this date" : "Respond to series"} onPress={() => setSeriesResponse(seriesResponse === o.meetingId ? null : o.meetingId)} />}
                    {canRespond && responses.map((r) => (
                      <Action
                        key={r}
                        title={responseLabels[r]}
                        selected={o.response === r}
                        disabled={!!busy}
                        onPress={() =>
                          void act(o.id + r, () =>
                            client.request(meetingPaths.rsvp(company, o.meetingId), "POST", {
                              response: r,
                              ...(seriesResponse === o.meetingId ? { expectedVersion: o.meetingVersion ?? 0 } : { occurrenceId: o.id, expectedVersion: o.version }),
                            }),
                          )
                        }
                      />
                    ))}
                    {canJoinNow(o, now()) && <Action primary title={o.callKind === "audio" ? "Join voice meeting" : "Join"} disabled={!!busy} onPress={() => setJoining(o)} />}
                    {canJoinNow(o, now()) && <Action title="Lobby" disabled={!!busy} onPress={() => setLobbyFor(o)} />}
                    {!ended && <Action title="Guests" disabled={!!busy} onPress={() => setGuestsFor(o)} />}
                    {!ended && <Action title="People & controls" disabled={!!busy} onPress={() => setControlsFor(o)} />}
                    <Action title="Meeting chat" disabled={!!busy} onPress={() => setLiveFor(o)} />
                    {ended && (o.callIds ?? (o.callId ? [o.callId] : [])).map((id, index, ids) => <Action key={id} title={ids.length > 1 ? `Recap · session ${index + 1}` : "Recap"} onPress={() => setRecapCall(id)} />)}
                    {ended && (o.callIds?.length || o.callId) ? <Action title="Meeting recordings" onPress={() => setRecordingsFor(o)} /> : null}
                    {!ended && o.canTakeOver && <Action title="Take over meeting" disabled={!!busy} onPress={() => setTakeoverFor(o)} />}
                    {!ended && o.canManage && (
                      <Action
                        title={o.recurring ? "Edit series" : "Edit meeting"}
                        disabled={!!busy}
                        onPress={() => setEditing({ kind: "edit", occurrence: o })}
                      />
                    )}
                    {!ended && o.canManageOccurrence && o.recurring && !started && (
                      <Action title="Move this one" disabled={!!busy} onPress={() => setEditing({ kind: "move", occurrence: o })} />
                    )}
                    {!ended && o.canManage && (
                      <Action title="Invite" disabled={!!busy} onPress={() => setEditing({ kind: "invite", occurrence: o })} />
                    )}
                    {!ended && o.canManageOccurrence && o.recurring && (
                      <Action
                        title="Cancel this one"
                        disabled={!!busy}
                        onPress={() => setCancelFor({ occurrence: o, series: false })}
                      />
                    )}
                    {!ended && o.canManage && (
                      <Action
                        title={o.recurring ? "Cancel series" : "Cancel meeting"}
                        disabled={!!busy}
                        onPress={() => setCancelFor({ occurrence: o, series: true })}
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
          initialSection="chat"
          onClose={() => setLiveFor(null)}
        />
      )}
      {recapCall && <Suspense fallback={<Text style={copyStyle.text}>Loading recap…</Text>}><MeetingRecap call={recapCall} onClose={() => setRecapCall("")} /></Suspense>}
      {recordingsFor && <Sheet title="Meeting recordings" onClose={() => setRecordingsFor(null)}>
        <CallRecordings company={company} conversationId={recordingsFor.conversationId} occurrenceId={recordingsFor.id} onRecap={(id) => { setRecordingsFor(null); setRecapCall(id); }} />
      </Sheet>}
      {takeoverFor && <Sheet title="Take over meeting" onClose={() => setTakeoverFor(null)} busy={!!busy}>
        <Text style={copyStyle.text}>{`Take over ${takeoverFor.title || "this meeting"}? You will become its organizer and manage future meeting dates and invitations.`}</Text>
        <ProblemNotice problem={notice} onRefresh={() => { setTakeoverFor(null); setNotice(null); void load(); }} />
        <Action title="Confirm takeover" primary disabled={!!busy || !takeoverFor.canTakeOver} onPress={() => {
          const target = takeoverFor;
          void act(target.id + "takeover", () => client.request(moderationPaths.organizer(company, target.meetingId), "POST", {
            expectedVersion: target.meetingVersion ?? 0, userId: w.session?.user.id ?? "",
          }), () => setTakeoverFor(null));
        }} />
        <Action title="Cancel" onPress={() => setTakeoverFor(null)} disabled={!!busy} />
      </Sheet>}
      {cancelFor && (
        <Sheet title={cancelFor.series && cancelFor.occurrence.recurring ? "Cancel remaining series?" : "Cancel meeting?"} onClose={() => setCancelFor(null)} busy={!!busy}>
          <Text style={copyStyle.text}>{cancelFor.series && cancelFor.occurrence.recurring ? "This cancels the upcoming and active dates of the series. Completed meetings remain in history." : occurrenceLabel(cancelFor.occurrence, zone)}</Text>
          <Action title="Keep meeting" disabled={!!busy} onPress={() => setCancelFor(null)} />
          <Action title="Confirm cancellation" disabled={!!busy} onPress={() => {
            const { occurrence, series } = cancelFor;
            setCancelFor(null);
            void act(occurrence.id + "cancel", () => client.request(meetingPaths.cancel(company, occurrence.meetingId), "POST", series
              ? { expectedVersion: occurrence.meetingVersion ?? 0 }
              : { occurrenceId: occurrence.id, expectedVersion: occurrence.version }));
          }} />
        </Sheet>
      )}
      {joining && (
        <MeetingPrejoinSheet
          company={company}
          meetingId={joining.meetingId}
          occurrenceId={joining.id}
          conversationId={joining.conversationId}
          title={joining.title ?? "Meeting"}
          devices={prejoinDevices}
          roomKind={joining.callKind}
          existingCallId={joiningCallId}
          onClose={() => { setJoining(null); setJoiningCallId(undefined); }}
          onJoined={(room) => {
            setJoining(null);
            setJoiningCallId(undefined);
            w.select?.(room);
            void load();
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
          date={selectedDay || from}
          capacity={calendar?.capacity}
          onClose={() => setScheduling(false)}
          onScheduled={(conversation, callId, meeting) => {
            void load();
            if (callId && meeting) {
              const occurrence = meeting.occurrences.find((item) => item.callId === callId) ?? meeting.occurrences[0];
              if (occurrence) {
                setScheduling(false);
                setJoiningCallId(callId);
                setJoining({ ...occurrence, title: meeting.title, callKind: occurrence.callKind ?? meeting.callKind });
              }
            }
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
          capacity={editing.occurrence.capacity ?? calendar?.capacity}
          onClose={() => setEditing(null)}
          onSaved={done}
        />
      )}
    </Surface>
  );
}

interface Member {
  userId: string;
  displayName?: string;
  active?: boolean;
}

/** Active members of a room, without `exclude` (the signed-in person when scheduling). */
function useRoomMembers(company: string, conversationId: string, exclude: string) {
  const key = `${company}:${conversationId}:${exclude}`;
  const [result, setResult] = useState<{ key: string; members: Member[]; error: string } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!conversationId) return;
    let live = true;
    setResult(null);
    client
      .request<{ members?: Member[] }>(`/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(conversationId)}`)
      .then((b) => {
        if (!Array.isArray(b.members)) throw new Error("The conversation members could not be read.");
        if (live) setResult({ key, members: b.members.filter((m) => m && !!m.userId && m.userId !== exclude && m.active !== false), error: "" });
      })
      .catch(() => { if (live) setResult({ key, members: [], error: "Conversation members could not be loaded. Retry." }); });
    return () => {
      live = false;
    };
  }, [company, conversationId, exclude, key, retry]);
  const current = result?.key === key ? result : null;
  return { members: current?.members ?? [], error: current?.error ?? "", loading: !!conversationId && !current, retry: () => setRetry((n) => n + 1) };
}

function MeetingNumber({ label, value, onChange }: {
  label: string;
  value: string | number;
  onChange: (text: string) => void;
}) {
  return (
    <>
      <Text style={ui.subtitle}>{label}</Text>
      <TextInput style={ui.input} accessibilityLabel={label} keyboardType="number-pad"
        value={String(value)} onChangeText={onChange} />
    </>
  );
}

function MeetingStart({ date, time, timeZone, onChange }: {
  date: string;
  time: string;
  timeZone: string;
  onChange: (value: { date: string; time: string }) => void;
}) {
  return <DeadlinePicker pickerFirst requireTime label="Meeting start" dateLabel="Date (YYYY-MM-DD)"
    timeLabel="Time (HH:MM)" date={date} time={time} timezone={timeZone} onChange={onChange} />;
}

function MeetingPreview({ local, timeZone, zone }: { local: string; timeZone: string; zone: string }) {
  const preview = resolveWallTime(local, timeZone);
  if (!preview) return null;
  const note = resolutionNote(local, timeZone, preview.resolution);
  return (
    <Text style={copyStyle.text} accessibilityLiveRegion="polite">
      {note && `${note} `}
      {`Starts ${wallTimeIn(preview.ms, zone).replace("T", " ")} your time (${zone}).`}
    </Text>
  );
}

function MeetingZone({ value, zone, onChange }: { value: string; zone: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const options = useMemo(() => Array.from(new Set([
    zone, "UTC", "Asia/Kolkata", "America/New_York", "Europe/London", ...(Intl.supportedValuesOf?.("timeZone") ?? []),
  ]), (id) => ({ id, label: id })), [zone]);
  return (
    <>
      <Text style={ui.subtitle}>Time zone</Text>
      <TextInput style={ui.input} accessibilityLabel="Time zone" value={value} autoCapitalize="none" autoCorrect={false}
        onChangeText={(text) => onChange(text.trim())} />
      <Action title="Choose time zone" expanded={open} onPress={() => setOpen(!open)} />
      {open && <DropdownOptions label="Time zones" options={options} initial={[value]}
        searchable multiple={false} disabled={false} onSelect={([id]) => { onChange(id); setOpen(false); }} />}
    </>
  );
}

/** Date, time, zone, duration, repeat rule and reminder (schedule and edit). */
function MeetingTimeFields({
  form,
  set,
  zone,
  repeat,
  repeatPreview,
}: {
  form: MeetingForm;
  set: (patch: Partial<MeetingForm>) => void;
  zone: string;
  repeat: boolean;
  repeatPreview?: string;
}) {
  const recurrencePreview = repeat ? (repeatPreview ?? meetingRecurrencePreview(form)) : "";
  return (
    <>
      {form.kind !== "instant" && (
        <MeetingStart date={form.date} time={form.time} timeZone={form.timeZone} onChange={set} />
      )}
      <MeetingZone value={form.timeZone} zone={zone} onChange={(timeZone) => set({ timeZone })} />
      {form.kind !== "instant" && (
        <MeetingPreview local={`${form.date}T${form.time}`} timeZone={form.timeZone} zone={zone} />
      )}
      <MeetingNumber label="Duration (minutes)" value={form.durationMinutes} onChange={(durationMinutes) => set({ durationMinutes })} />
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
          <MeetingNumber label="Every (interval)" value={form.interval} onChange={(interval) => set({ interval })} />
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
          <Box style={ui.row}>
            <Action title="Number of meetings" selected={form.end === "count"} onPress={() => set({ end: "count" })} />
            <Action title="Until date" selected={form.end === "until"} onPress={() => set({ end: "until", until: form.until || form.date })} />
          </Box>
          {form.end === "count"
            ? <MeetingNumber label="Number of meetings" value={form.count} onChange={(count) => set({ count })} />
            : <DeadlinePicker pickerFirst calendarOnly label="Last date" dateLabel="Last date (YYYY-MM-DD)"
                date={form.until} time="" timezone={form.timeZone} onChange={({ date }) => set({ until: date })} />}
          {!!recurrencePreview && <Text style={copyStyle.text}>{recurrencePreview}</Text>}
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
  const roster = useRoomMembers(company, meeting?.conversationId ?? "", meeting?.organizerId ?? "");
  const [transferTo, setTransferTo] = useState("");
  const sent = useUnsavedForm(!!form && JSON.stringify(form) !== JSON.stringify(initial));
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
      sent();
      onSaved();
    } catch (e) {
      setProblem(problemOf(e, "The meeting could not be saved. Retry."));
    } finally {
      setBusy(false);
    }
  }
  async function transferOrganizer() {
    if (!meeting || !transferTo || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await client.request(moderationPaths.organizer(company, meeting.id), "POST", { expectedVersion: meeting.version, userId: transferTo });
      sent();
      onSaved();
    } catch (e) {
      setProblem(problemOf(e, "The organizer could not be transferred. Retry."));
    } finally { setBusy(false); }
  }
  const scope = meeting ? editScopeNote(meeting, now()) : "";
  const former = meeting?.invitees.filter((i) => i.role === "attendee" && !roster.loading && !roster.error && !roster.members.some((member) => member.userId === i.userId)) ?? [];
  const labels = meetingPersonLabels([
    ...roster.members.map((member) => {
      const person = w.work?.people.find((p) => p.id === member.userId);
      return { id: member.userId, name: member.displayName || person?.name || "Member", employeeId: person?.employeeId };
    }),
    ...former.map((member) => {
      const person = w.work?.people.find((p) => p.id === member.userId);
      return { id: member.userId, name: person?.name ?? "Former room member", employeeId: person?.employeeId };
    }),
  ]);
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
          <Text style={ui.subtitle}>Title</Text>
          <TextInput style={ui.input} accessibilityLabel="Title" placeholder="Title" value={form.title} onChangeText={(title: string) => set({ title })} />
          <Text style={ui.subtitle}>Description (optional)</Text>
          <TextInput style={ui.input} accessibilityLabel="Description" placeholder="Meeting description" value={form.description} multiline onChangeText={(description: string) => set({ description })} />
          <MeetingTimeFields form={form} set={set} zone={zone} repeat={form.kind === "recurring"} repeatPreview={meeting && initial ? editRecurrencePreview(meeting, initial, form, now()) : undefined} />
          {meeting?.canManage && <>
            <Text style={ui.subtitle}>Manage invitees</Text>
            {roster.loading && <Text style={copyStyle.text}>Loading conversation members…</Text>}
            {!!roster.error && <StatusNotice tone="error" action={<Action title="Retry members" onPress={roster.retry} />}>{roster.error}</StatusNotice>}
            {roster.members.map((member) => <Action key={member.userId} title={labels.get(member.userId) ?? "Member"} selected={form.inviteeIds.includes(member.userId)} onPress={() => set({ inviteeIds: form.inviteeIds.includes(member.userId) ? form.inviteeIds.filter((id) => id !== member.userId) : [...form.inviteeIds, member.userId] })} />)}
            {former.map((i) => <Action key={i.userId} title={labels.get(i.userId) ?? "Former room member"} selected={form.inviteeIds.includes(i.userId)} onPress={() => set({ inviteeIds: form.inviteeIds.filter((id) => id !== i.userId) })} />)}
            <Text style={copyStyle.text}>Changing invitations affects scheduled meeting access. Conversation membership is managed separately.</Text>
            <Text style={ui.subtitle}>Transfer organizer</Text>
            {roster.members.filter((member) => meeting.invitees.some((i) => i.role === "attendee" && i.userId === member.userId)).map((member) => <Action key={member.userId} title={`Transfer to ${labels.get(member.userId) ?? "member"}`} disabled={busy} onPress={() => setTransferTo(member.userId)} />)}
            {!!transferTo && <><Text style={copyStyle.text}>{`Transfer ownership to ${labels.get(transferTo) ?? "the selected member"}? The new organizer will manage future invitations.`}</Text><Action title="Confirm organizer transfer" disabled={busy} onPress={() => void transferOrganizer()} /><Action title="Keep current organizer" onPress={() => setTransferTo("")} /></>}
          </>}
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
  const [opened] = useState(() => ({
    date: occurrence.localStart.slice(0, 10),
    time: occurrence.localStart.slice(11, 16),
    duration: String(Math.round((Date.parse(occurrence.endAt) - Date.parse(occurrence.startAt)) / 60000)),
  }));
  const [date, setDate] = useState(opened.date);
  const [time, setTime] = useState(opened.time);
  const [duration, setDuration] = useState(opened.duration);
  const sent = useUnsavedForm(date !== opened.date || time !== opened.time || duration !== opened.duration);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = resolveWallTime(`${date}T${time}`, occurrence.timeZone);
  async function submit() {
    const issue = !preview ? "Choose a valid date and time." : meetingDurationProblem(duration);
    if (issue) {
      setProblem({ text: issue, refresh: false });
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await client.request(
        meetingPaths.occurrence(company, occurrence.meetingId, occurrence.id),
        "PATCH",
        occurrenceMoveRequest(occurrence, date, time, Number(duration)),
      );
      sent();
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
      <MeetingStart date={date} time={time} timeZone={occurrence.timeZone}
        onChange={(value) => { setDate(value.date); setTime(value.time); }} />
      <MeetingNumber label="Duration (minutes)" value={duration} onChange={setDuration} />
      <MeetingPreview local={`${date}T${time}`} timeZone={occurrence.timeZone} zone={deviceTimeZone(occurrence.timeZone)} />
      <ProblemNotice problem={problem} onRefresh={onSaved} />
      <Action primary busy={busy} disabled={busy} title="Move" onPress={() => void submit()} />
    </Sheet>
  );
}

function InviteePicker({ members, selected, onChange, disabled, invited, existing = 0, capacity, ready = true }: {
  members: Member[];
  invited?: ReadonlySet<string>;
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
  existing?: number;
  capacity?: number;
  ready?: boolean;
}) {
  const { work } = useWorkspace();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const labels = useMemo(() => {
    const people = new Map((work?.people ?? []).map((p) => [p.id, p]));
    return meetingPersonLabels(members.map(({ userId, displayName }) => {
      const person = people.get(userId);
      return { id: userId, name: displayName || person?.name || "Member", employeeId: person?.employeeId };
    }));
  }, [members, work?.people]);
  const query = search.trim().toLocaleLowerCase();
  // Keep a person's distinguishing ID even if their namesake was already invited.
  const candidates = Array.from(labels).filter(([id]) => !invited?.has(id));
  const results = candidates.filter(([, label]) => label.toLocaleLowerCase().includes(query));
  const pageSize = 10;
  const current = Math.min(page, Math.max(0, Math.ceil(results.length / pageSize) - 1));
  const start = current * pageSize;
  const remaining = Math.max(0, 100 - existing - selected.length);
  return (
    <>
      {ready && <>
        <Text style={copyStyle.text} accessibilityLiveRegion="polite">
          {`${selected.length} selected · ${remaining} of 100 invitations remaining`}
        </Text>
        <Text style={copyStyle.text}>
          {capacity ? `${capacity} meeting seats, including the organizer and guests.${existing + selected.length + 1 > capacity ? " Some invited people may need to wait for a seat." : ""}`
            : "The live room has a separate seat limit that includes the organizer and guests."}
        </Text>
      </>}
      {candidates.length > 0 && <>
        <Text style={ui.subtitle}>Search conversation members</Text>
        <TextInput style={ui.input} accessibilityLabel="Search conversation members" value={search} editable={!disabled}
          autoCorrect={false} onChangeText={(text) => { setSearch(text); setPage(0); }} />
        {!results.length && <Text style={copyStyle.text}>No matching members.</Text>}
        {results.slice(start, start + pageSize).map(([id, label]) => {
          const checked = selected.includes(id);
          return <Action key={id} title={label} selected={checked} disabled={disabled || (!checked && !remaining)}
            onPress={() => onChange(checked ? selected.filter((x) => x !== id) : [...selected, id])} />;
        })}
        {results.length > pageSize && <Box style={ui.row}>
          <Action title="Previous members" disabled={disabled || current === 0} onPress={() => setPage(current - 1)} />
          <Action title="More members" disabled={disabled || start + pageSize >= results.length} onPress={() => setPage(current + 1)} />
        </Box>}
      </>}
    </>
  );
}

interface InviteProps {
  meetingId: string;
  conversationId: string;
  capacity?: number;
  onClose: () => void;
  onSaved: () => void;
}

/** Never carry a selection across companies, accounts or meetings. */
export function InviteSheet(props: InviteProps) {
  const w = useWorkspace();
  const scope = [w.company, w.session?.user.id, props.meetingId, props.conversationId];
  return <InviteEditor key={JSON.stringify(scope)} {...props} company={w.company} />;
}

function InviteEditor({ company, meetingId, conversationId, capacity, onClose, onSaved }: InviteProps & { company: string }) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [retry, setRetry] = useState(0);
  const [chosen, setChosen] = useState<string[]>([]);
  const sent = useUnsavedForm(chosen.length > 0);
  const [refused, setRefused] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const errorRef = useRef<ComponentRef<typeof Box>>(null);
  const roster = useRoomMembers(company, conversationId, "");
  useEffect(() => {
    let current = true;
    void client.request<unknown>(meetingPaths.one(company, meetingId)).then((raw) => {
      const next = parseMeeting(raw);
      if (!next || next.id !== meetingId || next.conversationId !== conversationId)
        throw new Error("This meeting is no longer available.");
      if (current) setMeeting(next);
    }).catch((e) => {
      if (!current) return;
      setProblem(readProblemOf(e, "The meeting could not be loaded."));
      if (!isRefused(e)) return;
      setRefused(true);
      setMeeting(null);
      setChosen([]);
    });
    return () => { current = false; };
  }, [company, meetingId, conversationId, retry]);
  useEffect(() => {
    if (!problem || !errorRef.current) return;
    errorRef.current.focus();
    AccessibilityInfo.sendAccessibilityEvent?.(errorRef.current, "focus");
  }, [problem]);

  function refresh() {
    if (meeting) roster.retry();
    setMeeting(null);
    setProblem(null);
    setRefused(false);
    setRetry((n) => n + 1);
  }
  const invited = new Set(meeting?.invitees.map((i) => i.userId));
  if (meeting?.organizerId) invited.add(meeting.organizerId);
  const existing = meeting?.invitees.filter((i) => i.role === "attendee").length ?? 0;
  const candidates = roster.members.filter((m) => !invited.has(m.userId));
  const ready = !!meeting && !roster.loading && !roster.error;
  const allowed = meeting?.canManage && meeting.state === "scheduled";
  const eligible = chosen.filter((id) => candidates.some((member) => member.userId === id));
  const outdated = ready && eligible.length !== chosen.length;
  const disabled = busy || !ready || !allowed || !!problem?.refresh;
  const canSend = !disabled && !outdated && chosen.length > 0 && existing + chosen.length <= 100;

  async function submit() {
    if (!meeting || !canSend || pending.current) return;
    pending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await client.request(meetingPaths.invite(company, meeting.id), "POST", { expectedVersion: meeting.version, inviteeIds: chosen });
      sent();
      onSaved();
    } catch (e) {
      const issue = problemOf(e, "People could not be invited. Retry.");
      if (e instanceof NativeApiError && e.status === 403) issue.refresh = true;
      setProblem(issue);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Sheet title="Invite people" onClose={onClose} busy={busy}>
      <Text style={copyStyle.text}>Only members of the meeting&apos;s conversation can be invited.</Text>
      {!meeting && !problem && <Text style={ui.subtitle} accessibilityRole="progressbar">Loading meeting details…</Text>}
      {meeting && !allowed && <StatusNotice tone="error">{meeting.state === "cancelled"
        ? "This meeting was cancelled." : "Only the current organizer can invite people."}</StatusNotice>}
      {!refused && (!meeting || allowed) && <>
        {roster.loading && <Text style={copyStyle.text}>Loading conversation members…</Text>}
        {!!roster.error && <StatusNotice tone="error" action={<Action title="Retry members" onPress={roster.retry} />}>{roster.error}</StatusNotice>}
        {ready && !candidates.length && <Text style={copyStyle.text}>Everyone in this conversation is invited.</Text>}
        <InviteePicker members={roster.members} invited={invited} selected={chosen} onChange={setChosen} ready={ready}
          disabled={disabled} existing={existing} capacity={capacity ?? meeting?.capacity} />
        {outdated && <StatusNotice tone="error" action={<Action title="Remove unavailable selections" onPress={() => setChosen(eligible)} />}>
          Some selections are already invited or no longer in the conversation.
        </StatusNotice>}
        {existing + chosen.length > 100 && <StatusNotice tone="error">Deselect people to stay within the 100-invitee limit.</StatusNotice>}
      </>}
      {problem && <>
        <Box ref={errorRef} accessible focusable accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Text style={ui.error}>{problem.text}</Text>
        </Box>
        {(!meeting || problem.refresh) && <Action title={meeting ? "Refresh" : "Retry meeting"} onPress={refresh} />}
      </>}
      <Action primary busy={busy} disabled={!canSend} title="Send invitations" onPress={() => void submit()} />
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
  initialPanel,
}: {
  meetingId: string;
  occurrenceId: string;
  fallbackZone?: string;
  now?: () => number;
  initialPanel?: "join" | "lobby";
}) {
  const w = useWorkspace();
  const company = w.company;
  const zone = deviceTimeZone(fallbackZone);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [joining, setJoining] = useState(false);
  const [lobby, setLobby] = useState(false);
  const requestedPanel = useRef(initialPanel);
  const [clock, setClock] = useState(0);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setProblem(null);
    try {
      const next = parseMeeting(await client.request<unknown>(`${meetingPaths.one(company, meetingId)}?${new URLSearchParams({ timeZone: zone })}`));
      if (current !== generation.current) return;
      if (!next) throw new Error("This meeting is no longer available.");
      setMeeting(next);
    } catch (e) {
      if (current === generation.current) {
        setProblem(readProblemOf(e, "This meeting is no longer available."));
        setMeeting(null);
        if (isRefused(e)) {
          setJoining(false);
          setLobby(false);
        }
      }
    }
  }, [company, meetingId, zone]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => { clearInterval(timer); generation.current++; };
  }, [load]);
  const occurrence = meeting?.occurrences.find((o) => o.id === occurrenceId);
  useEffect(() => {
    if (!meeting?.conversationId || w.foreground === false) return;
    const lease = acquireRealtime(company);
    const stop = lease?.connection.subscribe(meeting.conversationId, (hint) => {
      if (hint.kind === "refetch_required" || (hint.kind === "changed" && hint.eventKind === "meeting_updated")) void load();
    });
    return () => { stop?.(); lease?.release(); };
  }, [company, meeting?.conversationId, w.foreground, load]);
  const time = now();
  const status = occurrence && occurrenceStatus({ ...occurrence, meetingState: meeting?.state }, time);
  const cancelled = !occurrence || status === "cancelled";
  const ended = status === "ended";
  const open = !!occurrence && !cancelled && !ended && canJoinNow(occurrence, time);
  const boundary = occurrence && nextMeetingBoundary(occurrence, time);
  useEffect(() => {
    if (boundary == null) return;
    const timer = setTimeout(() => { setClock((n) => n + 1); void load(); }, Math.min(Math.max(1, boundary - time + 1), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [boundary, clock, load, time]);
  useEffect(() => {
    if (!meeting || !occurrence || !requestedPanel.current) return;
    if (requestedPanel.current === "lobby" && !cancelled && !ended) setLobby(true);
    else if (requestedPanel.current === "join" && open && meeting.canJoin) setJoining(true);
    requestedPanel.current = undefined;
  }, [meeting, occurrence, cancelled, ended, open]);
  return (
    <Surface>
      <SectionHeading title={meeting?.title ?? "Meeting"} description="Meeting reminder" />
      {meeting && occurrence && <Text style={copyStyle.text}>{`${occurrenceLabel(occurrence, zone)} · ${zone}`}</Text>}
      {meeting && cancelled && <StatusNotice>This meeting was cancelled or moved.</StatusNotice>}
      {meeting && ended && <StatusNotice>This meeting has ended.</StatusNotice>}
      <ProblemNotice problem={problem} onRefresh={() => void load()} />
      {meeting && open && meeting.canJoin && <Action primary title="Join" onPress={() => setJoining(true)} />}
      {meeting && occurrence && !cancelled && !ended && !open && (
        <Text style={copyStyle.text}>You can join from 15 minutes before the start until the end.</Text>
      )}
      {meeting && <Action title="Open conversation" onPress={() => {
        w.select?.(meeting.conversationId);
        router.push({ pathname: "/chat/[id]", params: { id: meeting.conversationId, company } });
      }} />}
      {joining && meeting && occurrence && open && <MeetingPrejoinSheet
        company={company}
        meetingId={meetingId}
        occurrenceId={occurrenceId}
        conversationId={meeting.conversationId}
        title={meeting.title}
        roomKind={occurrence.callKind ?? meeting.callKind}
        onClose={() => setJoining(false)}
        onJoined={(room) => { setJoining(false); w.select?.(room); void load(); }}
      />}
      {lobby && meeting && occurrence && !cancelled && !ended && <MeetingLobbySheet
        company={company}
        meetingId={meetingId}
        occurrenceId={occurrenceId}
        title={meeting.title}
        names={(id) => w.work?.people?.find((person) => person.id === id)?.name ?? "Company member"}
        onClose={() => setLobby(false)}
      />}
    </Surface>
  );
}

export function ScheduleMeetingSheet({
  zone,
  date,
  capacity,
  onClose,
  onScheduled,
}: {
  zone: string;
  date: string;
  capacity?: number;
  onClose: () => void;
  onScheduled: (conversationId: string, callId: string | undefined, meeting: Meeting) => void;
}) {
  const w = useWorkspace();
  const company = w.company;
  const userId = w.session?.user.id ?? "";
  const draftKey = meetingDraftKey({ companyId: company, userId });
  const [form, setForm] = useState<MeetingForm>(() => recallMeetingDraft(draftKey) ?? emptyMeetingForm(zone, date));
  const [restored, setRestored] = useState(() => !!recallMeetingDraft(draftKey));
  const [initial, setInitial] = useState(form);
  const sent = useUnsavedForm(restored || JSON.stringify(form) !== JSON.stringify(initial));
  const [rooms, setRooms] = useState<MeetingRoom[] | null>(null);
  const [roomError, setRoomError] = useState(false);
  const [roomRetry, setRoomRetry] = useState(0);
  const [pendingRoom, setPendingRoom] = useState("");
  const labels = useMemo(() => meetingRoomLabels(rooms ?? [], w.work?.people), [rooms, w.work?.people]);
  const roster = useRoomMembers(company, form.conversationId, userId);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<MeetingForm>) => setForm((f) => ({ ...f, ...patch }));
  useEffect(() => {
    let current = true;
    setRoomError(false);
    setRooms(null);
    void client.request<{ conversations?: MeetingRoom[] }>(`/companies/${encodeURIComponent(company)}/conversations`)
      .then(({ conversations }) => {
        if (!Array.isArray(conversations)) throw new Error("Invalid conversation list.");
        if (current) setRooms(conversations.filter((r) => r && typeof r.id === "string" && r.id));
      })
      .catch(() => { if (current) setRoomError(true); });
    return () => { current = false; };
  }, [company, roomRetry]);
  function switchRoom(id: string) {
    setPendingRoom("");
    set({ conversationId: id, inviteeIds: [] });
  }
  const eligible = form.inviteeIds.filter((id) => roster.members.some((m) => m.userId === id));
  const unavailable = !roster.error && !roster.loading && eligible.length !== form.inviteeIds.length;
  const disabled = busy || !!pendingRoom || !labels.has(form.conversationId) || roster.loading || !!roster.error || unavailable;
  async function submit() {
    if (disabled) return;
    const issue = meetingScheduleProblem(form);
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
      if (!meeting) throw new Error("The meeting could not be confirmed. Retry; your request will be reused.");
      forgetMeetingDraft(draftKey);
      sent();
      onScheduled(meeting.conversationId, meeting.callId, meeting);
      onClose();
    } catch (e) {
      setProblem(errorText(e, "The meeting could not be scheduled. Retry; it will not be created twice."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title="Schedule meeting" onClose={() => {
      if (busy) return;
      if (restored || JSON.stringify(form) !== JSON.stringify(initial)) meetingRetryKey(draftKey, form, randomUUID);
      onClose();
    }} busy={busy}>
      {restored && <StatusNotice action={<Action title="Discard draft" onPress={() => {
        forgetMeetingDraft(draftKey);
        const fresh = emptyMeetingForm(zone, date);
        setInitial(fresh);
        setForm(fresh);
        setRestored(false);
        setPendingRoom("");
        setProblem("");
      }} />}>Your saved meeting draft has been restored.</StatusNotice>}
      <Text style={ui.subtitle}>Conversation</Text>
      {roomError ? <StatusNotice tone="error" action={<Action title="Retry conversations" onPress={() => setRoomRetry((n) => n + 1)} />}>
        Conversations could not be loaded.
      </StatusNotice> : !rooms ? <Text style={copyStyle.text} accessibilityRole="progressbar">Loading conversations…</Text>
        : rooms.length === 0 ? <Text style={copyStyle.text}>Start a conversation in Connect to schedule a meeting.</Text>
        : form.conversationId && !labels.has(form.conversationId) && <StatusNotice tone="error">This conversation is no longer available. Choose another.</StatusNotice>}
      <Box style={ui.row}>
        {Array.from(labels, ([id, label]) => (
          <Action key={id} title={label} selected={form.conversationId === id} disabled={busy}
            onPress={() => {
              if (form.conversationId === id) return;
              if (form.inviteeIds.length) setPendingRoom(id);
              else switchRoom(id);
            }} />
        ))}
      </Box>
      {!!pendingRoom && <StatusNotice action={<Box style={ui.row}>
        <Action title="Change conversation" onPress={() => switchRoom(pendingRoom)} />
        <Action title="Keep current conversation" onPress={() => setPendingRoom("")} />
      </Box>}>
        {`Changing to ${labels.get(pendingRoom)} will clear ${form.inviteeIds.length} selected invitee${form.inviteeIds.length === 1 ? "" : "s"}.`}
      </StatusNotice>}
      <Text style={ui.subtitle}>Title</Text>
      <TextInput style={ui.input} accessibilityLabel="Title" placeholder="Title" value={form.title} onChangeText={(title: string) => set({ title })} />
      <Text style={ui.subtitle}>Description (optional)</Text>
      <TextInput style={ui.input} accessibilityLabel="Description" placeholder="Meeting description" value={form.description} multiline onChangeText={(description: string) => set({ description })} />
      <Box style={ui.row}><Action title="Video meeting" selected={form.callKind === "video"} onPress={() => set({ callKind: "video" })} /><Action title="Audio meeting" selected={form.callKind === "audio"} onPress={() => set({ callKind: "audio" })} /></Box>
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
      {roster.loading && <Text style={copyStyle.text}>Loading conversation members…</Text>}
      {!!roster.error && <StatusNotice tone="error" action={<Action title="Retry members" onPress={roster.retry} />}>{roster.error}</StatusNotice>}
      {unavailable && <StatusNotice tone="error" action={<Action title="Remove unavailable invitees" onPress={() => set({ inviteeIds: eligible })} />}>
        Some selected invitees are no longer members of this conversation.
      </StatusNotice>}
      {labels.has(form.conversationId) && !roster.error && !roster.loading && <>
        <Text style={ui.subtitle}>Invite</Text>
        <InviteePicker key={form.conversationId} members={roster.members} selected={form.inviteeIds}
          onChange={(inviteeIds) => set({ inviteeIds })} disabled={busy || !!pendingRoom} capacity={capacity} />
      </>}
      <Text style={copyStyle.text}>Invitations and updates appear in Workspace. Calendar files are snapshots.</Text>
      {!!problem && <StatusNotice tone="error">{problem}</StatusNotice>}
      <Action primary busy={busy} disabled={disabled} title={form.kind === "instant" ? "Start meeting" : "Schedule"} onPress={() => void submit()} />
    </Sheet>
  );
}
