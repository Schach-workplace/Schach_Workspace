// M4-T11.3: the deadlines of the shown days as a calendar file. It leaves the app only after the tick, and only
// when a second reading right before sharing brings exactly the list that the person has checked.
import { useRef, useState, type RefObject } from "react";
import { StyleSheet, Text, View, type HostInstance } from "react-native";
import { calendarExport } from "../../../../shared/integrations/calendar";
import { client } from "../../client";
import { agendaPath, defaultAgendaFilters, type AgendaFilters, type AgendaView } from "../../deadlineAgenda";
import { useExecutionGuard, useExecutionRead } from "../../execution";
import { shareDocument } from "../../shareDocument";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ShareCheckSheet } from "../../ui/ShareCheckSheet";
import { color, space, text } from "../../ui/theme";
import { Tick } from "../../ui/Tick";
import { formatWorkDate } from "../../workDates";
import { useWorkspace } from "../shell/WorkspaceProvider";

export type CalendarFileSheetProps = {
  open: boolean;
  from: string; // the shown days: "2026-12-01"
  to: string;
  filters?: AgendaFilters;
  onClose: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
};

const SHOWN = 20; // titles to look at; the number above counts all of them

export function CalendarFileSheet({
  open,
  from,
  to,
  filters = defaultAgendaFilters,
  onClose,
  returnFocusTo,
}: CalendarFileSheetProps) {
  const w = useWorkspace();
  const say = useMessage();
  const path = agendaPath(from, to, filters);
  const read = useExecutionRead<AgendaView>(path, open);
  const guard = useExecutionGuard(path);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The tick belongs to one list in one company. Any change takes it away
  const [reviewed, setReviewed] = useState("");
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setReviewed("");
    setError("");
  }
  const pending = useRef(false);
  const view = read.ready && read.data?.complete === true ? read.data : null;
  const list = view ? JSON.stringify(view.tasks) : "";
  const basis = view ? JSON.stringify([w.company, w.session?.user.id, w.policyEpoch, path, list]) : "";
  const ticked = !!basis && reviewed === basis;

  async function share() {
    if (pending.current || !w.foreground || !w.work) return;
    if (!view) {
      say(
        read.loading
          ? { kind: "info", title: "Still loading", detail: "Wait a moment, then share." }
          : { kind: "missing", title: "The deadlines are not ready", detail: "Tap Try again first." },
      );
      return;
    }
    if (!ticked) {
      say({ kind: "missing", title: "Tick the box first", detail: "Say that you checked what you share." });
      return;
    }
    const current = guard();
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const fresh = await client.request<AgendaView>(`/companies/${w.company}${path}`);
      if (!current()) return;
      if (!fresh.complete || JSON.stringify(fresh.tasks) !== list) {
        read.retry();
        throw Error("The deadlines changed. Check the new list, then tick the box again.");
      }
      await shareDocument(`workspace-deadlines-${from}.ics`, calendarExport(w.company, fresh.tasks), current);
      // The share page is another app, so the access is read again meanwhile. The file went out all the same
      onClose();
    } catch (failure) {
      if (!current()) return;
      setReviewed("");
      setError(failure instanceof Error ? failure.message : "The file could not be shared. Try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const count = view?.tasks.length ?? 0;
  const days = `${formatWorkDate(from)} to ${formatWorkDate(to)}`;
  return (
    <ShareCheckSheet
      open={open}
      title="Share deadlines"
      contents={[
        view ? `${count} ${count === 1 ? "deadline" : "deadlines"}, ${days}` : days,
        filters.openOnly ? "Only open tasks" : "Open, finished and cancelled tasks",
        view ? `Titles and deadlines, in the time of the company (${view.timezone})` : "Titles and deadlines",
      ]}
      detail="A copy leaves the app. People you send it to can pass it on, and you cannot take it back. Messages, files, people and money are not in the file."
      shareLabel="Share file"
      busy={busy}
      error={error}
      onShare={() => void share()}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      {view ? (
        <>
          <View>
            {view.tasks.slice(0, SHOWN).map((task) => (
              <Text key={task.id} style={styles.task}>
                {task.title}
              </Text>
            ))}
            {count > SHOWN ? <Text style={styles.task}>{`And ${count - SHOWN} more`}</Text> : null}
          </View>
          <View style={styles.tick}>
            <Tick
              label="I checked what is in the file and who will get it"
              on={ticked}
              onChange={(on) => {
                if (!pending.current) setReviewed(on ? basis : "");
              }}
            />
          </View>
        </>
      ) : read.loading ? (
        <Text accessibilityRole="progressbar" style={styles.task}>
          Loading the deadlines…
        </Text>
      ) : (
        <Notice
          kind="red"
          text={read.error || "The list is not complete. Try again, or choose fewer days."}
          action={read.denied ? undefined : { label: "Try again", onPress: read.retry }}
        />
      )}
    </ShareCheckSheet>
  );
}

const styles = StyleSheet.create({
  task: { ...text.meta, color: color.sub, paddingVertical: space.xxs },
  // The row brings its own space at the sides
  tick: { marginHorizontal: -space.lg },
});
