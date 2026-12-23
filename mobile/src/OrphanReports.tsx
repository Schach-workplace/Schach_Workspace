import { useLayoutEffect, useState } from "react";
import { Text, Box } from "./GluestackUI";
import { confirmAction } from "./confirmAction";
import { useWorkspace } from "./Workspace";
import { Action } from "./ConnectUI";
import { useExecutionRead, useExecutionMutation } from "./execution";
import type { OrphanDefinition } from "../../shared/reports/types";
import { copy as copyStyle } from "./copy";
import { notAvailableText } from "./features/shell/accessRule";
export default function OrphanReports({
  onReadState,
}: {
  onReadState?: (ready: boolean, denied: boolean) => void;
} = {}) {
  const w = useWorkspace();
  const leader = ["founder", "ceo", "admin"].includes(w.work?.me.role ?? "");
  const q = useExecutionRead<{ orphans: OrphanDefinition[] }>(
    "/reports/definitions/orphans",
    leader,
  );
  useLayoutEffect(() => {
    onReadState?.(!leader || !!q.ready, !!q.denied);
  }, [onReadState, leader, q.ready, q.denied]);
  if (!leader) return null;
  return (
    <Box style={copyStyle.stack}>
      <Text style={copyStyle.text}>Orphaned schedules</Text>
      <Text style={copyStyle.text}>
        Pause or delete stops an inactive owner’s exports and Inbox links.
      </Text>
      {q.loading && (
        <Text style={copyStyle.text}>Checking orphaned definitions…</Text>
      )}
      {!!q.error && (
        <Text style={copyStyle.text}>
          {q.denied ? notAvailableText : q.error}
        </Text>
      )}
      {q.ready &&
        q.data?.orphans.map((d) => (
          <OrphanRow key={d.id} definition={d} changed={q.retry} />
        ))}
    </Box>
  );
}
function OrphanRow({
  definition: d,
  changed,
}: {
  definition: OrphanDefinition;
  changed: () => void;
}) {
  const action = useExecutionMutation("$report-orphan:" + d.id, [
    "/reports/definitions/orphans",
  ]);
  const [error, setError] = useState("");
  async function confirm(state: "paused" | "deleted") {
    if (
      await confirmAction({
        title:
          state === "deleted"
            ? "Delete orphaned definition?"
            : "Pause orphaned definition?",
        description:
          "Exports and Inbox links for this definition will stop. Ownership and report contents remain private.",
        confirmLabel:
          state === "deleted" ? "Delete definition" : "Pause definition",
      })
    )
      await apply(state);
  }
  async function apply(state: "paused" | "deleted") {
    try {
      await action.execute(
        `/reports/definitions/${encodeURIComponent(d.id)}/orphan-state`,
        action.attempt?.payload ?? { expectedVersion: d.version, state },
        "PATCH",
        changed,
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Box style={copyStyle.stack}>
      <Text style={copyStyle.text}>
        Definition {d.id} · version {d.version} · {d.state}
      </Text>
      {!!error && <Text style={copyStyle.text}>{error}</Text>}
      {action.attempt ? (
        <Action
          title="Retry original orphan action"
          disabled={action.busy}
          onPress={() =>
            confirm(action.attempt!.payload.state as "paused" | "deleted")
          }
        />
      ) : (
        <>
          <Action
            title="Pause orphan"
            disabled={action.busy}
            onPress={() => confirm("paused")}
          />
          <Action
            title="Delete orphan"
            disabled={action.busy}
            onPress={() => confirm("deleted")}
          />
        </>
      )}
    </Box>
  );
}
