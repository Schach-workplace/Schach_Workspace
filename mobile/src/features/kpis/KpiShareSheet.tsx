// M6-T02.4 (G-KPI-B04): the check before the KPIs leave the app as a PDF.
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { client } from "../../client";
import { useMessage } from "../../ui/Message";
import { ShareCheckSheet } from "../../ui/ShareCheckSheet";
import { space } from "../../ui/theme";
import { Tick } from "../../ui/Tick";
import { shareReportPage } from "../reports/reportPage";
import { kpiPageHtml, type KpiPageContent } from "./kpiPdf";

export type KpiShareSheetProps = {
  open: boolean;
  onClose: () => void;
  content: KpiPageContent; // what the page shows now
  goals: number; // how many goals are in it
};

export function KpiShareSheet({ open, onClose, content, goals }: KpiShareSheetProps) {
  const say = useMessage();
  // The tick belongs to one file with one content. New numbers take it away
  const [ticked, setTicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setTicked("");
    setError("");
  }
  const basis = JSON.stringify(content);

  async function share() {
    if (pending.current) return;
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
      await shareReportPage(kpiPageHtml(content), current);
      onClose();
      // The phone does not tell whether the file was really sent. The share page is another app, so the access is read
      // again meanwhile: that must not hide the message
      say({ kind: "done", title: "File is ready", detail: content.time });
    } catch {
      if (current()) setError("The file could not be made. Try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <ShareCheckSheet
      open={open}
      contents={[
        `The KPIs, ${content.time}`,
        "Numbers of tasks. No task titles and no people",
        ...(goals ? [`Names and results of ${goals === 1 ? "1 goal" : `${goals} goals`}`] : []),
      ]}
      busy={busy}
      error={error}
      onShare={() => void share()}
      onClose={onClose}
    >
      <View style={styles.tick}>
        <Tick
          label="I checked what is in the file and who will get it"
          on={ticked === basis}
          onChange={(on) => {
            if (!pending.current) setTicked(on ? basis : "");
          }}
        />
      </View>
    </ShareCheckSheet>
  );
}

const styles = StyleSheet.create({
  // The row brings its own space at the sides
  tick: { marginHorizontal: -space.lg },
});
