// No drawing: follows MeetingRecap
// What the result of a meeting says about its minutes: still being written, not written, none, off. With minutes to
// read it says who wrote them and what is missing.
import { StyleSheet, View } from "react-native";
import {
  minutesCanRetry,
  MINUTES_RETRY_LABEL,
  minutesLine,
  minutesNote,
  minutesTitle,
  type MeetingMinutes,
  type MinutesState,
} from "../../../../../shared/communication/meetingMinutes";
import { icons, type AppIcon } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { space } from "../../../ui/theme";
import type { MinutesTools } from "./useMeetingMinutes";

const ICON: Record<MinutesState, AppIcon> = {
  off: icons.minutes,
  unavailable: icons.minutes,
  listening: icons.minutes,
  writing: icons.working,
  ready: icons.minutes,
  failed: icons.failed,
  none: icons.minutes,
};

export type MinutesStatusProps = {
  minutes: MeetingMinutes;
  tools: Pick<MinutesTools, "busy" | "problem" | "retry">;
  /** Nothing else is on the page: the words stand in its middle. */
  alone: boolean;
};

export function MinutesStatus({ minutes, tools: { busy, problem, retry }, alone }: MinutesStatusProps) {
  const { state, reason } = minutes;
  const failed = state === "failed";
  const words = (
    state === "ready"
      ? [reason === "too_long" && minutesLine(minutes), minutesNote(minutes)]
      : [minutesLine(minutes), minutesNote(minutes), failed && problem]
  )
    .filter(Boolean)
    .join(" ");
  if (!words) return null;
  const again =
    minutesCanRetry(minutes) && !busy ? { label: MINUTES_RETRY_LABEL, icon: icons.retry, onPress: () => void retry() } : undefined;
  if (alone && state !== "ready")
    return <ScreenState icon={ICON[state]} title={minutesTitle(minutes)} detail={words} action={again} />;
  return (
    <View testID="minutes-status" style={styles.notice}>
      <Notice
        kind={failed ? "red" : "grey"}
        icon={ICON[state]}
        text={words}
        action={again && { ...again, spokenLabel: `${MINUTES_RETRY_LABEL}. Write the minutes` }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: space.lg, paddingTop: space.lg },
});
