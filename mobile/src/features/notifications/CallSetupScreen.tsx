// M10-T06.3: "Calls on this phone". The person sees in one look if calls can ring, and what to switch on.
import { Platform, StyleSheet, Text, View } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { IconBox, type Tone } from "../../ui/IconBox";
import { icons, type AppIcon } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Notice, type NoticeProps } from "../../ui/Notice";
import { color, size, space, stroke, text, tone } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { PageFrame } from "../shell/PageFrame";
import { useCallReadiness, type Readiness, type ReadinessId, type ReadinessRow, type Verdict } from "./useCallReadiness";

const ROWS: Record<ReadinessId, { icon: AppIcon; title: string; second: string; off: string }> = {
  alerts: {
    icon: icons.inbox,
    title: "Notifications",
    second: "Shows calls and messages",
    off: "Shows calls and messages. It is off now.",
  },
  lockScreen: {
    icon: icons.thisPhone,
    title: "Show calls on the lock screen",
    second: "A call fills the screen of the locked phone",
    off: "Android asks for this once. It is off now.",
  },
  microphone: {
    icon: icons.micOn,
    title: "Microphone",
    second: "So other people can hear you",
    off: "So other people can hear you. It is off now.",
  },
  camera: {
    icon: icons.cameraOn,
    title: "Camera",
    second: "Only used when you turn it on",
    off: "Only used when you turn it on. It is off now.",
  },
};
const STATE = {
  on: { of: "green", icon: icons.done, word: "On" },
  off: { of: "red", icon: icons.refused, word: "Off" },
  unknown: { of: "grey", icon: icons.question, word: "Not known" },
} as const satisfies Record<ReadinessRow["state"], { of: Tone; icon: AppIcon; word: string }>;

function verdictNotice(verdict: Verdict, offCount: number): NoticeProps {
  const turnOn = `Turn on the ${offCount > 1 ? "items" : "item"} marked red.`;
  switch (verdict) {
    case "viewer":
      return { icon: icons.info, text: "With your role calls do not ring. Meetings never ring, they send a reminder." };
    case "server":
      return {
        kind: "red",
        icon: icons.pauseAlerts,
        text: "Calls cannot ring while the app is closed. Your company has not switched this on yet.",
      };
    case "noRing":
      return { kind: "red", icon: icons.pauseAlerts, text: `Calls cannot ring while the app is closed. ${turnOn}` };
    case "notHeard":
      return { kind: "red", icon: icons.micOff, text: `Calls can ring, but other people cannot hear you. ${turnOn}` };
    case "notSeen":
      return { kind: "red", icon: icons.cameraOff, text: `Calls can ring, but other people cannot see you. ${turnOn}` };
    case "notification":
      return { icon: icons.info, text: "Everything is on. This phone shows a call as a notification, without the call screen." };
    case "unknown":
      return { icon: icons.question, text: "This phone does not say if everything is on." };
    case "ready":
      return { kind: "green", text: "This phone is ready for calls. Everything is on." };
  }
}

export function CallSetupScreen() {
  const { readiness, busy, turnOn, openSettings } = useCallReadiness();
  const first = readiness?.verdict === "server" ? null : readiness?.first;
  const inApp = !!readiness?.firstInApp;
  return (
    <PageFrame
      page="/call-setup"
      title="Calls on this phone"
      offlineTitle="This page needs internet"
      testID="call-setup"
      strip={
        first ? (
          <ActionStrip>
            <Button
              kind="primary"
              icon={inApp ? ROWS[first.id].icon : icons.settings}
              label={inApp ? `Turn on ${ROWS[first.id].title.toLowerCase()}` : "Open phone settings"}
              busy={busy}
              onPress={() => (inApp ? turnOn(first.id) : openSettings(first))}
              testID="call-setup-fix"
            />
          </ActionStrip>
        ) : undefined
      }
    >
      {readiness ? (
        <Checks readiness={readiness} onFix={(row) => (row.canAsk ? turnOn(row.id) : openSettings(row))} />
      ) : (
        <Loading label="Checking this phone" />
      )}
    </PageFrame>
  );
}

function Checks({ readiness, onFix }: { readiness: Readiness; onFix: (row: ReadinessRow) => void }) {
  const { rows, verdict } = readiness;
  const { large } = useTextSize();
  const offCount = rows.filter(({ state }) => state === "off").length;
  // Red asks the person to do something. When only the company can change it, nothing is red
  const quiet = verdict === "server";
  return (
    <>
      <View style={styles.notice}>
        <Notice {...verdictNotice(verdict, offCount)} />
      </View>
      {rows.map((row) => {
        const { icon, title, second, off } = ROWS[row.id];
        const { of, word } = STATE[row.state];
        const words = row.state === "off" ? off : second;
        const shade = quiet && row.state === "off" ? "grey" : of;
        const state = <StateWord state={row.state} of={shade} />;
        return (
          <ListRow
            key={row.id}
            title={title}
            // Large words need the whole width, so the state goes under them
            second={
              large ? (
                <View style={styles.under}>
                  <Text style={styles.words}>{words}</Text>
                  {state}
                </View>
              ) : (
                words
              )
            }
            // The design draws this box 46 wide, with 14 above and below
            lead={
              <View style={styles.box}>
                <IconBox icon={icon} of={shade} box={size.button} />
              </View>
            }
            trail={large ? undefined : state}
            spokenLabel={`${title}, ${word}. ${words}`}
            onPress={row.state === "off" && !quiet ? () => onFix(row) : undefined}
            testID={`call-setup-${row.id}`}
          />
        );
      })}
      <Text style={styles.note}>
        Do Not Disturb and silent mode are set in your phone, not here. They can still stop a call from ringing.
      </Text>
      {Platform.OS === "android" ? (
        <Text style={[styles.note, styles.more]}>
          If calls still do not ring, allow Workplace to run in the background in your phone settings.
        </Text>
      ) : null}
    </>
  );
}

function StateWord({ state, of }: { state: ReadinessRow["state"]; of: Tone }) {
  const { icon: Icon, word } = STATE[state];
  const [ink] = tone[of];
  return (
    <View style={styles.state}>
      <View aria-hidden>
        <Icon size={size.fieldIcon} color={ink} strokeWidth={stroke.icon} />
      </View>
      <Text style={[styles.word, { color: ink }]}>{word}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { padding: space.lg },
  box: { paddingVertical: space.xxs },
  // The word ends 16 from the edge, an arrow would end at 12
  state: { flexDirection: "row", alignItems: "center", gap: space.snug, marginRight: space.xs },
  word: { ...text.label, flexShrink: 1 },
  under: { flexShrink: 1, gap: space.xs },
  words: { ...text.meta, color: color.sub },
  note: { ...text.note, color: color.sub, padding: space.lg },
  more: { paddingTop: 0 },
});
