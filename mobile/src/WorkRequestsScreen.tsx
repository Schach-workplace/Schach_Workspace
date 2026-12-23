import { confirmAction } from "./confirmAction";
import { useState, type ReactNode } from "react";
import { router } from "expo-router";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { useActionNotice, useFeedback } from "./feedback";
import { client } from "./client";
import { copy as copyStyle } from "./copy";
import { colors } from "./mobileTheme";
import {
  EmptyState,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { useExecutionRead } from "./execution";
import DeadlinePicker from "./DeadlinePicker";
import { useWorkspace } from "./Workspace";
import { notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";

export interface WorkRequest {
  id: string;
  requestedByName: string;
  fromDepartmentName: string;
  departmentId: string;
  departmentName: string;
  title: string;
  details: string;
  neededBy: string;
  state: "open" | "scheduled" | "declined" | "cancelled";
  version: number;
  assigneeName: string;
  taskId?: string;
  taskStatus: string;
  committedStart: string;
  committedDue: string;
  commitNote: string;
  declineReason: string;
  canTriage: boolean;
  laterThanNeeded: boolean;
}
export interface PipelinePerson {
  id: string;
  name: string;
  openTasks: number;
  remainingHours: number;
  capacityHours: number;
  lastDue: string;
  overdue: number;
}
interface Listing {
  incoming: WorkRequest[];
  mine: WorkRequest[];
  pipelines: Record<string, PipelinePerson[]>;
  departments: { id: string; name: string }[];
}

const stateLabel: Record<WorkRequest["state"], string> = {
  open: "Waiting for a timeline",
  scheduled: "Scheduled",
  declined: "Declined",
  cancelled: "Withdrawn",
};
const taskLabel: Record<string, string> = {
  backlog: "Backlog",
  todo: "Not started",
  in_progress: "In progress",
  blocked: "Blocked",
  in_review: "In review",
  done: "Delivered",
  cancelled: "Cancelled",
};
const isoDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
};
const validDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const day = (v: string) =>
  validDay(v)
    ? new Date(v + "T12:00:00").toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
      })
    : v;
const retryKey = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function DateField({
  label,
  value,
  onChange,
  disabled,
  timezone,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  timezone: string;
}) {
  return (
    <DeadlinePicker
      calendarOnly
      label={label}
      dateLabel={label}
      date={value}
      time=""
      timezone={timezone}
      disabled={disabled}
      onChange={({ date }) => onChange(date)}
    />
  );
}

function RequestCard({
  item,
  incoming,
  company,
  children,
}: {
  item: WorkRequest;
  incoming: boolean;
  company: string;
  children?: ReactNode;
}) {
  const taskId = item.taskId;
  return (
    <Surface>
      <Text style={mobileUI.eyebrow}>{stateLabel[item.state]}</Text>
      <Text style={mobileUI.recordTitle}>{item.title}</Text>
      <Text style={ui.subtitle}>
        {(incoming
          ? "From " +
            item.requestedByName +
            (item.fromDepartmentName ? " · " + item.fromDepartmentName : "")
          : "To " + item.departmentName) +
          (item.neededBy ? " · needed by " + day(item.neededBy) : "")}
      </Text>
      {!!item.details && <Text style={copyStyle.text}>{item.details}</Text>}
      {item.state === "scheduled" && (
        <Text style={copyStyle.text}>
          {(item.assigneeName || "Assigned") +
            " starts " +
            day(item.committedStart) +
            ", delivers by " +
            day(item.committedDue) +
            (item.taskStatus
              ? " · " + (taskLabel[item.taskStatus] ?? item.taskStatus)
              : "")}
        </Text>
      )}
      {item.state === "scheduled" && (
        <>
          {item.laterThanNeeded && <Text style={ui.error}>Later than needed</Text>}
          {!!item.commitNote && <Text style={ui.subtitle}>{item.commitNote}</Text>}
          {!!taskId && (
            <Action
              title="Open scheduled task"
              onPress={() => router.push({
                pathname: "/task/[id]",
                params: { company, id: taskId },
              })}
            />
          )}
        </>
      )}
      {item.state === "declined" && (
        <Text style={ui.subtitle}>{item.declineReason}</Text>
      )}
      {children}
    </Surface>
  );
}

export function ScheduleSheet({
  item,
  pipeline,
  onClose,
  onDone,
}: {
  item: WorkRequest;
  pipeline: PipelinePerson[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const zone = w.work?.company.timezone ?? "UTC";
  const [opened] = useState(() => ({
    assignee: pipeline[0]?.id ?? "",
    start: isoDay(),
    due: item.neededBy || isoDay(7),
  }));
  const [assignee, setAssignee] = useState(opened.assignee);
  const [start, setStart] = useState(opened.start);
  const [due, setDue] = useState(opened.due);
  const [hours, setHours] = useState("4");
  const [reason, setReason] = useState("");
  const sent = useUnsavedForm(
    !!reason.trim() || hours !== "4" || assignee !== opened.assignee ||
      start !== opened.start || due !== opened.due,
  );
  const [declining, setDeclining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const late = !!item.neededBy && validDay(due) && due > item.neededBy;
  const send = (path: string, body: object, message: string) => {
    setBusy(true);
    setError("");
    client
      .request(
        `/companies/${w.company}/work-requests/${item.id}/${path}`,
        "POST",
        { expectedVersion: item.version, ...body },
      )
      .then(() => {
        sent();
        onDone(message);
      })
      .catch((e: Error) => {
        setError(e.message);
        feedback(e.message, "error");
      })
      .finally(() => setBusy(false));
  };
  return (
    <Sheet
      title={declining ? "Decline request" : "Set a timeline"}
      onClose={onClose}
      busy={busy}
    >
      <SectionHeading
        title={item.title}
        description={
          "From " +
          item.requestedByName +
          (item.neededBy
            ? " · needed by " + day(item.neededBy)
            : " · no date given")
        }
      />
      {declining ? (
        <>
          <Text style={ui.name}>Reason for declining</Text>
          <TextInput
            placeholderTextColor={colors.secondary}
            style={[ui.input, { minHeight: 90 }]}
            multiline
            accessibilityLabel="Reason for declining"
            placeholder="Why can the team not take this on?"
            value={reason}
            onChangeText={setReason}
            editable={!busy}
          />
          <Box style={ui.row}>
            <Action
              title="Cancel decline"
              disabled={busy}
              onPress={() => setDeclining(false)}
            />
            <Action
              primary
              title="Decline request"
              disabled={!reason.trim()}
              busy={busy}
              onPress={() =>
                send("decline", { reason: reason.trim() }, "Request declined.")
              }
            />
          </Box>
        </>
      ) : (
        <>
          <SectionHeading
            title="Assignee"
            description="Review current work before assigning the request."
          />
          {!pipeline.length && (
            <Text style={copyStyle.text}>
              No active members in {item.departmentName} yet.
            </Text>
          )}
          {pipeline.map((p) => (
            <Action
              key={p.id}
              selected={assignee === p.id}
              disabled={busy}
              title={
                p.name +
                " · " +
                p.openTasks +
                " open · " +
                p.remainingHours +
                " h left" +
                (p.lastDue ? " · busy until " + day(p.lastDue) : "") +
                (p.overdue ? " · " + p.overdue + " overdue" : "")
              }
              onPress={() => {
                setAssignee(p.id);
                const weeks =
                  p.capacityHours > 0 ? p.remainingHours / p.capacityHours : 0;
                const next = isoDay(Math.min(Math.ceil(weeks * 7), 180));
                setStart(next);
                if (due < next) setDue(next);
              }}
            />
          ))}
          <SectionHeading title="Delivery timeline" />
          <DateField
            label="Start date"
            value={start}
            onChange={setStart}
            timezone={zone}
            disabled={busy}
          />
          <DateField
            label="Delivery date"
            value={due}
            onChange={setDue}
            timezone={zone}
            disabled={busy}
          />
          <Text style={ui.name}>Effort (hours)</Text>
          <TextInput
            placeholderTextColor={colors.secondary}
            style={ui.input}
            accessibilityLabel="Effort in hours"
            keyboardType="decimal-pad"
            value={hours}
            onChangeText={setHours}
            editable={!busy}
          />
          <Text style={ui.name}>
            {late ? "Reason for late delivery" : "Timeline note (optional)"}
          </Text>
          <TextInput
            placeholderTextColor={colors.secondary}
            style={[ui.input, { minHeight: 70 }]}
            multiline
            accessibilityLabel="Timeline note"
            placeholder={
              late
                ? "Why is delivery later than needed?"
                : "Note for the requester (optional)"
            }
            value={reason}
            onChangeText={setReason}
            editable={!busy}
          />
          {late && (
            <Text style={ui.error} accessibilityRole="alert">
              Delivery is after the needed-by date; the requester will see your
              reason.
            </Text>
          )}
          <Box style={ui.row}>
            <Action
              title="Decline"
              disabled={busy}
              onPress={() => setDeclining(true)}
            />
            <Action
              primary
              title={busy ? "Saving…" : "Commit timeline"}
              busy={busy}
              disabled={
                !assignee ||
                !validDay(start) ||
                !validDay(due) ||
                (late && !reason.trim())
              }
              onPress={() =>
                send(
                  "schedule",
                  {
                    assigneeId: assignee,
                    startDate: start,
                    dueDate: due,
                    estimatedHours: Number(hours) || 0,
                    reason: reason.trim(),
                    requesterReviews: true,
                  },
                  "Timeline committed and shared with the requester.",
                )
              }
            />
          </Box>
        </>
      )}
      {!!error && (
        <Text style={ui.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </Sheet>
  );
}

function NewRequestSheet({
  targets,
  onClose,
  onDone,
}: {
  targets: { id: string; name: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const zone = w.work?.company.timezone ?? "UTC";
  const departments = targets.filter((d) => d.id !== w.work!.me.departmentId);
  const [department, setDepartment] = useState(departments[0]?.id ?? "");
  // The destination list can arrive after the sheet opens.
  const chosen = departments.some((d) => d.id === department)
    ? department
    : (departments[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [needed, setNeeded] = useState("");
  const sent = useUnsavedForm(!!(title.trim() || details.trim() || needed));
  const [key] = useState(retryKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Sheet title="Request work from another team" onClose={onClose} busy={busy}>
      <Text style={ui.subtitle}>
        The receiving team sets the start and delivery dates from its current
        workload.
      </Text>
      <SectionHeading title="Receiving team" />
      <Box style={ui.row}>
        {departments.map((d) => (
          <Action
            key={d.id}
            title={d.name}
            selected={chosen === d.id}
            disabled={busy}
            onPress={() => setDepartment(d.id)}
          />
        ))}
      </Box>
      {!departments.length && (
        <Text style={ui.subtitle}>
          No other teams are available for this request.
        </Text>
      )}
      <Text style={ui.name}>What do you need?</Text>
      <TextInput
        placeholderTextColor={colors.secondary}
        style={ui.input}
        accessibilityLabel="What do you need?"
        placeholder="Request title"
        maxLength={160}
        value={title}
        onChangeText={setTitle}
        editable={!busy}
      />
      <Text style={ui.name}>Details (optional)</Text>
      <TextInput
        placeholderTextColor={colors.secondary}
        style={[ui.input, { minHeight: 90 }]}
        multiline
        accessibilityLabel="Details"
        placeholder="Add context for the receiving team"
        value={details}
        onChangeText={setDetails}
        editable={!busy}
      />
      <DateField
        label="Needed by (optional)"
        value={needed}
        onChange={setNeeded}
        timezone={zone}
        disabled={busy}
      />
      <Action
        primary
        title={busy ? "Sending…" : "Send request"}
        busy={busy}
        disabled={!chosen || !title.trim() || (!!needed && !validDay(needed))}
        onPress={() => {
          setBusy(true);
          setError("");
          client
            .request(`/companies/${w.company}/work-requests`, "POST", {
              retryKey: key,
              departmentId: chosen,
              title: title.trim(),
              details: details.trim(),
              neededBy: needed,
            })
            .then(() => {
              sent();
              onDone();
            })
            .catch((e: Error) => {
              setError(e.message);
              feedback(e.message, "error");
            })
            .finally(() => setBusy(false));
        }}
      />
      {!!error && (
        <Text style={ui.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </Sheet>
  );
}

export default function WorkRequestsScreen() {
  const w = useWorkspace();
  const feedback = useFeedback();
  const listing = useExecutionRead<Listing>("/work-requests?limit=100", true, undefined, {
    refreshOnWorkspaceUpdate: false,
  });
  const incoming = listing.data?.incoming ?? [];
  const mine = listing.data?.mine ?? [];
  const pipelines = listing.data?.pipelines ?? {};
  const [error, setError] = useState("");
  const [notice, setNotice] = useActionNotice();
  const [creating, setCreating] = useState(false);
  const [scheduling, setScheduling] = useState<WorkRequest | null>(null);
  if (listing.denied && (creating || scheduling)) {
    setCreating(false);
    setScheduling(null);
  }
  const company = w.company;
  const viewer = w.work?.me.role === "viewer";
  const showTeam = Object.keys(pipelines).length > 0 || incoming.length > 0;
  const canSetTimeline =
    scheduling &&
    incoming.some(
      (request) =>
        request.id === scheduling.id &&
        request.version === scheduling.version &&
        request.state === "open" &&
        request.canTriage,
    );
  return (
    <Box style={copyStyle.stack}>
      <ScreenHeading
        title="Team requests"
        description="Request work from another team or schedule incoming work."
        action={
          !viewer && w.work ? (
            <Action
              primary
              title="Request work"
              disabled={!listing.ready}
              onPress={() => setCreating(true)}
            />
          ) : undefined
        }
      />
      {!!notice && <StatusNotice tone="success">{notice}</StatusNotice>}
      {(!!listing.error || !!error) && (
        <StatusNotice
          tone="error"
          action={
            listing.error && !listing.denied ? (
              <Action title="Retry team requests" onPress={listing.retry} />
            ) : undefined
          }
        >
          {listing.denied ? notAvailableText : listing.error || error}
        </StatusNotice>
      )}
      {listing.loading && (
        <Text style={ui.subtitle} accessibilityRole="progressbar">
          Loading team requests…
        </Text>
      )}
      {showTeam && (
        <>
          <SectionHeading title="For your team" />
          {!incoming.length && (
            <EmptyState
              title="Nothing is waiting for your team."
              description="Incoming requests will appear here."
            />
          )}
          {incoming.map((r) => (
            <RequestCard key={r.id} item={r} company={company} incoming>
              {r.state === "open" && r.canTriage && (
                <Action
                  primary
                  title="Set timeline"
                  onPress={() => setScheduling(r)}
                />
              )}
            </RequestCard>
          ))}
        </>
      )}
      {listing.ready && <SectionHeading title="Your requests" />}
      {listing.ready && !mine.length && (
        <EmptyState
          title="No requests from you yet."
          description="Requests you send will appear here with the receiving team's timeline."
        />
      )}
      {mine.map((r) => (
        <RequestCard key={r.id} item={r} company={company} incoming={false}>
          {r.state === "open" && (
            <Action
              title="Withdraw"
              onPress={async () => {
                if (
                  !(await confirmAction({
                    title: "Withdraw this work request?",
                    description:
                      "The receiving team will no longer be able to schedule it.",
                    confirmLabel: "Withdraw request",
                  }))
                )
                  return;
                setError("");
                await client
                  .request(
                    `/companies/${company}/work-requests/${r.id}/cancel`,
                    "POST",
                    { expectedVersion: r.version },
                  )
                  .then(() => {
                    setNotice("Request withdrawn.");
                    listing.retry();
                  })
                  .catch((e: Error) => {
                    setError(e.message);
                    feedback(e.message, "error");
                  });
              }}
            />
          )}
        </RequestCard>
      ))}
      {creating && listing.ready && w.work && !viewer && (
        <NewRequestSheet
          targets={listing.data?.departments ?? []}
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            setNotice("Request sent. The team will set a timeline.");
            listing.retry();
          }}
        />
      )}
      {scheduling && canSetTimeline && (
        <ScheduleSheet
          item={scheduling}
          pipeline={pipelines[scheduling.departmentId] ?? []}
          onClose={() => setScheduling(null)}
          onDone={(message) => {
            setScheduling(null);
            setNotice(message);
            listing.retry();
          }}
        />
      )}
    </Box>
  );
}
