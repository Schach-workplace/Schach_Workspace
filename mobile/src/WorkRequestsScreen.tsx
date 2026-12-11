import { confirmAction } from "./confirmAction";
import { useCallback, useEffect, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Action, Sheet, ui } from "./ConnectUI";
import { client } from "./client";
import { copy as copyStyle } from "./copy";
import { colors, metrics } from "./mobileTheme";
import { useWorkspace } from "./Workspace";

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
const card = {
  backgroundColor: colors.surface,
  borderColor: colors.border,
  borderWidth: 1,
  borderRadius: metrics.radius,
  padding: 14,
  gap: 8,
} as const;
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
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={ui.name}>{label}</Text>
      <TextInput
        placeholderTextColor="#6b7588"
        style={ui.input}
        accessibilityLabel={label}
        placeholder="YYYY-MM-DD"
        autoCorrect={false}
        editable={!disabled}
        value={value}
        onChangeText={onChange}
      />
    </View>
  );
}

function RequestCard({
  item,
  incoming,
  children,
}: {
  item: WorkRequest;
  incoming: boolean;
  children?: React.ReactNode;
}) {
  return (
    <View style={card}>
      <Text style={ui.name}>{item.title}</Text>
      <Text style={ui.subtitle}>
        {(incoming
          ? "From " +
            item.requestedByName +
            (item.fromDepartmentName ? " · " + item.fromDepartmentName : "")
          : "To " + item.departmentName) +
          (item.neededBy ? " · needed by " + day(item.neededBy) : "")}
      </Text>
      <Text style={copyStyle.text}>{stateLabel[item.state]}</Text>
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
      {item.state === "scheduled" && item.laterThanNeeded && (
        <Text style={ui.error}>
          {"Later than needed" +
            (item.commitNote ? ": " + item.commitNote : ".")}
        </Text>
      )}
      {item.state === "declined" && (
        <Text style={ui.error}>{"Declined: " + item.declineReason}</Text>
      )}
      {children}
    </View>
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
  const [assignee, setAssignee] = useState(pipeline[0]?.id ?? "");
  const [start, setStart] = useState(isoDay());
  const [due, setDue] = useState(item.neededBy || isoDay(7));
  const [hours, setHours] = useState("4");
  const [reason, setReason] = useState("");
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
      .then(() => onDone(message))
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <Sheet
      title={declining ? "Decline request" : "Set a timeline"}
      onClose={onClose}
      busy={busy}
    >
      <Text style={ui.name}>{item.title}</Text>
      <Text style={ui.subtitle}>
        {"From " +
          item.requestedByName +
          (item.neededBy
            ? " · needed by " + day(item.neededBy)
            : " · no date given")}
      </Text>
      {declining ? (
        <>
          <TextInput
            placeholderTextColor="#6b7588"
            style={[ui.input, { minHeight: 90 }]}
            multiline
            accessibilityLabel="Reason for declining"
            placeholder="Why can the team not take this on?"
            value={reason}
            onChangeText={setReason}
          />
          <View style={ui.row}>
            <Action title="Back" onPress={() => setDeclining(false)} />
            <Action
              primary
              title="Decline request"
              disabled={busy || !reason.trim()}
              onPress={() =>
                send("decline", { reason: reason.trim() }, "Request declined.")
              }
            />
          </View>
        </>
      ) : (
        <>
          <Text style={ui.title}>Who does it</Text>
          {!pipeline.length && (
            <Text style={copyStyle.text}>
              No active members in {item.departmentName} yet.
            </Text>
          )}
          {pipeline.map((p) => (
            <Action
              key={p.id}
              selected={assignee === p.id}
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
          <DateField label="Start date" value={start} onChange={setStart} />
          <DateField label="Delivery date" value={due} onChange={setDue} />
          <Text style={ui.name}>Effort (hours)</Text>
          <TextInput
            placeholderTextColor="#6b7588"
            style={ui.input}
            accessibilityLabel="Effort in hours"
            keyboardType="decimal-pad"
            value={hours}
            onChangeText={setHours}
          />
          <TextInput
            placeholderTextColor="#6b7588"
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
          />
          {late && (
            <Text style={ui.error}>
              Delivery is after the needed-by date; the requester will see your
              reason.
            </Text>
          )}
          <View style={ui.row}>
            <Action title="Decline" onPress={() => setDeclining(true)} />
            <Action
              primary
              title={busy ? "Saving…" : "Commit timeline"}
              disabled={
                busy ||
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
          </View>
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
  const departments = targets.filter((d) => d.id !== w.work!.me.departmentId);
  const [department, setDepartment] = useState(departments[0]?.id ?? "");
  // The destination list can arrive after the sheet opens.
  const chosen = departments.some((d) => d.id === department)
    ? department
    : (departments[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [needed, setNeeded] = useState("");
  const [key] = useState(retryKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Sheet title="Request work" onClose={onClose} busy={busy}>
      <Text style={ui.subtitle}>
        The receiving team sets the start and delivery dates from its current
        workload.
      </Text>
      <Text style={ui.name}>Team that should do it</Text>
      <View style={ui.row}>
        {departments.map((d) => (
          <Action
            key={d.id}
            title={d.name}
            selected={chosen === d.id}
            onPress={() => setDepartment(d.id)}
          />
        ))}
      </View>
      <TextInput
        placeholderTextColor="#6b7588"
        style={ui.input}
        accessibilityLabel="What do you need?"
        placeholder="What do you need?"
        maxLength={160}
        value={title}
        onChangeText={setTitle}
      />
      <TextInput
        placeholderTextColor="#6b7588"
        style={[ui.input, { minHeight: 90 }]}
        multiline
        accessibilityLabel="Details"
        placeholder="Details (optional)"
        value={details}
        onChangeText={setDetails}
      />
      <DateField
        label="Needed by (optional)"
        value={needed}
        onChange={setNeeded}
      />
      <Action
        primary
        title={busy ? "Sending…" : "Send request"}
        disabled={
          busy || !chosen || !title.trim() || (!!needed && !validDay(needed))
        }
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
            .then(onDone)
            .catch((e: Error) => setError(e.message))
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
  const [listing, setListing] = useState<Listing>({
    incoming: [],
    mine: [],
    pipelines: {},
    departments: [],
  });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [scheduling, setScheduling] = useState<WorkRequest | null>(null);
  const company = w.company;
  const load = useCallback(
    () =>
      client
        .request<Listing>(`/companies/${company}/work-requests`)
        .then((r) =>
          setListing({
            incoming: r.incoming ?? [],
            mine: r.mine ?? [],
            pipelines: r.pipelines ?? {},
            departments: r.departments ?? [],
          }),
        )
        .catch((e: Error) => setError(e.message)),
    [company],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const viewer = w.work?.me.role === "viewer";
  const showTeam =
    Object.keys(listing.pipelines).length > 0 || listing.incoming.length > 0;
  return (
    <View style={{ gap: 12 }}>
      <Text style={ui.title}>Team requests</Text>
      <Text style={ui.subtitle}>
        Ask another team for work, and commit timelines for requests to yours.
      </Text>
      {!viewer && !!w.work && (
        <Action
          primary
          title="Request work"
          onPress={() => setCreating(true)}
        />
      )}
      {!!notice && (
        <Text style={copyStyle.text} accessibilityRole="alert">
          {notice}
        </Text>
      )}
      {!!error && (
        <Text style={ui.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {showTeam && (
        <>
          <Text style={ui.title}>For your team</Text>
          {!listing.incoming.length && (
            <Text style={copyStyle.text}>
              Nothing is waiting for your team.
            </Text>
          )}
          {listing.incoming.map((r) => (
            <RequestCard key={r.id} item={r} incoming>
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
      <Text style={ui.title}>Your requests</Text>
      {!listing.mine.length && (
        <Text style={copyStyle.text}>
          You have not requested work from another team yet.
        </Text>
      )}
      {listing.mine.map((r) => (
        <RequestCard key={r.id} item={r} incoming={false}>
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
                await client
                  .request(
                    `/companies/${company}/work-requests/${r.id}/cancel`,
                    "POST",
                    { expectedVersion: r.version },
                  )
                  .then(() => {
                    setNotice("Request withdrawn.");
                    return load();
                  })
                  .catch((e: Error) => setError(e.message));
              }}
            />
          )}
        </RequestCard>
      ))}
      {creating && (
        <NewRequestSheet
          targets={listing.departments}
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            setNotice("Request sent. The team will set a timeline.");
            void load();
          }}
        />
      )}
      {scheduling && (
        <ScheduleSheet
          item={scheduling}
          pipeline={listing.pipelines[scheduling.departmentId] ?? []}
          onClose={() => setScheduling(null)}
          onDone={(message) => {
            setScheduling(null);
            setNotice(message);
            void load();
          }}
        />
      )}
    </View>
  );
}
