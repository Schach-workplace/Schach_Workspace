// M9-T05.4: the card of a meeting invitation in a chat (G-MEET-C34). The chat gives the frame around it. The server
// says what this person may see: when the card comes, when the meeting changes, and again on the tap.
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  canJoinNow,
  meetingPaths,
  nextMeetingBoundary,
  occurrenceStatus,
  parseOccurrence,
  type MeetingOccurrence,
} from "../../../../shared/communication/meetings";
import { client } from "../../client";
import { acquireRealtime } from "../../realtime";
import { Button } from "../../ui/Button";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { border, color, radius, space, text } from "../../ui/theme";
import { spanWords } from "./meetingTimes";
import { deviceTimeZone } from "./useMeetingCalendar";

const LONGEST_TIMER_MS = 2_147_483_647;

export type MeetingInviteCardProps = {
  company: string;
  conversation: string;
  message: string;
  foreground: boolean; // false: the app is in the background and shows nothing private
};

type Answer = { path: string; meeting: MeetingOccurrence | null; failed: boolean; at: number };

export function MeetingInviteCard({ company, conversation, message, foreground }: MeetingInviteCardProps) {
  const path = meetingPaths.invitation(company, conversation, message);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [opening, setOpening] = useState("");
  const running = useRef(false); // a tap is on its way: no other reading may take its place
  const generation = useRef({ id: 0 });

  const load = useCallback(
    (open = false) => {
      if (!foreground || running.current) return;
      running.current = open;
      const current = ++generation.current.id;
      const live = () => current === generation.current.id;
      void Promise.resolve()
        .then(() => client.request<unknown>(path))
        .then((raw) => {
          if (!live()) return;
          const meeting = parseOccurrence(raw);
          if (!meeting) throw new Error("This meeting invitation is no longer available.");
          setAnswer({ path, meeting, failed: false, at: Date.now() });
          if (!open) return;
          const join = meeting.canJoin !== false && canJoinNow(meeting);
          router.push({
            pathname: "/meeting/[id]",
            params: { id: meeting.meetingId, occurrence: meeting.id, company, ...(join ? { panel: "join" } : {}) },
          });
        })
        .catch(() => {
          if (live()) setAnswer({ path, meeting: null, failed: true, at: Date.now() });
        })
        .finally(() => {
          if (!live()) return;
          running.current = false;
          setOpening("");
        });
    },
    [company, path, foreground],
  );
  useEffect(() => {
    const cycle = generation.current;
    running.current = false;
    load();
    return () => {
      cycle.id++;
    };
  }, [load]);

  const fresh = foreground && answer?.path === path ? answer : null;
  const meeting = fresh?.meeting ?? null;
  useEffect(() => {
    if (!foreground || !meeting) return;
    const lease = acquireRealtime(company);
    const stop = lease?.connection.subscribe(meeting.conversationId, (hint) => {
      if (hint.kind === "refetch_required" || (hint.kind === "changed" && hint.eventKind === "meeting_updated")) load();
    });
    // The word and the button change by themselves: 15 minutes before, at the start and at the end
    const now = Date.now();
    const next = [nextMeetingBoundary(meeting, now), Date.parse(meeting.startAt)].filter(
      (at): at is number => at !== null && at > now,
    );
    const timer = next.length
      ? setTimeout(() => load(), Math.min(Math.min(...next) - now + 1, LONGEST_TIMER_MS))
      : undefined;
    return () => {
      stop?.();
      lease?.release();
      clearTimeout(timer);
    };
  }, [company, foreground, meeting, load]);

  if (fresh?.failed)
    return (
      <Notice
        kind="red"
        text="Could not open this meeting invitation."
        action={{ label: "Try again", spokenLabel: "Try again to load the invitation", onPress: () => load() }}
      />
    );
  if (!fresh || !meeting)
    return (
      <View style={styles.card}>
        <Text style={styles.second}>Loading the meeting</Text>
      </View>
    );
  const status = occurrenceStatus(meeting, fresh.at);
  const state =
    status === "cancelled"
      ? "Cancelled"
      : status === "ended"
        ? "Ended"
        : Date.parse(meeting.startAt) <= fresh.at
          ? "In progress"
          : "Scheduled";
  const join = meeting.canJoin !== false && canJoinNow(meeting, fresh.at);
  const title = meeting.title ?? "Meeting";
  const when = spanWords(meeting, deviceTimeZone(meeting.timeZone), fresh.at);
  return (
    <View style={styles.card} testID="meeting-card">
      <View accessible accessibilityLabel={`Meeting invitation, ${title}, ${when}, ${state}`} style={styles.facts}>
        <IconBox icon={icons.meetings} />
        <View style={styles.words}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.second}>{when}</Text>
          <Text style={styles.state}>{state}</Text>
        </View>
      </View>
      <Button
        kind={join ? "dark" : "line"}
        label={join ? "Join" : "Open"}
        spokenLabel={`${join ? "Join" : "Open"} ${title}`}
        busy={opening === path}
        busyLabel="Opening…"
        style={styles.button}
        testID={join ? "meeting-card-join" : "meeting-card-open"}
        onPress={() => {
          setOpening(path);
          load(true);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    maxWidth: "100%",
    marginTop: space.xs,
    padding: space.md,
    borderWidth: border.line,
    borderColor: color.line,
    borderRadius: radius.field,
    backgroundColor: color.card,
    gap: space.near,
  },
  facts: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  words: { flexShrink: 1, minWidth: 0, gap: space.xxs },
  title: { ...text.rowTitle, color: color.ink },
  second: { ...text.meta, color: color.sub },
  state: { ...text.metaStrong, color: color.ink },
  button: { alignSelf: "flex-end" },
});
