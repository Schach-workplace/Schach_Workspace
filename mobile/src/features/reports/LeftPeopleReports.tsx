// No drawing: follows Tasks
// M6-T08.3 (G-KPI-C23): saved reports whose owner left the company. A leader can only pause or delete them; what is in
// them stays private. The logic comes from src/OrphanReports.tsx.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { OrphanDefinition } from "../../../../shared/reports/types";
import { useExecutionMutation, useExecutionRead } from "../../execution";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { notAvailableText } from "../shell/accessRule";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { UNSURE } from "./copyWords";
import { savedErrorText } from "./savedWords";

const LEADERS = ["founder", "ceo", "admin"];
const ADDRESS = "/reports/definitions/orphans";

export function LeftPeopleReports() {
  const { work } = useWorkspace();
  const leader = LEADERS.includes(work?.me.role ?? "");
  const list = useExecutionRead<{ orphans: OrphanDefinition[] | null }>(ADDRESS, leader);
  if (!leader) return null;
  const reports = list.data?.orphans ?? [];
  return (
    <View testID="left-people-reports">
      <SectionTitle title="Reports of people who left" />
      {list.loading ? (
        <Loading label="Loading the reports of people who left" />
      ) : list.error ? (
        <View style={styles.around}>
          <Notice
            kind="red"
            text={list.denied ? notAvailableText : "These reports could not be loaded."}
            action={
              list.denied
                ? undefined
                : { label: "Try again", spokenLabel: "Try again. Load the reports of people who left", onPress: list.retry }
            }
          />
        </View>
      ) : reports.length ? (
        <>
          <Text style={styles.note}>You can pause or delete them. What is in them stays private.</Text>
          {reports.map((report, index) => (
            <LeftReport key={report.id} report={report} first={index === 0} onChanged={list.retry} />
          ))}
        </>
      ) : (
        <Text style={styles.note}>There are none.</Text>
      )}
    </View>
  );
}

type LeftReportProps = { report: OrphanDefinition; first: boolean; onChanged: () => void };

function LeftReport({ report, first, onChanged }: LeftReportProps) {
  const { work } = useWorkspace();
  const say = useMessage();
  const action = useExecutionMutation(`$report-orphan:${report.id}`, [ADDRESS]);
  const [step, setStep] = useState<"choose" | "paused" | "deleted" | null>(null);
  const [error, setError] = useState("");
  const paused = report.state === "paused";
  const name = work?.people.find(({ id }) => id === report.ownerId)?.name ?? "A person who left";
  // Sent, but no answer came: only the same can be sent again
  const sent = action.attempt?.payload.state;

  async function apply(state: "paused" | "deleted") {
    setError("");
    let done = false;
    try {
      await action.execute(
        `/reports/definitions/${encodeURIComponent(report.id)}/orphan-state`,
        action.attempt?.payload ?? { expectedVersion: report.version, state },
        "PATCH",
        () => {
          done = true;
        },
      );
    } catch (problem) {
      if (!done) {
        const words = savedErrorText(problem);
        if (words) {
          // The list can load again now, and this sheet goes away with its row
          action.abandon();
          setStep(null);
          say({ kind: "failed", title: "It did not work", detail: words });
        } else setError(UNSURE);
        return;
      }
    }
    setStep(null);
    onChanged();
    say({ kind: "done", title: state === "deleted" ? "Report deleted" : "Report paused" });
  }

  const asks = step === "paused" || step === "deleted";
  return (
    <>
      <ListRow
        first={first}
        title={name}
        second={paused ? "Paused" : "On"}
        testID="left-report-row"
        onPress={() => {
          setError("");
          setStep("choose");
        }}
      />
      <Sheet open={step !== null} title={`Report of ${name}`} onClose={() => setStep(null)} busy={action.busy}>
        {paused || sent === "deleted" ? null : (
          <MenuRow icon={icons.pause} label="Pause" testID="left-report-pause" onPress={() => setStep("paused")} />
        )}
        {sent === "paused" ? null : (
          <MenuRow icon={icons.remove} label="Delete" danger testID="left-report-delete" onPress={() => setStep("deleted")} />
        )}
        {/* Inside this sheet: an iPhone does not open a second window beside one that is closing */}
        <ConfirmSheet
          open={asks}
          title={step === "deleted" ? "Delete this report?" : "Pause this report?"}
          detail="It is not sent any more, and its files and links in the Inbox stop."
          confirmLabel={step === "deleted" ? "Delete report" : "Pause report"}
          confirmIcon={step === "deleted" ? icons.remove : icons.pause}
          danger={step === "deleted"}
          final={step === "deleted"}
          busy={action.busy}
          busyLabel="One moment…"
          error={error || undefined}
          onConfirm={() => void apply(step === "deleted" ? "deleted" : "paused")}
          onClose={() => setStep("choose")}
        />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  around: { paddingHorizontal: space.lg, paddingVertical: space.md },
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
});
