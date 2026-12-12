import IntelligenceLauncher from "./IntelligenceLauncher";
import { useState } from "react";
import { Text, View, FlatList } from "react-native";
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
import { backOrReplace } from "./backNavigation";
import {
  EmptyState,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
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
  const corrected = new Set(
    history.ready ? history.data?.measurements.map((m) => m.correctsId) : [],
  );
  return (
    <Page scroll={false} safeBottom>
      <FlatList
        data={history.ready ? (history.data?.measurements ?? []) : []}
        keyExtractor={(m) => m.id}
        contentContainerStyle={mobileUI.listContent}
        ListHeaderComponent={
          <View style={{ gap: 12 }}>
            <Action
              title="‹ Back"
              onPress={() =>
                backOrReplace({
                  pathname: "/goals",
                  params: { company: w.company },
                })
              }
            />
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
                {q.error ?? "Checking current goal access…"}
              </StatusNotice>
            )}
            <SectionHeading
              title="Measurement history"
              description="Corrections retain the original metric definition and recording history."
            />
          </View>
        }
        ListEmptyComponent={
          history.error ? (
            <StatusNotice
              tone="error"
              action={
                <Action
                  title="Retry measurement history"
                  onPress={() => history.retry()}
                />
              }
            >
              {history.error}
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
            <Text style={copyStyle.text}>
              Recorded: {m.createdAt} by {m.actorName}
            </Text>
            <Text style={copyStyle.text}>{m.reason}</Text>
            {!!m.correctsId && (
              <Text style={copyStyle.text}>
                Immutable correction of an earlier measurement.
              </Text>
            )}
            {m.evidence.map((e, i) => (
              <View key={i}>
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
              </View>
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
