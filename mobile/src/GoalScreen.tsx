import IntelligenceLauncher from "./IntelligenceLauncher";
import { useState } from "react";
import { FlatList } from "react-native";
import { Text, Box } from "./GluestackUI";
import { router } from "expo-router";
import { Page, useWorkspace } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import { useExecutionRead } from "./execution";
import GoalMeasurementForm from "./GoalMeasurementForm";
import GoalReminderPreferences from "./GoalReminderPreferences";
import GoalMetadataForm from "./GoalMetadataForm";
import type {
  GoalDetail,
  GoalMeasurement,
  MeasuredGoal,
} from "../../shared/goals/types";
import { copy as copyStyle } from "./copy";
import { formatWorkDate } from "./workDates";
import {
  EmptyState,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { notAvailableText } from "./features/shell/accessRule";
export default function GoalScreen({ id }: { id: string }) {
  const w = useWorkspace();
  const q = useExecutionRead<GoalDetail>("/goals/" + id);
  const history = useExecutionRead<{ measurements: GoalMeasurement[] }>(
    "/goals/" + id + "/measurements",
  );
  const [measure, setMeasure] = useState(false);
  const [correction, setCorrection] = useState<GoalMeasurement>();
  const [reminder, setReminder] = useState(false);
  const [metadata, setMetadata] = useState<MeasuredGoal>();
  // A refused goal takes its history and its open sheets with it, until a good read.
  const [refused, setRefused] = useState(false);
  if (q.denied && !refused) {
    setRefused(true);
    setMeasure(false);
    setCorrection(undefined);
    setReminder(false);
    setMetadata(undefined);
  }
  if (q.ready && refused) setRefused(false);
  if (history.denied && correction) setCorrection(undefined);
  const goal = q.ready ? q.data?.goal : undefined;
  const neutral: MeasuredGoal = {
    id,
    companyId: w.company,
    version: 0,
    name: "",
    description: "",
    ownerId: "",
    departmentId: "",
    unit: "",
    baseline: 0,
    target: 1,
    current: 0,
    dueDate: "",
    taskIds: [],
    currentMeasurementId: "",
    measurementCoverageFrom: null,
    legacyObservedCurrent: null,
    legacyObservedUnit: "",
  };
  const permitted = q.ready && !!q.data?.canMeasure;
  const measurements = history.ready && !refused ? history.data?.measurements ?? [] : [];
  const corrected = new Set(
    measurements.map((m) => m.correctsId),
  );
  const prior = new Map<string, GoalMeasurement>();
  let previous: GoalMeasurement | undefined;
  for (const measurement of measurements.filter(({ id }) => !corrected.has(id))
    .sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt) || a.createdAt.localeCompare(b.createdAt))) {
    if (previous && previous.effectiveAt < measurement.effectiveAt)
      prior.set(measurement.id, previous);
    previous = measurement;
  }
  const number = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 9 });
  const change = (measurement: GoalMeasurement) => {
    if (corrected.has(measurement.id)) return "This value was corrected. The original remains in the history.";
    const before = prior.get(measurement.id);
    if (!before) return "No earlier active measurement is available.";
    if (before.unit !== measurement.unit || before.baseline !== measurement.baseline || before.target !== measurement.target)
      return "The measurement definition changed since the previous value.";
    const delta = measurement.value - before.value;
    if (!Number.isFinite(delta)) return "The change could not be calculated.";
    return delta === 0
      ? `Unchanged from ${number.format(before.value)} ${before.unit}.`
      : `${delta > 0 ? "Up" : "Down"} ${number.format(Math.abs(delta))} ${measurement.unit} from ${number.format(before.value)}.`;
  };
  return (
    <Page scroll={false} safeBottom>
      <FlatList
        showsVerticalScrollIndicator={false}
        data={measurements}
        keyExtractor={(m) => m.id}
        contentContainerStyle={mobileUI.listContent}
        ListHeaderComponent={
          <Box style={{ gap: 12 }}>
            <IntelligenceLauncher
              label="Explain selected goal facts"
              operation="report_explanation"
              choices={
                goal
                  ? [
                      {
                        label: "Current selected goal",
                        source: {
                          kind: "goal_fields",
                          id: goal.id,
                          expectedVersion: goal.version,
                          selectedFieldSet: "measurement",
                        },
                      },
                      ...(goal.currentMeasurementId
                        ? [
                            {
                              label: "Recorded measurement",
                              source: {
                                kind: "goal_measurement" as const,
                                id: goal.currentMeasurementId,
                                parentId: goal.id,
                                selectedFieldSet: "measurement_evidence",
                              },
                            },
                          ]
                        : []),
                    ]
                  : []
              }
            />
            <ScreenHeading title={goal?.name ?? "Goal details"} />
            {goal ? (
              <>
                <Surface>
                  <SectionHeading title="Current result" />
                  <Text style={mobileUI.amount}>
                    {goal.current} {goal.unit}
                  </Text>
                  <Text style={ui.subtitle}>
                    Baseline {goal.baseline} · Target {goal.target}
                  </Text>
                  <Text style={ui.body}>
                    Attainment:{" "}
                    {q.data?.attainment == null
                      ? "Unavailable"
                      : q.data.attainment.toFixed(1) + "%"}
                  </Text>
                </Surface>
                {!goal.currentMeasurementId && (
                  <Text style={copyStyle.text}>
                    Current recorded before measurement history; earlier history
                    unknown.
                  </Text>
                )}
                {goal.taskIds.map((t) => (
                  <Action
                    key={t}
                    title="Open contributing task"
                    onPress={() =>
                      router.push({
                        pathname: "/task/[id]",
                        params: { company: w.company, id: t },
                      })
                    }
                  />
                ))}
                {permitted && (
                  <Action
                    title="Update measured result"
                    primary
                    onPress={() => {
                      setCorrection(undefined);
                      setMeasure(true);
                    }}
                  />
                )}
                {q.data?.canEdit && (
                  <Action
                    title="Edit goal metadata"
                    onPress={() => setMetadata(goal)}
                  />
                )}
                {goal.ownerId === w.session?.user.id && permitted && (
                  <Action
                    title="My reminder preference"
                    onPress={() => setReminder(true)}
                  />
                )}
              </>
            ) : (
              <StatusNotice
                tone={q.error ? "error" : "neutral"}
                action={
                  q.error ? (
                    <Action title="Retry goal" onPress={() => q.retry()} />
                  ) : undefined
                }
              >
                {q.denied ? notAvailableText : q.error ?? "Checking current goal access…"}
              </StatusNotice>
            )}
            <SectionHeading
              title="Measurement history"
              description="Corrections retain the original metric definition and recording history."
            />
          </Box>
        }
        ListEmptyComponent={
          refused ? undefined : history.error ? (
            <StatusNotice
              tone="error"
              action={
                <Action
                  title="Retry measurement history"
                  onPress={() => history.retry()}
                />
              }
            >
              {history.denied ? notAvailableText : history.error}
            </StatusNotice>
          ) : history.ready ? (
            <EmptyState
              title="No measurements recorded"
              description="Earlier history is unknown."
            />
          ) : (
            <StatusNotice>Checking current history…</StatusNotice>
          )
        }
        renderItem={({ item: m }) => (
          <Surface>
            <Text style={copyStyle.text}>
              {m.value} {m.unit} · Baseline then {m.baseline} · Target then{" "}
              {m.target}
            </Text>
            <Text style={copyStyle.text}>Observed: {m.effectiveAt}</Text>
            <Text style={mobileUI.secondary}>{change(m)}</Text>
            <Text style={copyStyle.text}>
              Recorded {formatWorkDate(m.createdAt, w.work?.company.timezone)} by {m.actorName}
            </Text>
            <Text style={copyStyle.text}>{m.reason}</Text>
            {!!m.correctsId && (
              <Text style={copyStyle.text}>
                Immutable correction of an earlier measurement.
              </Text>
            )}
            {m.evidence.map((e, i) => (
              <Box key={i}>
                {e.status === "evidence_unavailable" ? (
                  <Text style={copyStyle.text}>Evidence unavailable</Text>
                ) : (
                  <>
                    <Text style={copyStyle.text}>{e.label}</Text>
                    <Text style={copyStyle.text}>
                      {e.status === "changed_since_measurement"
                        ? "Source changed since measurement"
                        : e.excerpt}
                    </Text>
                    {e.kind === "task" || e.kind === "task_comment" ? (
                      <Action
                        title="Open evidence task"
                        onPress={() =>
                          router.push({
                            pathname: "/task/[id]",
                            params: {
                              company: w.company,
                              id: e.kind === "task" ? e.sourceId : e.parentId,
                            },
                          })
                        }
                      />
                    ) : e.kind === "report_snapshot" ? (
                      <Action
                        title="Open evidence report"
                        onPress={() =>
                          router.push({
                            pathname: "/report/[id]",
                            params: { company: w.company, id: e.sourceId },
                          })
                        }
                      />
                    ) : e.kind === "message" ? (
                      <Action
                        title="Open evidence conversation"
                        onPress={() =>
                          router.push({
                            pathname: "/chat/[id]",
                            params: { company: w.company, id: e.parentId },
                          })
                        }
                      />
                    ) : null}
                  </>
                )}
              </Box>
            ))}
            {permitted && !corrected.has(m.id) && (
              <Action
                title={
                  goal?.currentMeasurementId === m.id
                    ? "Correct current measurement"
                    : "Correct older measurement"
                }
                onPress={() => {
                  setCorrection(m);
                  setMeasure(false);
                }}
              />
            )}
          </Surface>
        )}
      />
      {(measure || correction) && (
        <Sheet
          scroll={false}
          title={correction ? "Correct measurement" : "Measured result"}
          onClose={() => {
            setMeasure(false);
            setCorrection(undefined);
          }}
        >
          <GoalMeasurementForm
            goal={goal ?? neutral}
            correction={correction}
            ready={permitted}
            onSaved={() => {
              q.retry();
              history.retry();
            }}
          />
        </Sheet>
      )}
      {reminder && (
        <Sheet title="My goal reminder" onClose={() => setReminder(false)}>
          <GoalReminderPreferences goalId={id} ready={permitted} />
        </Sheet>
      )}
      {metadata && (
        <GoalMetadataForm
          item={metadata}
          ready={q.ready && !!q.data?.canEdit}
          onClose={() => {
            setMetadata(undefined);
            q.retry();
          }}
        />
      )}
    </Page>
  );
}
