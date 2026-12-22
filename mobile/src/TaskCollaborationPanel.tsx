import { useEffect, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import { useRamInput } from "./ramInput";
import { companyDate, formatWorkDate } from "./workDates";
import {
  DEFAULT_NUDGE,
  taskCollaborationRights,
  timeEntryBody,
  type CollaborationTask,
} from "./taskCollaboration";
import { copy as copyStyle } from "./copy";
import { Surface, StatusNotice, mobileUI } from "./MobileUI";
import { useActionNotice, useFeedback } from "./feedback";
import { colors, space } from "./mobileTheme";
import type { TaskPerson } from "./TaskFacts";
import type { WorkTask } from "./Workspace";
import type { TaskSection } from "../../shared/workspaceNavigation";
export interface CollaborationDetail extends CollaborationTask {
  id: string;
  comments?: {
    id: string;
    body: string;
    userId?: string;
    createdAt?: string;
  }[];
  actualHours?: number;
  timeEntries?: WorkTask["timeEntries"];
}
/**
 * Task conversation, time logging and owner nudges. Request bodies match the
 * web TaskDrawer exactly (no retry keys: these endpoints are not idempotent on
 * the web either), so a single in-flight guard prevents duplicate posts.
 */
export default function TaskCollaboration({
  task,
  evidencePeople = [],
  section = "all",
  timeRequest = 0,
  onChanged,
}: {
  task: CollaborationDetail;
  evidencePeople?: TaskPerson[];
  section?: TaskSection | "all";
  timeRequest?: number;
  onChanged: () => Promise<void>;
}) {
  const w = useWorkspace();
  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const form = "$task-collab:" + task.id;
  const [comment, setComment] = useRamInput(form, "comment", "");
  const [nudge, setNudge] = useRamInput(form, "nudge", "");
  const [hours, setHours] = useRamInput(form, "hours", "1");
  const [timeDate, setTimeDate] = useRamInput(form, "timeDate", () =>
    companyDate(new Date(), zone),
  );
  const [timeNote, setTimeNote] = useRamInput(form, "timeNote", "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useActionNotice();
  const feedback = useFeedback();
  const [expanded, setExpanded] = useState<"update" | "time" | null>(null);
  const [handledRequest, setHandledRequest] = useState(0);
  if (timeRequest !== handledRequest) {
    setHandledRequest(timeRequest);
    if (section === "evidence") setExpanded("time");
  }
  const [showTimeEntries, setShowTimeEntries] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  if (!w.work || section === "details") return null;
  const showActivity = section !== "evidence";
  const showTime = section !== "activity";
  const rights = taskCollaborationRights(
    { me: w.work.me, people: w.work.people },
    task,
  );
  const company = w.company;
  const root = `/companies/${company}/tasks/${task.id}`;
  function perform(
    path: string,
    body: unknown,
    done: () => void,
    message: string,
  ) {
    if (pending.current) return;
    pending.current = true;
    const generation = client.generation;
    const current = () =>
      alive.current &&
      client.generation === generation &&
      w.company === company;
    setBusy(true);
    setError("");
    setNotice("");
    void (async () => {
      await client.request(root + path, "POST", body);
      if (!current()) return;
      done();
      setNotice(message);
      await onChanged();
    })()
      .catch((e) => {
        if (current()) {
          const failure =
            e instanceof Error
              ? e.message
              : "The change could not be saved. Please try again.";
          setError(failure);
          feedback(failure, "error");
        }
      })
      .finally(() => {
        pending.current = false;
        if (alive.current) setBusy(false);
      });
  }
  const person = (id?: string) =>
    w.work?.people.find((p) => p.id === id)?.name ||
    evidencePeople.find((p) => p.id === id)?.name ||
    "Unknown person";
  const comments = task.comments ?? [];
  const timeEntries = task.timeEntries ?? [];
  return (
    <Box style={copyStyle.stack}>
      {showActivity && (
        <Surface>
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
            Comments
          </Text>
          {comments.length === 0 && (
            <Text style={ui.subtitle}>
              No comments yet. Share an update or ask a question.
            </Text>
          )}
          {comments.map((c) => (
            <Box key={c.id} style={styles.comment}>
              <Text style={mobileUI.filterLabel}>
                {person(c.userId)}
                {c.createdAt ? " · " + formatWorkDate(c.createdAt, zone) : ""}
              </Text>
              <Text style={copyStyle.text}>{c.body}</Text>
            </Box>
          ))}
          {rights.comment && (
            <>
              <Text accessible={false} style={mobileUI.filterLabel}>
                Write a comment
              </Text>
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel="Write a comment"
                placeholder="Share an update or ask a question"
                multiline
                textAlignVertical="top"
                editable={!busy}
                maxLength={10000}
                value={comment}
                onChangeText={setComment}
                style={[ui.input, styles.multiline, styles.fieldInput]}
              />
              <Action
                title="Post comment"
                primary
                disabled={busy || !comment.trim()}
                onPress={() =>
                  perform(
                    "/comments",
                    { body: comment.trim() },
                    () => setComment(""),
                    "Comment posted.",
                  )
                }
              />
            </>
          )}
        </Surface>
      )}
      {showTime && timeEntries.length > 0 && (
        <>
          <Action
            title={
              showTimeEntries
                ? "Hide time entries"
                : `Time entries (${timeEntries.length})`
            }
            accessibilityLabel="Time entries"
            expanded={showTimeEntries}
            onPress={() => setShowTimeEntries((value) => !value)}
          />
          {showTimeEntries && (
            <Surface>
              <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
                Logged time
              </Text>
              {timeEntries.map((entry) => (
                <Box key={entry.id} style={styles.comment}>
                  <Text style={mobileUI.recordTitle}>
                    {entry.hours} h · {person(entry.userId)}
                  </Text>
                  <Text style={mobileUI.filterLabel}>
                    {formatWorkDate(entry.date, zone)}
                  </Text>
                  {!!entry.note && (
                    <Text style={copyStyle.text}>{entry.note}</Text>
                  )}
                </Box>
              ))}
            </Surface>
          )}
        </>
      )}
      {showActivity && rights.nudge && (
        <>
          <Action
            title={
              expanded === "update"
                ? "Hide update request"
                : "Ask for an update"
            }
            accessibilityLabel="Ask for an update"
            expanded={expanded === "update"}
            disabled={busy}
            onPress={() =>
              setExpanded((value) => (value === "update" ? null : "update"))
            }
          />
          {expanded === "update" && (
            <Surface>
              <Text style={ui.subtitle}>
                {person(task.ownerId)} will receive a notification in Workspace.
              </Text>
              <Text accessible={false} style={mobileUI.filterLabel}>
                Message (optional)
              </Text>
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel="Update request message, optional"
                placeholder="Please share a progress update"
                maxLength={2000}
                editable={!busy}
                value={nudge}
                onChangeText={setNudge}
                style={[ui.input, styles.fieldInput]}
              />
              <Action
                title="Send update request"
                disabled={busy}
                onPress={() =>
                  perform(
                    "/nudge",
                    { message: nudge || DEFAULT_NUDGE },
                    () => setNudge(""),
                    "Update requested in the owner’s inbox.",
                  )
                }
              />
            </Surface>
          )}
        </>
      )}
      {showTime && rights.logTime && (
        <>
          <Action
            title={expanded === "time" ? "Hide time entry" : "Log time"}
            accessibilityLabel="Log time"
            expanded={expanded === "time"}
            disabled={busy}
            onPress={() =>
              setExpanded((value) => (value === "time" ? null : "time"))
            }
          />
          {expanded === "time" && (
            <Surface>
              <Text style={ui.subtitle}>
                {task.actualHours ?? 0} h logged for planning.
              </Text>
              <Text accessible={false} style={mobileUI.filterLabel}>
                Hours
              </Text>
              <TextInput
                accessibilityLabel="Hours"
                keyboardType="decimal-pad"
                editable={!busy}
                value={hours}
                onChangeText={setHours}
                style={[ui.input, styles.fieldInput]}
              />
              <Text accessible={false} style={mobileUI.filterLabel}>
                Work date (YYYY-MM-DD)
              </Text>
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel="Work date, year month day"
                placeholder="YYYY-MM-DD"
                value={timeDate}
                editable={!busy}
                onChangeText={setTimeDate}
                style={[ui.input, styles.fieldInput]}
              />
              <Text accessible={false} style={mobileUI.filterLabel}>
                Work completed
              </Text>
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel="Work completed"
                placeholder="What did you work on?"
                maxLength={4000}
                editable={!busy}
                value={timeNote}
                onChangeText={setTimeNote}
                style={[ui.input, styles.fieldInput]}
              />
              <Action
                title="Save time entry"
                disabled={busy}
                onPress={() => {
                  let body: ReturnType<typeof timeEntryBody>;
                  try {
                    body = timeEntryBody(hours, timeDate, timeNote);
                  } catch (e) {
                    setError((e as Error).message);
                    return;
                  }
                  perform(
                    "/time",
                    body,
                    () => {
                      setTimeNote("");
                      setHours("1");
                    },
                    "Time logged.",
                  );
                }}
              />
            </Surface>
          )}
        </>
      )}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      {!!notice && !error && (
        <StatusNotice tone="success">{notice}</StatusNotice>
      )}
    </Box>
  );
}

const styles = StyleSheet.create({
  comment: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingBottom: space.sm,
    gap: space.xs,
  },
  fieldInput: { marginVertical: 0 },
  multiline: { minHeight: 88 },
});
