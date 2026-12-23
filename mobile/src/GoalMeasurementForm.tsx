import { entityRecoveryError } from "../../shared/business/recoveryCopy";
import { frozenGoalDraft } from "../../shared/goals/recovery";
import { useEffect, useEffectEvent, useState } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { useRamInput } from "./ramInput";
import { useExecutionMutation } from "./execution";
import DeadlinePicker from "./DeadlinePicker";
import {
  companyDate,
  workDeadline,
  DeadlineChoiceError,
  deadlineLocalTime,
} from "./workDates";
import GoalEvidencePicker from "./GoalEvidencePicker";
import type {
  MeasuredGoal,
  GoalMeasurement,
  GoalEvidenceInput,
} from "../../shared/goals/types";
import { copy as copyStyle } from "./copy";
import { useUnsavedForm } from "./features/shell/unsavedForm";
export default function GoalMeasurementForm({
  goal,
  correction,
  ready,
  onSaved,
}: {
  goal: MeasuredGoal;
  correction?: GoalMeasurement;
  ready: boolean;
  onSaved?: () => void;
}) {
  const w = useWorkspace();
  const zone = w.work?.company.timezone ?? "UTC";
  const form = "$goal-measure:" + goal.id + ":" + (correction?.id ?? "new");
  const [storedDraft, setDraft, retire, , prefill] = useRamInput(
    form,
    "draft",
    () => ({
      expectedVersion: goal.version,
      value: String(correction?.value ?? goal.current),
      date: companyDate(new Date(), zone),
      time: deadlineLocalTime(new Date().toISOString(), zone),
      instant: "",
      reason: "",
      evidence: [] as GoalEvidenceInput[],
      authored: false,
    }),
  );
  const action = useExecutionMutation(form, [
    "/goals/" + goal.id,
    ...storedDraft.evidence.map(
      (e) =>
        `/goals/${goal.id}/evidence-preview?kind=${e.kind}&sourceId=${encodeURIComponent(e.sourceId)}&parentId=${encodeURIComponent(e.parentId)}`,
    ),
  ]);
  const draft = frozenGoalDraft(
    storedDraft,
    action.attempt,
    "measurement",
    (instant) => ({
      date: companyDate(new Date(instant), zone),
      time: deadlineLocalTime(instant, zone),
      instant,
    }),
  );
  const sent = useUnsavedForm(draft.authored);
  const inspect = useEffectEvent(() => {
    if (ready && !draft.authored)
      prefill({
        ...draft,
        expectedVersion: goal.version,
        value: String(correction?.value ?? goal.current),
      });
  });
  useEffect(() => {
    inspect();
  }, [ready, goal.version, correction?.id, correction?.value]);

  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  // Retain only the measured extent, never the fetched correction text.
  const [correctionGeometry, setCorrectionGeometry] = useState({
    scope: form,
    height: 0,
  });
  const set = (k: string, v: unknown) =>
    setDraft((d) => ({ ...d, [k]: v, authored: true }));
  let candidates: string[] = [];
  if (!correction) {
    try {
      candidates = [
        workDeadline(draft.date, draft.time, zone, draft.instant).dueAt,
      ].filter(Boolean);
    } catch (e) {
      if (e instanceof DeadlineChoiceError) candidates = e.candidates;
    }
  }
  async function submit(evidenceReady: boolean) {
    if (!ready || !evidenceReady || action.busy) return;
    setError("");
    const captured = draft;
    try {
      if (
        !action.attempt &&
        (!draft.value.trim() || !Number.isFinite(Number(draft.value)))
      )
        throw Error("Enter an explicit measured value.");
      const effectiveAt = action.attempt
        ? ""
        : (correction?.effectiveAt ??
          workDeadline(draft.date, draft.time, zone, draft.instant).dueAt);
      if (!action.attempt && !effectiveAt)
        throw Error("Enter an explicit observation time.");
      const payload = action.attempt?.payload ?? {
        expectedVersion: draft.expectedVersion,
        value: Number(draft.value),
        effectiveAt,
        reason: draft.reason,
        evidence: draft.evidence,
        ...(correction ? { correctsId: correction.id } : {}),
      };
      await action.execute(
        "/goals/" + goal.id + "/measurements",
        payload,
        "POST",
        () => {
          retire(captured);
          sent();
          setSaved(true);
          onSaved?.();
        },
      );
    } catch (e) {
      setError(entityRecoveryError(e, "goal"));
    }
  }
  const header = (
    <Box style={{ gap: 12 }}>
      <Text style={ui.title}>
        {correction ? "Correct measured result" : "Update measured result"}
      </Text>
      <Text style={copyStyle.text}>
        Task completion never records an outcome. Reason is shared with the goal
        audience; evidence retains its source access.
      </Text>
      <Text style={copyStyle.text}>
        Your authored input remains while current goal and sources are checked.
      </Text>
      <Text numberOfLines={1}>
        Measured value {ready ? (correction?.unit ?? goal.unit) : ""}
      </Text>
      <TextInput
        accessibilityLabel="Measured value"
        keyboardType="decimal-pad"
        style={ui.input}
        value={draft.authored || ready ? draft.value : ""}
        onChangeText={(v) => set("value", v)}
        editable={!action.busy && !action.attempt}
      />
      {correction ? (
        <Text
          accessibilityLabel="Correction source"
          style={{
            minHeight:
              !ready && correctionGeometry.scope === form
                ? correctionGeometry.height
                : undefined,
          }}
          onLayout={(event) => {
            if (ready) {
              const height = event.nativeEvent.layout.height;
              setCorrectionGeometry((previous) =>
                previous.scope === form && previous.height === height
                  ? previous
                  : { scope: form, height },
              );
            }
          }}
        >
          {ready
            ? "Inherited observation: " +
              correction.effectiveAt +
              " · " +
              (goal.currentMeasurementId === correction.id
                ? "Changes the current measurement"
                : "Corrects older history; current result remains")
            : "Checking correction source…"}
        </Text>
      ) : (
        <>
          <DeadlinePicker
            date={draft.date}
            time={draft.time}
            timezone={zone}
            label="Observation in company timezone"
            dateLabel="Observation date"
            timeLabel="Observation time"
            retainWhilePending
            requireTime
            onChange={(v) => {
              setDraft((d) => ({ ...d, ...v, instant: "", authored: true }));
            }}
            disabled={action.busy || !!action.attempt}
          />
          {candidates.length > 1 &&
            candidates.map((at) => (
              <Action
                key={at}
                title={"Choose observation " + at}
                selected={draft.instant === at}
                onPress={() => set("instant", at)}
              />
            ))}
          {!candidates.length && (
            <Text style={copyStyle.text}>
              Choose an existing local time. Observation must be in the past.
            </Text>
          )}
        </>
      )}
      <Text style={copyStyle.text}>Measurement reason</Text>
      <TextInput
        accessibilityLabel="Measurement reason"
        multiline
        style={[ui.input, { minHeight: 90 }]}
        value={draft.reason}
        onChangeText={(v) => set("reason", v)}
        editable={!action.busy && !action.attempt}
      />
    </Box>
  );
  const footer = (evidenceReady: boolean) => (
    <Box style={{ gap: 12 }}>
      <Text accessibilityRole="alert">{error || action.error}</Text>
      {saved && <Text style={copyStyle.text}>Measurement saved.</Text>}
      <Action
        title={
          action.attempt ? "Retry same measurement" : "Save measured result"
        }
        primary
        disabled={
          !ready ||
          !evidenceReady ||
          action.busy ||
          !draft.reason.trim() ||
          !draft.value.trim() ||
          !Number.isFinite(Number(draft.value)) ||
          (!correction && !candidates.length)
        }
        onPress={() => void submit(evidenceReady)}
      />
      {!action.busy && ready && (
        <Action
          title="Load latest value and version"
          onPress={() => {
            action.abandon();
            setDraft({
              ...draft,
              expectedVersion: goal.version,
              value: String(correction?.value ?? goal.current),
              evidence: [],
              authored: true,
            });
            setError("");
          }}
        />
      )}
      {action.attempt && (
        <Action
          title="Abandon uncertain intent and inspect current goal"
          onPress={() => {
            action.abandon();
            onSaved?.();
          }}
        />
      )}
    </Box>
  );
  return (
    <GoalEvidencePicker
      goalId={goal.id}
      ready={ready}
      editable={ready && !action.busy && !action.attempt}
      value={draft.evidence}
      onChange={(v) => {
        if (!action.busy) action.abandon();
        set("evidence", v);
      }}
      onDenied={() => {
        action.abandon();
        retire(storedDraft);
        setError("");
        setSaved(false);
      }}
      header={header}
      footer={footer}
    />
  );
}
