// M6-T05.4 (G-KPI-C16): the report as a table (CSV, made by the server) or as a page (PDF, made by the phone).
// It leaves the app only after the tick, and after the server looked at the rights and the age of the list again.
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { client } from "../../client";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { icons } from "../../ui/icons";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ShareCheckSheet } from "../../ui/ShareCheckSheet";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import { Tick } from "../../ui/Tick";
import { downloadPath } from "../chat/logic/mediaDownload";
import { countWords, reportPageHtml, shareReportPage, type ReportPageContent } from "./reportPage";
import { problemText, type ReportProblem, type ReportState, type ReportTab } from "./useReport";

export type ReportExportSheetProps = {
  open: boolean;
  onClose: () => void;
  state: ReportState;
  content: ReportPageContent; // what the page shows now
};

const TABS: readonly { value: ReportTab; label: string }[] = [
  { value: "", label: "All" },
  { value: "commitments", label: "Work due" },
  { value: "accepted", label: "Accepted" },
  { value: "exceptions", label: "Needs help" },
];
const TAB_WORDS: Record<ReportTab, string> = {
  "": "due or accepted in this time",
  commitments: "due in this time",
  accepted: "accepted in this time",
  exceptions: "late, blocked or waiting for a review",
};

export function ReportExportSheet({ open, onClose, state, content }: ReportExportSheetProps) {
  const say = useMessage();
  const { report } = state;
  const [kind, setKind] = useState<"table" | "page" | null>(null);
  const [tab, setTab] = useState<ReportTab>("");
  // The tick belongs to one file with one content. Any change takes it away
  const [ticked, setTicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // It belongs to one list: with the newly loaded one it is gone
  const [found, setFound] = useState<{ snapshot: string; problem: ReportProblem } | null>(null);
  const pending = useRef(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setKind(null);
    setTab("");
    setTicked("");
    setError("");
    setFound(null);
  }

  const snapshot = report?.snapshot ?? "";
  const problem = found?.snapshot === snapshot ? found.problem : null;
  const basis = JSON.stringify([snapshot, kind, tab]);

  /** true: the file can be made now. */
  async function look(): Promise<boolean> {
    const problem = await state.check();
    if (!problem) return true;
    if (problem.kind === "refused") {
      onClose();
      state.reload();
    } else setFound({ snapshot, problem });
    return false;
  }

  function choose(next: "table" | "page") {
    setKind(next);
    // Known before the person reads and ticks, not after
    void look();
  }

  async function share() {
    if (pending.current || !report) return;
    if (problem) {
      say({ kind: "missing", title: "The list is not ready", detail: `Tap ${problem.next} first.` });
      return;
    }
    if (ticked !== basis) {
      say({ kind: "missing", title: "Tick the box first", detail: "Say that you checked what you share." });
      return;
    }
    const generation = client.generation;
    const current = () => generation === client.generation;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      if (!(await look()) || !current()) return;
      if (kind === "table") await downloadPath(state.tablePath(tab), `workspace-report-${Date.now()}.csv`);
      else await shareReportPage(reportPageHtml(content), current);
      onClose();
      // The phone does not tell whether the file was really sent. The share page is another app, so the access is read
      // again meanwhile: that must not hide the message
      say({ kind: "done", title: "File is ready", detail: content.time });
    } catch {
      if (current()) setError("The file could not be made. Check your internet, then try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const counts: Record<ReportTab, number> = {
    "": report?.summary.rows ?? 0,
    commitments: report?.summary.cohort ?? 0,
    accepted: report?.summary.accepted ?? 0,
    exceptions: report?.summary.needsAttention ?? 0,
  };
  return (
    <Sheet open={open && !!report} title="Share this report" onClose={onClose}>
      <MenuRow
        icon={icons.sheetFile}
        label="Table"
        detail="A CSV file with one line for each task"
        testID="report-share-table"
        onPress={() => choose("table")}
      />
      <MenuRow
        icon={icons.document}
        label="Page"
        detail="A PDF file with the numbers of this report"
        testID="report-share-page"
        onPress={() => choose("page")}
      />
      {/* Inside this sheet: an iPhone does not open a second window beside one that is closing */}
      <ShareCheckSheet
        open={!!kind}
        contents={
          kind === "page"
            ? [
                `The numbers of the report, ${content.time}`,
                content.filters,
                "Accepted work and departments. No task titles",
              ]
            : [
                `${countWords(counts[tab])} ${TAB_WORDS[tab]}, ${content.time}`,
                content.filters,
                "Titles, descriptions, dates, hours and why a task is blocked",
                "Names of owners and reviewers, and the email of owners",
              ]
        }
        busy={busy}
        error={error}
        onShare={() => void share()}
        onClose={() => {
          setKind(null);
          setError("");
        }}
      >
        {kind === "table" ? (
          <ChoiceSwitch<ReportTab> label="Which tasks" options={TABS} value={tab} onChange={setTab} />
        ) : null}
        {problem ? (
          <Notice
            kind="red"
            text={problemText(problem)}
            action={{ label: state.loading ? "Loading…" : problem.next, onPress: state.reload }}
          />
        ) : (
          <View style={styles.tick}>
            <Tick
              label="I checked what is in the file and who will get it"
              on={ticked === basis}
              onChange={(on) => {
                if (!pending.current) setTicked(on ? basis : "");
              }}
            />
          </View>
        )}
      </ShareCheckSheet>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  // The row brings its own space at the sides
  tick: { marginHorizontal: -space.lg },
});
