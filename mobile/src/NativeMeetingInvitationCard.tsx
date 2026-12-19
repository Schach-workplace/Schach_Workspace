import { useCallback, useEffect, useRef, useState } from "react";
import { router } from "expo-router";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { client } from "./client";
import { acquireRealtime } from "./realtime";
import {
  canJoinNow, meetingPaths, nextMeetingBoundary, occurrenceLabel,
  occurrenceStatus, parseOccurrence, type MeetingOccurrence,
} from "../../shared/communication/meetings";

export default function NativeMeetingInvitationCard({ company, conversation, message, foreground }: {
  company: string;
  conversation: string;
  message: string;
  foreground: boolean;
}) {
  const path = meetingPaths.invitation(company, conversation, message);
  const [snapshot, setSnapshot] = useState<{ path: string; meeting: MeetingOccurrence | null; error: string; at: number } | null>(null);
  const [busyPath, setBusyPath] = useState("");
  const fresh = foreground && snapshot?.path === path ? snapshot : null;
  const meeting = fresh?.meeting ?? null;
  const error = fresh?.error ?? "";
  const busy = busyPath === path;
  const now = fresh?.at ?? 0;
  const opening = useRef(false);
  const generation = useRef(0);
  const load = useCallback((open = false) => {
    if (!foreground || opening.current) return;
    opening.current = open;
    const current = ++generation.current;
    void Promise.resolve().then(() => client.request<unknown>(path)).then((raw) => {
      const occurrence = parseOccurrence(raw);
      if (current !== generation.current) return;
      if (!occurrence) throw new Error("This meeting invitation is no longer available.");
      setSnapshot({ path, meeting: occurrence, error: "", at: Date.now() });
      if (open) router.push({
        pathname: "/meeting/[id]",
        params: {
          id: occurrence.meetingId, occurrence: occurrence.id, company,
          ...(occurrence.canJoin !== false && canJoinNow(occurrence) ? { panel: "join" } : {}),
        },
      });
    }).catch(() => {
      if (current === generation.current) {
        setSnapshot({ path, meeting: null, error: "Could not open this meeting invitation. Retry.", at: Date.now() });
      }
    }).finally(() => {
      if (current === generation.current) {
        opening.current = false;
        setBusyPath("");
      }
    });
  }, [company, path, foreground]);
  useEffect(() => {
    opening.current = false;
    void load();
    return () => { generation.current++; };
  }, [load]);
  useEffect(() => {
    if (!foreground || !meeting) return;
    const source = acquireRealtime(company);
    const release = source?.connection.subscribe(meeting.conversationId, (hint) => {
      if (hint.kind === "refetch_required" || (hint.kind === "changed" && hint.eventKind === "meeting_updated")) void load();
    });
    const next = nextMeetingBoundary(meeting, Date.now());
    const start = Date.parse(meeting.startAt);
    const boundary = next == null ? null : start > Date.now() ? Math.min(start, next) : next;
    const timer = boundary == null ? undefined : setTimeout(() => void load(), Math.min(Math.max(1, boundary - Date.now() + 1), 2_147_483_647));
    return () => { release?.(); source?.release(); if (timer) clearTimeout(timer); };
  }, [company, foreground, meeting, load]);
  const status = meeting && occurrenceStatus(meeting, now);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || meeting?.timeZone || "UTC";
  return (
    <Box accessibilityLabel="Meeting invitation">
      <Text style={ui.subtitle}>Meeting invitation</Text>
      {meeting && <>
        <Text style={ui.title}>{meeting.title ?? "Meeting"}</Text>
        <Text style={ui.metadata}>{occurrenceLabel(meeting, zone)}</Text>
        <Text style={ui.metadata}>{status === "cancelled" ? "Cancelled" : status === "ended" ? "Ended" : Date.parse(meeting.startAt) <= now ? "In progress" : "Scheduled"}</Text>
        <Action title={meeting.canJoin !== false && canJoinNow(meeting, now) ? "Join meeting" : "View meeting"} disabled={busy} onPress={() => { setBusyPath(path); void load(true); }} />
      </>}
      {!!error && <StatusNotice tone="error" action={<Action title="Retry invitation" onPress={() => void load()} />}>{error}</StatusNotice>}
      {!meeting && !error && <Text style={ui.subtitle}>Loading meeting invitation…</Text>}
    </Box>
  );
}
