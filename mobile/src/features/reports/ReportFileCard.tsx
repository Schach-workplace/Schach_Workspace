// M6-T06.2 (G-KPI-C18, G-KPI-D05): the file of a fixed copy: one line for its state and one button.
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { IconBox, type Tone } from "../../ui/IconBox";
import { icons, type AppIcon } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { color, space, text } from "../../ui/theme";
import type { FileLook, FileStep } from "./copyWords";
import type { ReportCopy } from "./useReportCopy";

const LOOK: Record<FileLook, { icon: AppIcon; of: Tone }> = {
  none: { icon: icons.sheetFile, of: "grey" },
  waiting: { icon: icons.approval, of: "blue" },
  working: { icon: icons.working, of: "blue" },
  ready: { icon: icons.done, of: "green" },
  failed: { icon: icons.failed, of: "red" },
  stopped: { icon: icons.stop, of: "grey" },
  old: { icon: icons.late, of: "red" },
};
const STEP_ICON: Record<FileStep, AppIcon> = { make: icons.sheetFile, stop: icons.stop, share: icons.share };

export type ReportFileCardProps = {
  file: ReportCopy["file"];
  onShare: () => void; // opens the last look before the file leaves the app
};

export function ReportFileCard({ file, onShare }: ReportFileCardProps) {
  const { icon, of } = LOOK[file.look];
  const press = file.step === "share" ? onShare : file.step === "stop" ? file.stop : file.make;
  return (
    <Card strong testID="report-file">
      <Text accessibilityRole="header" style={styles.heading}>
        Your file
      </Text>
      {file.unknown ? (
        file.checking ? (
          <Loading label="Checking your file" />
        ) : (
          <Notice kind="red" text="We could not check your file." action={{ label: "Try again", onPress: file.check }} />
        )
      ) : (
        <>
          <View accessible accessibilityLiveRegion="polite" style={styles.state}>
            <IconBox icon={file.sharing ? icons.save : icon} of={file.sharing ? "blue" : of} />
            <View style={styles.words}>
              <Text testID="report-file-state" style={styles.title}>
                {file.sharing ? "The file comes to your phone" : file.title}
              </Text>
              {file.detail && !file.sharing ? <Text style={styles.detail}>{file.detail}</Text> : null}
            </View>
          </View>
          {file.error ? <Notice kind="red" text={file.error} /> : null}
          {file.sharing ? (
            <Button label="Stop" icon={icons.stop} testID="report-file-button" onPress={file.stopSharing} />
          ) : (
            <Button
              kind={file.step === "stop" ? "line" : "primary"}
              label={file.button}
              icon={STEP_ICON[file.step]}
              busy={file.busy}
              busyLabel="One moment…"
              testID="report-file-button"
              onPress={() => void press()}
            />
          )}
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  heading: { ...text.section, color: color.ink },
  state: { flexDirection: "row", alignItems: "center", gap: space.md },
  words: { flex: 1, minWidth: 0 },
  title: { ...text.rowTitle, color: color.ink },
  detail: { ...text.meta, color: color.sub },
});
