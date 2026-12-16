// T036 on mobile: meetings in the existing calendar screen. The server
// expands every series and resolves every occurrence to UTC; this section
// shows them in the device's own zone, answers for the signed-in person only,
// joins through the T038 prejoin and lobby (MeetingPrejoinSheet) and POST
// /meetings/{id}/start (the server's T028 seam) and then opens the meeting's
// conversation, and shares the server's .ics file.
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
import MeetingLobbySheet from "./MeetingLobbySheet";
import MeetingPrejoinSheet from "./MeetingPrejoinSheet";
import type { PrejoinDevices } from "../../shared/communication/meetingLobby";
import { copy as copyStyle } from "./copy";
import {
  MEETING_REMINDER_CHOICES,
  MEETING_WEEKDAYS,
  canJoinNow,
  emptyMeetingForm,
  forgetMeetingDraft,
  meetingDraftKey,
  meetingErrorText,
  meetingFormProblem,
  meetingPaths,
  meetingRequest,
  meetingRetryKey,
  occurrenceDate,
  occurrenceLabel,
  parseCalendar,
  parseMeeting,
  reminderLabel,
  resolutionNote,
  resolveWallTime,
  responseLabels,
  wallTimeIn,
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

const responses: MeetingResponse[] = ["accepted", "tentative", "declined"];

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
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [scheduling, setScheduling] = useState(false);
  // T037: the occurrence whose guests (lobby and links) are open.
  const [guestsFor, setGuestsFor] = useState<MeetingOccurrence | null>(null);
  // T038: the occurrence being joined (prejoin and lobby), and the one whose
  // lobby is open.
  const [joining, setJoining] = useState<MeetingOccurrence | null>(null);
  const [lobbyFor, setLobbyFor] = useState<MeetingOccurrence | null>(null);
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
    setNotice("");
    try {
      await run();
      after?.();
    } catch (e) {
      setNotice(errorText(e, "The meeting could not be updated. Retry."));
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
      const day = o.viewerLocalStart?.slice(0, 10) || occurrenceDate(o, zone);
      out.set(day, [...(out.get(day) ?? []), o]);
    }
    return [...out.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [calendar, zone]);
  const name = (id: string) => w.work?.people.find((p) => p.id === id)?.name || "Organizer";
  return (
    <Surface>
      <SectionHeading title="Meetings" description={`Your times · ${zone}`} />
      <Action title="Schedule meeting" onPress={() => setScheduling(true)} />
      {!!error && (
        <StatusNotice tone="error" action={<Action title="Retry meetings" onPress={() => void load()} />}>
          {error}
        </StatusNotice>
      )}
      {!!notice && <StatusNotice tone="error">{notice}</StatusNotice>}
      {calendar && days.length === 0 && <Text style={copyStyle.text}>No meetings in this range.</Text>}
      {days.map(([day, rows]) => (
        <Box key={day} style={copyStyle.stack}>
          <Text style={ui.subtitle}>{day}</Text>
          {rows.map((o) => {
            const cancelled = o.state === "cancelled" || o.meetingState === "cancelled";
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
                    {o.canManage && o.recurring && (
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
  const [members, setMembers] = useState<Member[]>([]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<MeetingForm>) => setForm((f) => ({ ...f, ...patch }));
  useEffect(() => {
    client
      .request<{ conversations?: Room[] }>(`/companies/${encodeURIComponent(company)}/conversations`)
      .then((b) => setRooms((b.conversations ?? []).filter((r) => r && typeof r.id === "string")))
      .catch(() => setProblem("Conversations could not be loaded. Retry."));
  }, [company]);
  useEffect(() => {
    if (!form.conversationId) {
      setMembers([]);
      return;
    }
    client
      .request<{ members?: Member[] }>(
        `/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(form.conversationId)}`,
      )
      .then((b) => setMembers((b.members ?? []).filter((m) => m.userId !== userId && m.active !== false)))
      .catch(() => setMembers([]));
  }, [company, form.conversationId, userId]);
  const preview = form.kind === "instant" ? null : resolveWallTime(`${form.date}T${form.time}`, form.timeZone);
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
  const number = (value: string) => Number(value.replace(/[^0-9]/g, "")) || 0;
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
      {form.kind === "recurring" && (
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
          {form.frequency === "weekly" && (
            <Box style={ui.row}>
              {MEETING_WEEKDAYS.map((d) => (
                <Action
                  key={d}
                  title={d}
                  selected={form.byDay.includes(d)}
                  onPress={() =>
                    set({ byDay: form.byDay.includes(d) ? form.byDay.filter((x) => x !== d) : [...form.byDay, d] })
                  }
                />
              ))}
            </Box>
          )}
          <TextInput
            accessibilityLabel="Number of meetings"
            keyboardType="number-pad"
            value={String(form.count)}
            onChangeText={(v: string) => set({ end: "count", count: number(v) })}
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
