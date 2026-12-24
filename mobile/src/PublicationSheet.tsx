import { Action } from "./ConnectUI";
import PersonPicker from "./PersonPicker";
import DeadlinePicker from "./DeadlinePicker";
import { Text, TextInput, Box } from "./GluestackUI";
import { Button } from "./ButtonCompat";
import {
  useWorkspace,
  styles,
  type Message,
  type Conversation,
} from "./Workspace";
import { copy as copyStyle } from "./copy";
import { usePublication } from "./features/chat/work/usePublication";
import WorkActionDeclaration from "./WorkActionDeclaration";
// The check and the sending live in features/chat/work/usePublication.ts (M7-T19.1). This is only the old look.
export default function Publication({
  source,
  conversation,
  onClose,
  only,
}: {
  source: Message;
  conversation: Conversation;
  onClose: () => void;
  // "task" mirrors the browser "Create task" flow: task-only, with the
  // server-declared instruction actions and an explicit title/audience check.
  only?: "task";
}) {
  const w = useWorkspace();
  const {
    mode, setMode, title, setTitle, excerpt, setExcerpt, owner, setOwner, reviewer, setReviewer,
    department, setDepartment, dueDate, setDueDate, timed, setTimed, setInstant, localTime, setLocalTime, zone,
    vendor, setVendor, amount, setAmount, category, setCategory, actionId, setActionId, choices, setChoices,
    workActions, reloadActions, ownerKey, preview, ack, setAck, pending, busy, error, locked, change, perform,
  } = usePublication({ w, source, conversation, only, onClose });
  const existing = preview?.outcome === "existing";
  const existingNotice =
    "No new task will be created. This message links to the existing task \u201c" +
    (preview?.existingTaskTitle ?? "") +
    "\u201d and confirming opens it; the fields above are not applied.";
  const field = (label: string, value: string, set: (v: string) => void) => (
    <TextInput
      key={label}
      accessibilityLabel={label}
      placeholder={label}
      style={styles.input}
      value={value}
      editable={!locked}
      onChangeText={(v) => {
        set(v);
        change();
      }}
    />
  );
  const personName = (id: string) =>
    w.work?.people.find((p) => p.id === id)?.name ?? "Company member";
  const taskReady = mode !== "task" || !!dueDate;
  return (
    <Box style={styles.message}>
      <Text style={styles.heading}>
        {only ? "Create task from message" : "Publish selected work"} · revision{" "}
        {source.revision}
      </Text>
      <Text style={copyStyle.text}>
        This creates an independent work record. Review the current server
        audience before committing.
      </Text>
      {w.foreground && w.work && w.work.me.role !== "viewer" && !conversation.postingBlocked &&
        !conversation.archived && conversation.permissions?.post !== false && !source.removed && !locked && (
        <WorkActionDeclaration key={ownerKey} conversation={conversation} source={source}
          onDeclared={reloadActions} />
      )}
      {(only ? [] : ["request", "expense"]).map((m) => (
        <Button
          key={m}
          title={m + (mode === m ? " ✓" : "")}
          disabled={locked}
          onPress={() => {
            setMode(m);
            change();
          }}
        />
      ))}
      {!!only && (
        <>
          <Text style={copyStyle.text}>Instruction action</Text>
          {[
            { id: "primary", title: "Primary instruction" },
            ...workActions,
          ].map((a) => (
            <Button
              key={a.id}
              title={a.title + (actionId === a.id ? " ✓" : "")}
              disabled={locked}
              onPress={() => {
                setActionId(a.id);
                if (a.id !== "primary") setTitle(a.title);
                change();
              }}
            />
          ))}
        </>
      )}
      {field(only ? "Task title" : "Published title", title, setTitle)}
      {field("Selected excerpt (optional)", excerpt, setExcerpt)}
      {mode === "task" ? (
        <>
          <PersonPicker
            departmentNames={Object.fromEntries(
              (w.work?.departments ?? []).map((d) => [d.id, d.name]),
            )}
            label="Task owner"
            people={w.work?.people ?? []}
            value={owner}
            onChange={(id) => {
              setOwner(id);
              setReviewer("");
              change();
            }}
            disabled={locked}
          />
          <PersonPicker
            departmentNames={Object.fromEntries(
              (w.work?.departments ?? []).map((d) => [d.id, d.name]),
            )}
            label="Independent reviewer"
            people={w.work?.people ?? []}
            value={reviewer}
            excludeIds={[owner]}
            allowNone
            onChange={(id) => {
              setReviewer(id);
              change();
            }}
            disabled={locked}
          />
          <DeadlinePicker
            date={dueDate}
            time={timed ? localTime : ""}
            timezone={zone}
            disabled={locked}
            onChange={(v) => {
              setDueDate(v.date);
              setLocalTime(v.time);
              setTimed(!!v.time);
              setInstant("");
              setChoices([]);
              change();
            }}
          />
          {choices.map((at) => (
            <Action
              key={at}
              title={
                "Use " +
                new Intl.DateTimeFormat("en", {
                  timeZone: zone,
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZoneName: "shortOffset",
                }).format(new Date(at))
              }
              onPress={() => {
                setInstant(at);
                change();
              }}
            />
          ))}
        </>
      ) : (
        <>
          <Text style={copyStyle.text}>Responsible department</Text>
          {w.work?.departments.map((d) => (
            <Button
              key={d.id}
              title={d.name + (department === d.id ? " ✓" : "")}
              disabled={locked}
              onPress={() => {
                setDepartment(d.id);
                change();
              }}
            />
          ))}
        </>
      )}
      {mode === "expense" && (
        <>
          {field("Vendor", vendor, setVendor)}
          {field("Incurred date YYYY-MM-DD", dueDate, setDueDate)}
          {field("Amount in minor units", amount, setAmount)}
          {w.work?.expenseCategories
            .filter((c) => c.active)
            .map((c) => (
              <Button
                key={c.id}
                title={c.name + (category === c.id ? " ✓" : "")}
                disabled={locked}
                onPress={() => {
                  setCategory(c.id);
                  change();
                }}
              />
            ))}
        </>
      )}
      {!!(preview && only) && (
        <Box accessibilityLabel="Task disclosure">
          <Text style={copyStyle.text}>{preview.notice}</Text>
          {existing ? (
            <>
              <Text style={copyStyle.text}>
                {"Task title: " + (preview.existingTaskTitle ?? "")}
              </Text>
              <Text style={copyStyle.text}>{existingNotice}</Text>
            </>
          ) : (
            <>
              <Text style={copyStyle.text}>{"Task title: " + title}</Text>
              <Text style={copyStyle.text}>
                {"Owner: " + personName(owner)}
              </Text>
              <Text style={copyStyle.text}>
                {"Reviewer: " + (reviewer ? personName(reviewer) : "None")}
              </Text>
              <Text style={copyStyle.text}>
                {"Due: " +
                  dueDate +
                  (timed && localTime ? " " + localTime : "")}
              </Text>
              <Text style={copyStyle.text}>
                {excerpt
                  ? "Published excerpt: " + excerpt
                  : "No message excerpt is published."}
              </Text>
            </>
          )}
          <Text style={copyStyle.text}>
            {"Visible to: " +
              preview.audienceUserIds.map(personName).join(", ")}
          </Text>
          <Button
            title={
              existing
                ? ack
                  ? "Existing task and audience confirmed ✓"
                  : "I confirm this existing task and its audience"
                : ack
                  ? "Task title and audience confirmed ✓"
                  : "I confirm this task title and audience"
            }
            disabled={locked}
            onPress={() => setAck(true)}
          />
        </Box>
      )}
      {!!(pending && !preview && only) && (
        <Text style={copyStyle.text}>
          {"Retrying the already confirmed task: " +
            ((pending.body as { task?: { title?: string } }).task?.title ?? "")}
        </Text>
      )}
      {preview && !only && (
        <>
          <Text style={copyStyle.text}>{preview.notice}</Text>
          {existing && (
            <>
              <Text style={copyStyle.text}>
                {"Existing task: " + (preview.existingTaskTitle ?? "")}
              </Text>
              <Text style={copyStyle.text}>{existingNotice}</Text>
            </>
          )}
          <Text style={copyStyle.text}>
            Current audience:{" "}
            {preview.audienceUserIds.map(personName).join(", ")}
          </Text>
          <Button
            title={
              ack
                ? "Audience reviewed ✓"
                : "I reviewed the selected content and audience"
            }
            disabled={locked}
            onPress={() => setAck(true)}
          />
        </>
      )}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      <Button
        title={only ? "Preview task audience" : "Preview server audience"}
        disabled={locked || !title.trim() || (!!only && !taskReady)}
        onPress={() => void perform(false)}
      />
      <Button
        title={
          pending
            ? "Retry the same publication"
            : existing
              ? "Link to existing task"
              : only
                ? "Create task"
                : "Publish selected record"
        }
        disabled={busy || (!pending && (!preview || !ack))}
        onPress={() => void perform(true)}
      />
      <Button title="Close publication" onPress={onClose} />
    </Box>
  );
}
