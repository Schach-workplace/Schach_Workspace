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
// M9-T03: the rules live in the hooks of features/meetings. This file only draws.
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo } from "react-native";
import { router } from "expo-router";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import DeadlinePicker from "./DeadlinePicker";
import { DropdownOptions } from "./InlinePicker";
import { useWorkspace } from "./Workspace";
import { HostLinkSheet } from "./features/guests/HostLinkSheet";
import MeetingLiveSheet from "./MeetingLiveSheet";
import MeetingLobbySheet from "./MeetingLobbySheet";
import MeetingPrejoinSheet from "./MeetingPrejoinSheet";
import type { PrejoinDevices } from "../../shared/communication/meetingLobby";
import MeetingModerationSheet from "./MeetingModerationSheet";
import CallRecordings from "./CallRecordings";
import { copy as copyStyle } from "./copy";
import type { MeetingProblem } from "./features/meetings/meetingProblem";
import { useMeeting } from "./features/meetings/useMeeting";
import { useInvitePeople, useMeetingActions, useMoveMeeting } from "./features/meetings/useMeetingActions";
import { deviceTimeZone, useMeetingCalendar as useCalendarOf } from "./features/meetings/useMeetingCalendar";
import { useEditMeeting, useMeetingForm } from "./features/meetings/useMeetingForm";
import { MEETING_INVITE_LIMIT, type RoomMember } from "./features/meetings/useRoomMembers";
import {
  MEETING_REMINDER_CHOICES,
  MEETING_WEEKDAYS,
  canJoinNow,
  canRespondToOccurrence,
  meetingPersonLabels,
  meetingRecurrencePreview,
  occurrenceStatus,
  occurrenceLabel,
  organizerTimeLabel,
  reminderLabel,
  resolutionNote,
  resolveWallTime,
  responseLabels,
  wallTimeIn,
  type Meeting,
  type MeetingForm,
  type MeetingOccurrence,
  type MeetingResponse,
} from "../../shared/communication/meetings";
const MeetingRecap = lazy(() => import("./MeetingRecap"));

function ProblemNotice({ problem, onRefresh }: { problem: MeetingProblem | null; onRefresh: () => void }) {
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
  return useCalendarOf({ company, from, to, fallbackZone, now });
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
  const actions = useMeetingActions({ company, userId: w.session?.user.id, onSettled: () => void load() });
  const { busy, problem: notice, setProblem: setNotice } = actions;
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
                        onPress={() => void actions.answer(o, r, seriesResponse === o.meetingId)}
                      />
                    ))}
                    {canJoinNow(o, now()) && <Action primary title={o.callKind === "audio" ? "Join voice meeting" : "Join"} disabled={!!busy} onPress={() => setJoining(o)} />}
                    {canJoinNow(o, now()) && <Action title="Lobby" disabled={!!busy} onPress={() => setLobbyFor(o)} />}
                    {/* Only the organizer shares links here (G-GUEST-D01). The host of a running meeting does it in the call */}
                    {!ended && o.canManage && <Action title="Guests" disabled={!!busy} onPress={() => setGuestsFor(o)} />}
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
                  onPress={() => void actions.shareFile(o)}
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
          void actions.takeOver(takeoverFor).then((saved) => { if (saved) setTakeoverFor(null); });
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
            void actions.cancel(occurrence, series);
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
        <HostLinkSheet
          company={company}
          meetingId={guestsFor.meetingId}
          occurrenceId={guestsFor.id}
          title={guestsFor.title ?? "Meeting"}
          endAt={guestsFor.endAt}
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
  const {
    meeting, form, set, load, scope, repeatPreview, roster, former, labels, successors,
    toggleInvitee, removeInvitee, transferTo, setTransferTo, transfer, busy, problem, submit,
  } = useEditMeeting({ company: w.company, meetingId, people: w.work?.people, now, onSaved });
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
          <MeetingTimeFields form={form} set={set} zone={zone} repeat={form.kind === "recurring"} repeatPreview={repeatPreview} />
          {meeting?.canManage && <>
            <Text style={ui.subtitle}>Manage invitees</Text>
            {roster.loading && <Text style={copyStyle.text}>Loading conversation members…</Text>}
            {!!roster.error && <StatusNotice tone="error" action={<Action title="Retry members" onPress={roster.retry} />}>{roster.error}</StatusNotice>}
            {roster.members.map((member) => <Action key={member.userId} title={labels.get(member.userId) ?? "Member"} selected={form.inviteeIds.includes(member.userId)} onPress={() => toggleInvitee(member.userId)} />)}
            {former.map((i) => <Action key={i.userId} title={labels.get(i.userId) ?? "Former room member"} selected={form.inviteeIds.includes(i.userId)} onPress={() => removeInvitee(i.userId)} />)}
            <Text style={copyStyle.text}>Changing invitations affects scheduled meeting access. Conversation membership is managed separately.</Text>
            <Text style={ui.subtitle}>Transfer organizer</Text>
            {successors.map((member) => <Action key={member.userId} title={`Transfer to ${labels.get(member.userId) ?? "member"}`} disabled={busy} onPress={() => setTransferTo(member.userId)} />)}
            {!!transferTo && <><Text style={copyStyle.text}>{`Transfer ownership to ${labels.get(transferTo) ?? "the selected member"}? The new organizer will manage future invitations.`}</Text><Action title="Confirm organizer transfer" disabled={busy} onPress={() => void transfer()} /><Action title="Keep current organizer" onPress={() => setTransferTo("")} /></>}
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
  const { company } = useWorkspace();
  const { date, time, duration, set, busy, problem, submit } = useMoveMeeting({ company, occurrence, onSaved });
  return (
    <Sheet title="Move this meeting" onClose={onClose} busy={busy}>
      <Text style={copyStyle.text}>{`Only this meeting moves. Time in ${occurrence.timeZone}.`}</Text>
      <MeetingStart date={date} time={time} timeZone={occurrence.timeZone}
        onChange={set} />
      <MeetingNumber label="Duration (minutes)" value={duration} onChange={(duration) => set({ duration })} />
      <MeetingPreview local={`${date}T${time}`} timeZone={occurrence.timeZone} zone={deviceTimeZone(occurrence.timeZone)} />
      <ProblemNotice problem={problem} onRefresh={onSaved} />
      <Action primary busy={busy} disabled={busy} title="Move" onPress={() => void submit()} />
    </Sheet>
  );
}

function InviteePicker({ members, selected, onChange, disabled, invited, existing = 0, capacity, ready = true }: {
  members: RoomMember[];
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
  const remaining = Math.max(0, MEETING_INVITE_LIMIT - existing - selected.length);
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
  const {
    meeting, roster, invited, existing, candidates, ready, allowed, refused, chosen, setChosen,
    outdated, dropOutdated, tooMany, disabled, canSend, busy, problem, refresh, submit,
  } = useInvitePeople({ company, meetingId, conversationId, onSaved });
  const errorRef = useRef<ComponentRef<typeof Box>>(null);
  useEffect(() => {
    if (!problem || !errorRef.current) return;
    errorRef.current.focus();
    AccessibilityInfo.sendAccessibilityEvent?.(errorRef.current, "focus");
  }, [problem]);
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
        {outdated && <StatusNotice tone="error" action={<Action title="Remove unavailable selections" onPress={dropOutdated} />}>
          Some selections are already invited or no longer in the conversation.
        </StatusNotice>}
        {tooMany && <StatusNotice tone="error">Deselect people to stay within the 100-invitee limit.</StatusNotice>}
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
  const view = useMeeting({ company, meetingId, occurrenceId, fallbackZone, foreground: w.foreground, now });
  const { zone, occurrence, problem, cancelled, ended, open, load } = view;
  // This page shows nothing of a meeting that could not be read again
  const meeting = view.stale ? null : view.meeting;
  const [joining, setJoining] = useState(false);
  const [lobby, setLobby] = useState(false);
  const [requestedPanel, setRequestedPanel] = useState(initialPanel);
  if (view.refused && (joining || lobby)) {
    setJoining(false);
    setLobby(false);
  }
  if (requestedPanel && meeting && occurrence) {
    setRequestedPanel(undefined);
    if (requestedPanel === "lobby" && !cancelled && !ended) setLobby(true);
    else if (requestedPanel === "join" && open && meeting.canJoin) setJoining(true);
  }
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
  const {
    form, set, restored, discard, keep, rooms, roomError, retryRooms, labels, chooseRoom, pendingRoom, confirmRoom,
    keepRoom, roster, unavailable, dropUnavailable, disabled, busy, problem, submit,
  } = useMeetingForm({
    company: w.company,
    userId: w.session?.user.id ?? "",
    people: w.work?.people,
    zone,
    date,
    onScheduled: (meeting) => {
      onScheduled(meeting.conversationId, meeting.callId, meeting);
      onClose();
    },
  });
  return (
    <Sheet title="Schedule meeting" onClose={() => {
      if (busy) return;
      keep();
      onClose();
    }} busy={busy}>
      {restored && <StatusNotice action={<Action title="Discard draft" onPress={discard} />}>Your saved meeting draft has been restored.</StatusNotice>}
      <Text style={ui.subtitle}>Conversation</Text>
      {roomError ? <StatusNotice tone="error" action={<Action title="Retry conversations" onPress={retryRooms} />}>
        Conversations could not be loaded.
      </StatusNotice> : !rooms ? <Text style={copyStyle.text} accessibilityRole="progressbar">Loading conversations…</Text>
        : rooms.length === 0 ? <Text style={copyStyle.text}>Start a conversation in Connect to schedule a meeting.</Text>
        : form.conversationId && !labels.has(form.conversationId) && <StatusNotice tone="error">This conversation is no longer available. Choose another.</StatusNotice>}
      <Box style={ui.row}>
        {Array.from(labels, ([id, label]) => (
          <Action key={id} title={label} selected={form.conversationId === id} disabled={busy}
            onPress={() => chooseRoom(id)} />
        ))}
      </Box>
      {!!pendingRoom && <StatusNotice action={<Box style={ui.row}>
        <Action title="Change conversation" onPress={confirmRoom} />
        <Action title="Keep current conversation" onPress={keepRoom} />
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
      {unavailable && <StatusNotice tone="error" action={<Action title="Remove unavailable invitees" onPress={dropUnavailable} />}>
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
