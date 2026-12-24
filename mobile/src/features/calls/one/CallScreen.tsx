// M8-T04.2: the page of a running call: bar, middle, round buttons. The middle is a VoiceStage or a VideoStage.
// Notices and open panels float over the middle, so its size never changes.
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { CallNotice, type CallNoticeData } from "../../../ui/CallNotice";
import { color } from "../../../ui/theme";
import { CallTopBar, type CallTopBarProps } from "../parts/CallTopBar";

export type CallScreenProps = Omit<CallTopBarProps, "subtitle"> & {
  video: boolean;
  /** "4:12". "" until the time is known. */
  clock: string;
  /** My own connection is lost and comes back. */
  reconnecting?: boolean;
  /** Under the bar: the sign of a recording. */
  banner?: ReactNode;
  stage: ReactNode;
  /** Over the round buttons: what people say. */
  captions?: ReactNode;
  notices: readonly CallNoticeData[];
  /** What Sound and More open. */
  panel?: ReactNode;
  controls: ReactNode;
};

/** "4:12, voice call". Without a time, or while the connection comes back: "Connecting, …". */
export const callLine = (video: boolean, clock: string, reconnecting: boolean): string =>
  [reconnecting || !clock ? "Connecting" : "", clock, video ? "video call" : "voice call"].filter(Boolean).join(", ");

export function CallScreen({ video, clock, reconnecting = false, banner, stage, captions, notices, panel, controls, ...bar }: CallScreenProps) {
  return (
    <View testID="call-screen" style={styles.page}>
      <CallTopBar {...bar} subtitle={callLine(video, clock, reconnecting)} />
      {banner}
      <View style={styles.middle}>
        {stage}
        <CallNotice notices={notices} low={!video} />
        {panel}
      </View>
      {captions}
      {controls}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bar },
  middle: { flex: 1 },
});
