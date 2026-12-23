import { workDeadline, DeadlineChoiceError } from "./workDates";
import PersonPicker from "./PersonPicker";
import DeadlinePicker from "./DeadlinePicker";
import { useRamInput } from "./ramInput";
import {
  useEffect,
  useEffectEvent,
  useState,
  useMemo,
  useRef,
  useLayoutEffect,
} from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import {
  EmptyState,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
} from "./MobileUI";
import { client } from "./client";
import { useWorkspace } from "./Workspace";
import { copy as copyStyle } from "./copy";
import { colors } from "./mobileTheme";
import { clearConversationDrafts } from "./conversationDrafts";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
interface Intake {
  id: string;
  title: string;
  summary: string;
  state: string;
  version: number;
  departmentId: string;
}
export default function IntakeQueue({
  initialId = "",
}: { initialId?: string } = {}) {
  const w = useWorkspace();
  const [loaded, setLoaded] = useState<{
    scope: string;
    items: Intake[];
  } | null>(null);
  const scope = [
    w.company,
    w.session?.user.id,
    w.work?.readBasis,
    w.recordEpoch,
    w.attentionEpoch,
    initialId,
  ].join(":");
  const items = loaded?.scope === scope ? loaded.items : [];
  const [selectedId, setSelectedId, retireSelected] = useRamInput(
    "$intake:" + initialId,
    "selectedId",
    initialId,
  );
  const selected = items.find((i) => i.id === selectedId) ?? null;
  const canAct = !!w.work && w.work.me.role !== "viewer";
  const canReview =
    !!selected &&
    !["resolved", "cancelled"].includes(selected.state) &&
    canAct;
  const form = "$intake:" + selectedId;
  const current = useRef({
    selectedId,
    generation: client.generation,
    root: "",
    scope: "",
  });
  const alive = useRef(true);
  const busy = useRef(false);
  const [working, setWorking] = useState(false);
  const [failedScope, setFailedScope] = useState("");
  const [refusedScope, setRefusedScope] = useState("");
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [owner, setOwner, retireOwner] = useRamInput(
    form,
    "owner",
    w.session!.user.id,
  );
  const [reviewer, setReviewer, retireReviewer] = useRamInput(
    form,
    "reviewer",
    "",
  );
  const [due, setDue, retireDue] = useRamInput(form, "due", "");
  const [time, setTime, retireTime] = useRamInput(form, "time", "");
  const [instant, setInstant, retireInstant] = useRamInput(form, "instant", "");
  const [reason, setReason, retireReason] = useRamInput(form, "reason", "");
  const sent = useUnsavedForm(
    owner !== w.session!.user.id || !!(reviewer || due || time || instant || reason.trim()),
  );
  const [briefing, setBriefing] = useState<{
    visibleTaskCount: number;
    visibleOpenRequestCount: number;
    notice: string;
  } | null>(null);
  const root = `/companies/${w.company}/communication/requests`;
  useLayoutEffect(() => {
    current.current = { selectedId, generation: client.generation, root, scope };
  }, [selectedId, root, scope]);
  const deadline = useMemo(() => {
    try {
      return {
        value: workDeadline(
          due,
          time,
          w.work?.company.timezone ?? "Asia/Kolkata",
          instant,
        ),
        error: "",
        choices: [] as string[],
      };
    } catch (e) {
      return {
        value: null,
        error: (e as Error).message,
        choices: e instanceof DeadlineChoiceError ? e.candidates : [],
      };
    }
  }, [due, time, instant, w.work?.company.timezone]);
  async function refresh() {
    const generation = client.generation;
    try {
      const v = initialId
        ? {
            requests: [
              (await client.request<{ request: Intake }>(root + "/" + initialId))
                .request,
            ],
          }
        : await client.request<{ requests: Intake[] }>(root);
      if (
        alive.current &&
        current.current.root === root &&
        generation === client.generation
      ) {
        setLoaded({ scope, items: v.requests });
        setRefusedScope("");
      }
    } catch (e) {
      if (
        isRefused(e) &&
        alive.current &&
        current.current.scope === scope &&
        generation === client.generation
      ) {
        setLoaded({ scope, items: [] });
        setRefusedScope(scope);
        for (const name of ["$intake:" + initialId, form])
          clearConversationDrafts(w.company, w.session!.user.id, name);
      }
      throw e;
    }
  }
  async function refreshIntake() {
    setFailedScope("");
    setRefusedScope("");
    try {
      await refresh();
    } catch (e) {
      if (alive.current) {
        setFailedScope(scope);
        w.setError(isRefused(e) ? notAvailableText : (e as Error).message);
      }
    }
  }
  const load = useEffectEvent(refreshIntake);
  useEffect(() => {
    void Promise.resolve().then(() => load());
  }, [root, scope]);
  async function assign() {
    if (!selected || !canReview || busy.current || !deadline.value) return;
    busy.current = true;
    setWorking(true);
    const generation = client.generation;
    const target = selected.id;
    try {
      await client.request(root + "/" + selected.id + "/assign", "POST", {
        expectedVersion: selected.version,
        task: {
          title: selected.title,
          description: selected.summary,
          ownerId: owner,
          reviewerId: reviewer,
          requiresApproval: !!reviewer,
          departmentId: selected.departmentId,
          projectId: "",
          parentId: "",
          priority: "medium",
          status: "todo",
          ...deadline.value,
          startDate: "",
          estimatedHours: 0,
          tags: [],
          checklist: [],
          dependencies: [],
          collaborators: [],
          recurrence: "none",
        },
      });
      if (
        !alive.current ||
        generation !== client.generation ||
        current.current.selectedId !== target
      )
        return;
      sent();
      retireDue();
      retireTime();
      retireInstant();
      retireOwner();
      retireReviewer();
      retireSelected(target);
      await refresh();
      await w.refresh();
    } catch (e) {
      if (alive.current) w.setError((e as Error).message);
    } finally {
      busy.current = false;
      if (alive.current) setWorking(false);
    }
  }
  async function close(state: string) {
    if (!selected || !canReview || busy.current) return;
    busy.current = true;
    setWorking(true);
    const generation = client.generation;
    const target = selected.id;
    const valid = () =>
      alive.current &&
      generation === client.generation &&
      current.current.root === root &&
      current.current.selectedId === target;
    try {
      await client.request(root + "/" + selected.id, "PATCH", {
        expectedVersion: selected.version,
        state,
        reason,
      });
      if (!valid()) return;
      sent();
      retireReason();
      retireSelected(target);
      await refresh();
    } catch (e) {
      if (valid()) w.setError((e as Error).message);
    } finally {
      busy.current = false;
      if (alive.current) setWorking(false);
    }
  }
  return (
    <Box style={copyStyle.stack}>
      <ScreenHeading
        title="Request intake"
        description="Review work and expense requests sent to your intake queue."
      />
      <Action
        title="Published work briefing"
        onPress={() =>
          void client
            .request<NonNullable<typeof briefing>>(
              `/companies/${w.company}/communication/briefing`,
            )
            .then(setBriefing)
            .catch((e) => {
              if (isRefused(e)) setBriefing(null);
              w.setError(isRefused(e) ? notAvailableText : e.message);
            })
        }
      />
      {briefing && (
        <StatusNotice>
          {briefing.visibleTaskCount} visible tasks ·{" "}
          {briefing.visibleOpenRequestCount} open requests. {briefing.notice}
        </StatusNotice>
      )}
      {failedScope === scope || refusedScope === scope ? (
        <StatusNotice
          tone="error"
          action={
            <Action title="Retry intake" onPress={() => void refreshIntake()} />
          }
        >
          {refusedScope === scope
            ? notAvailableText
            : "Intake could not be loaded. Refresh to check current access."}
        </StatusNotice>
      ) : loaded?.scope !== scope ? (
        <Text accessibilityRole="progressbar" style={ui.subtitle}>
          Checking current requests…
        </Text>
      ) : items.length === 0 ? (
        <EmptyState
          title="No requests available"
          description="Requests you can access will appear in this queue."
        />
      ) : null}
      {items.map((item) => (
        <Surface key={item.id}>
          <SectionHeading title={item.title} />
          <Text style={ui.subtitle}>{item.state.replaceAll("_", " ")}</Text>
          <Text style={copyStyle.text}>{item.summary}</Text>
          {canAct && !["resolved", "cancelled"].includes(item.state) && (
              <Action
                title="Review intake action"
                disabled={working}
                selected={item.id === selectedId}
                onPress={() => {
                  setSelectedId(item.id);
                }}
              />
            )}
        </Surface>
      ))}
      {selected && canReview && (
        <Surface>
          <SectionHeading title="Review request" description={selected.title} />
          <Text style={ui.subtitle}>Request version {selected.version}</Text>
          {selected.state === "open" &&
            (["founder", "ceo", "admin"].includes(w.work?.me.role ?? "") ||
              (w.work?.me.role === "head" &&
                selected.departmentId === w.work.me.departmentId)) && (
              <>
                <SectionHeading title="Assign work" />
                <PersonPicker
                  departmentNames={Object.fromEntries(
                    (w.work?.departments ?? []).map((d) => [d.id, d.name]),
                  )}
                  label="Accountable owner"
                  people={w.work?.people ?? []}
                  value={owner}
                  disabled={working}
                  onChange={(id) => {
                    setOwner(id);
                    setReviewer("");
                  }}
                />
                <PersonPicker
                  departmentNames={Object.fromEntries(
                    (w.work?.departments ?? []).map((d) => [d.id, d.name]),
                  )}
                  label="Independent reviewer"
                  people={w.work?.people ?? []}
                  value={reviewer}
                  disabled={working}
                  excludeIds={[owner]}
                  allowNone
                  onChange={setReviewer}
                />
                <DeadlinePicker
                  date={due}
                  time={time}
                  timezone={w.work?.company.timezone ?? "Asia/Kolkata"}
                  disabled={working}
                  onChange={(v) => {
                    setDue(v.date);
                    setTime(v.time);
                    setInstant("");
                  }}
                />
                {!!due && !!deadline.error && (
                  <StatusNotice tone="error">{deadline.error}</StatusNotice>
                )}
                {deadline.choices.map((choice) => (
                  <Action
                    key={choice}
                    title={
                      "Use " +
                      new Intl.DateTimeFormat("en", {
                        timeZone: w.work?.company.timezone ?? "Asia/Kolkata",
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZoneName: "shortOffset",
                      }).format(new Date(choice))
                    }
                    disabled={working}
                    onPress={() => setInstant(choice)}
                  />
                ))}
                <Action
                  title="Assign through task workflow"
                  primary
                  disabled={working || !deadline.value}
                  onPress={() => void assign()}
                />
              </>
            )}
          <SectionHeading title="Resolve or cancel" />
          <Text style={copyStyle.text}>Intake outcome reason</Text>
          <TextInput
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Intake outcome reason"
            style={ui.input}
            placeholder="Explain the outcome"
            value={reason}
            editable={!working}
            multiline
            textAlignVertical="top"
            onChangeText={setReason}
          />
          <Action
            title="Resolve after task acceptance"
            disabled={working || !reason.trim()}
            onPress={() => void close("resolved")}
          />
          <Action
            title="Cancel with reason"
            disabled={working || !reason.trim()}
            onPress={() => void close("cancelled")}
          />
          {working && (
            <Text accessibilityRole="progressbar" style={ui.subtitle}>
              Updating request…
            </Text>
          )}
          <Action
            title="Close intake review"
            disabled={working}
            onPress={() => setSelectedId("")}
          />
        </Surface>
      )}
    </Box>
  );
}
