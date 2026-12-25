// No drawing: follows TaskDetail
// M11-T26.3: one request that somebody made out of a chat message. The route gives it a key: another request starts new.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { FactRow, type FactRowProps } from "../../ui/FactRow";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { ReasonSheet } from "../../ui/ReasonSheet";
import { ScreenState } from "../../ui/ScreenState";
import { border, color, space, text } from "../../ui/theme";
import type { workDeadline } from "../../workDates";
import { firstName, HOME_ZONE } from "../home/homeParts";
import { keptForms } from "../shell/keepForm";
import { spokenMessage } from "../shell/messages";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { instantDay, statusWordOf } from "../tasks/taskDetailWords";
import { AssignRequestSheet, assignForm } from "./AssignRequestSheet";
import { ChatRequestStatus } from "./ChatRequestStatus";
import { isClosed, mayAssign, mayClose, useChatRequest, type AssignDraft } from "./useChatRequests";
import type { RequestResult } from "./useWorkRequests";

type Asking = "assign" | "resolved" | "cancelled";

export function RequestFromChatScreen({ id }: { id: string }) {
  const { company, work } = useWorkspace();
  const page = useChatRequest(id);
  const { request, busy } = page;
  const say = useMessage();
  // Closing keeps what was asked, so that the words do not change while the sheet goes down
  const [sheet, setSheet] = useState<{ ask: Asking; open: boolean } | null>(null);
  const [error, setError] = useState("");
  const [now] = useState(() => new Date());
  const zone = work?.company.timezone || HOME_ZONE;
  const frame = { page: "/intake/[id]", id, title: "Request from chat", offlineTitle: "This request needs internet" };

  if (!request || !work)
    return (
      <PageFrame {...frame}>
        {page.status === "refused" ? (
          <ScreenState
            icon={icons.lock}
            title="This request is not available to you"
            detail="It may be gone, or your access has changed."
          />
        ) : page.status === "failed" ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load the request"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: page.reload }}
          />
        ) : (
          <Loading label="Loading the request" />
        )}
      </PageFrame>
    );

  const { taskId } = request;
  const task = taskId ? work.tasks.find((one) => one.id === taskId) : undefined;
  const asker = work.people.find((one) => one.id === request.createdBy)?.name;
  const team = work.departments.find((one) => one.id === request.departmentId)?.name;
  const closes = !isClosed(request) && mayClose(work, request);
  const assigns = closes && request.state === "open" && mayAssign(work, request);
  // The server refuses it before the task is done. A task outside of the list on the phone: it answers
  const finishes = closes && request.state === "assigned" && !!taskId && (!task || task.status === "done");
  const allowed: Record<Asking, boolean> = { assign: assigns, resolved: finishes, cancelled: closes };
  const isOpen = (ask: Asking) => !!sheet?.open && sheet.ask === ask && allowed[ask];

  const facts: (FactRowProps | false)[] = [
    !!asker && { icon: icons.person, label: "Asked by", value: asker },
    !!team && { icon: icons.people, label: "Team", value: team },
    { icon: icons.time, label: "Asked on", value: instantDay(request.createdAt, zone, now) || "Not known" },
    !!task && { icon: icons.tasks, label: "Task", value: statusWordOf(task.status) },
  ];

  const close = () => setSheet((last) => last && { ...last, open: false });
  function ask(what: Asking) {
    setError("");
    setSheet({ ask: what, open: true });
  }
  const reasonForm = (state: Asking) => `requests/${state}:${company}:${id}`;

  /** true: the server did it. Everything that did not work is told here. */
  function worked(result: RequestResult, form: string): boolean {
    if (result.kind === "nothing") return false;
    if (result.kind === "failed") {
      setError(spokenMessage(result.message)); // the sheet stays open with the typed words
      return false;
    }
    close();
    keptForms.drop(form);
    if (result.kind === "answered")
      say({ kind: "info", title: "Somebody else changed this request", detail: "You see it as it is now." });
    else if (result.kind === "gone") say({ kind: "failed", title: "This request is not available any more" });
    return result.kind === "done";
  }
  async function assign(draft: AssignDraft, deadline: ReturnType<typeof workDeadline>) {
    if (!request) return;
    setError("");
    const name = work?.people.find((one) => one.id === draft.ownerId)?.name ?? "";
    if (worked(await page.assign(request, draft, deadline), assignForm(company, id)))
      say({ kind: "done", title: "Task made", detail: name ? `${name} is responsible for it.` : undefined });
  }
  async function end(state: "resolved" | "cancelled", reason: string) {
    if (!request) return;
    setError("");
    if (worked(await page.close(request, state, reason), reasonForm(state)))
      say({ kind: "done", title: state === "resolved" ? "Request marked as done" : "Request cancelled" });
  }
  const draftOf = (state: Asking) => ({
    draft: keptForms.read<string>(reasonForm(state)),
    onDraft: (words: string) => {
      if (words.trim()) keptForms.keep(reasonForm(state), words);
      else keptForms.drop(reasonForm(state));
    },
  });

  return (
    <PageFrame
      {...frame}
      strip={
        closes ? (
          <ActionStrip
            aboveTabs
            note={assigns ? "Nobody has it yet" : finishes ? undefined : request.state === "open" ? "Waiting for the team" : "The task is not done yet"}
            noteIcon={icons.info}
          >
            {/* Short, so that both buttons stand in one line */}
            <Button
              label="Cancel"
              spokenLabel="Cancel request"
              icon={icons.close}
              testID="intake-cancel"
              onPress={() => ask("cancelled")}
            />
            {assigns ? (
              <Button
                label="Give to a person"
                kind="primary"
                icon={icons.person}
                testID="intake-assign"
                onPress={() => ask("assign")}
              />
            ) : finishes ? (
              <Button
                label="Mark as done"
                kind="primary"
                icon={icons.check}
                testID="intake-done"
                onPress={() => ask("resolved")}
              />
            ) : null}
          </ActionStrip>
        ) : undefined
      }
    >
      <View testID="intake-page" style={styles.card}>
        <View style={styles.head}>
          <Text accessibilityRole="header" style={styles.title}>{request.title}</Text>
          <ChatRequestStatus state={request.state} />
          {request.summary ? <Text style={styles.words}>{request.summary}</Text> : null}
        </View>
        {facts.map((fact) => (fact ? <FactRow key={fact.label} {...fact} /> : null))}
        {taskId ? (
          <View style={styles.task}>
            <Button
              label="Open task"
              icon={icons.tasks}
              testID="intake-open-task"
              onPress={() => router.push({ pathname: "/task/[id]", params: { company, id: taskId } })}
            />
          </View>
        ) : null}
      </View>

      <AssignRequestSheet
        open={isOpen("assign")}
        request={request}
        work={work}
        form={assignForm(company, id)}
        zone={zone}
        busy={busy}
        error={error}
        onAssign={(draft, deadline) => void assign(draft, deadline)}
        onClose={close}
      />
      <ReasonSheet
        open={isOpen("resolved")}
        title="Mark this request as done?"
        label="What was the result?"
        maxLength={4000}
        danger={false}
        confirmLabel="Mark as done"
        confirmIcon={icons.check}
        busy={busy}
        busyLabel="Saving…"
        error={error}
        {...draftOf("resolved")}
        onConfirm={(reason) => void end("resolved", reason)}
        onClose={close}
      />
      <ReasonSheet
        open={isOpen("cancelled")}
        title="Cancel this request?"
        label={asker && request.createdBy !== work.me.id ? `Tell ${firstName(asker)} why` : "Say why"}
        detail={taskId ? "The task stays." : undefined}
        maxLength={4000}
        confirmLabel="Cancel request"
        confirmIcon={icons.close}
        busy={busy}
        busyLabel="Cancelling…"
        error={error}
        {...draftOf("cancelled")}
        onConfirm={(reason) => void end("cancelled", reason)}
        onClose={close}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: color.card, borderBottomWidth: border.line, borderBottomColor: color.line },
  head: { padding: space.lg, gap: space.sm },
  title: { ...text.workTitle, color: color.ink },
  words: { ...text.body, color: color.ink },
  task: { paddingTop: space.md, paddingHorizontal: space.lg, paddingBottom: space.lg, alignItems: "flex-start" },
});
