import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { FlatList } from "react-native";
import { Text, Box } from "./GluestackUI";
import { metrics } from "./mobileTheme";
import { Action, ui } from "./ConnectUI";
import { useExecutionRead } from "./execution";
import type { GoalEvidenceInput } from "../../shared/goals/types";
import { copy as copyStyle } from "./copy";
import { confirmAction } from "./confirmAction";
type Option = { sourceId: string; label: string };
type Preview = GoalEvidenceInput & {
  label: string;
  excerpt: string;
  audienceNotice: string;
};
export default function GoalEvidencePicker({
  goalId,
  ready,
  editable = ready,
  value,
  onChange,
  onDenied = () => onChange([]),
  header,
  footer,
}: {
  goalId: string;
  ready: boolean;
  editable?: boolean;
  value: GoalEvidenceInput[];
  onChange: (v: GoalEvidenceInput[]) => void;
  onDenied?: () => void;
  header?: ReactNode;
  footer?: (authorized: boolean) => ReactNode;
}) {
  const [kind, setKind] =
    useState<GoalEvidenceInput["kind"]>("report_snapshot");
  const [parent, setParent] = useState("");
  const [chosen, setChosen] = useState("");
  const root = "/goals/" + goalId;
  const parents = useExecutionRead<{
    options: Option[];
    conversations?: { id: string; title: string }[];
  }>(
    kind === "message"
      ? "/conversations"
      : root + "/evidence-options?kind=task",
    editable && ["message", "task_comment"].includes(kind),
  );
  const opts = useExecutionRead<{ options: Option[] }>(
    root +
      "/evidence-options?" +
      new URLSearchParams({ kind, parentId: parent }),
    editable && (!["message", "task_comment"].includes(kind) || !!parent),
  );
  const preview = useExecutionRead<Preview>(
    root +
      "/evidence-preview?" +
      new URLSearchParams({ kind, sourceId: chosen, parentId: parent }),
    editable && !!chosen,
  );
  const scrub = useEffectEvent(() => {
    onChange([]);
    setChosen("");
  });
  useEffect(() => {
    if (opts.denied || preview.denied)
      void Promise.resolve().then(() => scrub());
  }, [opts.denied, preview.denied]);
  const choosingParent = ["message", "task_comment"].includes(kind) && !parent;
  const rows = choosingParent
    ? parents.ready
      ? (parents.data?.options ??
        parents.data?.conversations?.map((c) => ({
          sourceId: c.id,
          label: c.title,
        })) ??
        [])
      : []
    : opts.ready
      ? (opts.data?.options ?? [])
      : [];
  // Each bound read contributes its live result directly; no authorization cache.
  let selected: (authorized: boolean) => ReactNode = (authorized) => (
    <>
      {value.length > 0 && (
        <Action
          title="Clear evidence selections"
          disabled={!editable}
          onPress={() => onChange([])}
        />
      )}
      {footer?.(authorized)}
    </>
  );
  for (let i = value.length - 1; i >= 0; i--) {
    const next = selected;
    const binding = value[i];
    selected = (authorized) => (
      <Bound
        root={root}
        binding={binding}
        ready={ready}
        editable={editable}
        onDenied={() => {
          setParent("");
          setChosen("");
          onDenied();
        }}
        onRemove={() => onChange(value.filter((_, n) => n !== i))}
      >
        {(current) => next(authorized && current)}
      </Bound>
    );
  }
  return (
    <FlatList
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      data={rows}
      keyExtractor={(o) => kind + ":" + o.sourceId}
      renderItem={({ item }) => (
        <Action
          title={item.label}
          selected={chosen === item.sourceId}
          disabled={!editable}
          onPress={() => {
            if (choosingParent) {
              setParent(item.sourceId);
              setChosen("");
            } else setChosen(item.sourceId);
          }}
        />
      )}
      ListEmptyComponent={
        <Text style={copyStyle.text}>
          {(choosingParent ? parents.error : opts.error) ??
            "Checking current evidence options…"}
        </Text>
      }
      ListHeaderComponent={
        <Box style={{ gap: 10 }}>
          {header}
          <Text style={ui.title}>Optional evidence</Text>
          <Text style={copyStyle.text}>
            Choose a currently authorized source by its human label. Measurement
            reason is visible to the goal audience.
          </Text>
          <Box style={ui.row}>
            {(
              ["report_snapshot", "task", "task_comment", "message"] as const
            ).map((k) => (
              <Action
                key={k}
                // Fractional row positions rounded some 44dp owners below 44dp
                // on the measured Android device. Keep the margin local here.
                style={{ minHeight: metrics.touch }}
                title={
                  k === "report_snapshot"
                    ? "My historical reports"
                    : k.replace("_", " ")
                }
                disabled={!editable}
                selected={kind === k}
                onPress={() => {
                  setKind(k);
                  setChosen("");
                  setParent("");
                }}
              />
            ))}
          </Box>
          {!!parent && (
            <Action
              title="Choose another parent source"
              style={{ minHeight: metrics.touch }}
              disabled={!editable}
              onPress={() => {
                setParent("");
                setChosen("");
              }}
            />
          )}
        </Box>
      }
      ListFooterComponent={
        <Box style={{ gap: 10 }}>
          {!!chosen && (
            <Box style={{ minHeight: 80 }}>
              {preview.ready && preview.data ? (
                <>
                  <Text style={copyStyle.text}>{preview.data.label}</Text>
                  <Text style={copyStyle.text}>{preview.data.excerpt}</Text>
                  <Text style={copyStyle.text}>
                    {preview.data.audienceNotice}
                  </Text>
                  <Action
                    title="Use selected evidence"
                    disabled={!editable || value.length >= 50}
                    onPress={() => {
                      if (
                        preview.data &&
                        !value.some(
                          (v) =>
                            v.kind === kind &&
                            v.parentId === parent &&
                            v.sourceId === chosen,
                        )
                      )
                        onChange([
                          ...value,
                          {
                            kind: preview.data.kind,
                            sourceId: preview.data.sourceId,
                            parentId: preview.data.parentId,
                            revision: preview.data.revision,
                            contentHash: preview.data.contentHash,
                          },
                        ]);
                      setChosen("");
                    }}
                  />
                </>
              ) : (
                <Text style={copyStyle.text}>
                  {preview.error ?? "Authorizing this exact source…"}
                </Text>
              )}
            </Box>
          )}
          <Text style={copyStyle.text}>{value.length} evidence selections</Text>
          {selected(ready)}
        </Box>
      }
    />
  );
}
function Bound({
  root,
  binding,
  ready,
  editable,
  children,
  onDenied,
  onRemove,
}: {
  root: string;
  binding: GoalEvidenceInput;
  ready: boolean;
  editable: boolean;
  children: (authorized: boolean) => ReactNode;
  onDenied: () => void;
  onRemove: () => void;
}) {
  const q = useExecutionRead<Preview>(
    `${root}/evidence-preview?kind=${binding.kind}&sourceId=${encodeURIComponent(binding.sourceId)}&parentId=${encodeURIComponent(binding.parentId)}`,
    ready,
  );
  const scrub = useEffectEvent(() => onDenied());
  useEffect(() => {
    if (q.denied) scrub();
  }, [q.denied]);
  return (
    <>
      <Box style={{ minHeight: metrics.touch }}>
        <Text style={copyStyle.text}>
          {q.ready ? q.data?.label : "Checking selected evidence…"}
        </Text>
        <Action
          title="Remove evidence"
          disabled={!editable}
          onPress={async () => {
            if (
              await confirmAction({
                title: "Remove this evidence?",
                description:
                  "This link will be removed from the goal when you save your changes.",
                confirmLabel: "Remove evidence",
              })
            )
              onRemove();
          }}
        />
      </Box>
      {children(q.ready)}
    </>
  );
}
