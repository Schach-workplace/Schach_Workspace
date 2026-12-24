// The one line of progress while a file is checked and read, or the one thing that the person does next.
import { Linking, StyleSheet, Text, View } from "react-native";
import { icons, type AppIcon } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { PermissionCard } from "../../../ui/PermissionCard";
import { ScreenState, type StateAction } from "../../../ui/ScreenState";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { NEXT_WORDS, READING, type ReadingNext, type ReadingState } from "./useReceiptReader";

const ICON: Partial<Record<ReadingState, AppIcon>> = {
  gone: icons.lock,
  photo: icons.photo,
  file: icons.upload,
  rejected: icons.refused,
  ask: icons.expense,
  ready: icons.done,
  made: icons.done,
  off: icons.expense,
  byHand: icons.document,
  full: icons.document,
  offline: icons.offline,
};
const NEXT_ICON: Record<Exclude<ReadingNext, "wait">, AppIcon> = {
  tryAgain: icons.retry,
  takePhoto: icons.photo,
  chooseFile: icons.upload,
  startAgain: icons.retry,
  read: icons.review,
  check: icons.check,
  newExpense: icons.add,
  finance: icons.finance,
};

export type ReadingViewProps = {
  state: ReadingState;
  words?: { title?: string; detail?: string }; // other words than those of a receipt
  slow?: boolean; // it takes longer than usual
  onNext: (next: Exclude<ReadingNext, "wait">) => void;
  second?: StateAction; // quiet: remove the file, or fill the form by hand
};

export function ReadingView({ state, words, slow = false, onNext, second }: ReadingViewProps) {
  const { next, ...usual } = READING[state];
  const { title, detail } = { ...usual, ...words };
  if (next === "wait")
    return (
      <View testID="reading-progress" style={styles.waits}>
        <Loading label={title} />
        {slow ? (
          <Text accessibilityLiveRegion="polite" style={styles.slow}>
            This takes longer than usual. You can leave this page and come back later.
          </Text>
        ) : null}
        {second ? <TextButton {...second} style={styles.second} /> : null}
      </View>
    );
  if (state === "camera")
    return (
      <View style={styles.camera}>
        <PermissionCard icon={icons.photo} title={title} detail={detail} onOpenSettings={() => void Linking.openSettings()} />
        <TextButton label={NEXT_WORDS[next]} icon={NEXT_ICON[next]} onPress={() => onNext(next)} />
        {second ? <TextButton {...second} /> : null}
      </View>
    );
  return (
    <ScreenState
      icon={ICON[state] ?? icons.failed}
      title={title}
      detail={detail}
      action={{ label: NEXT_WORDS[next], icon: NEXT_ICON[next], onPress: () => onNext(next) }}
      secondAction={second}
    />
  );
}

const styles = StyleSheet.create({
  waits: { flexGrow: 1, justifyContent: "center", padding: space.lg, gap: space.md },
  slow: { ...text.note, color: color.sub, textAlign: "center" },
  second: { alignSelf: "center" },
  camera: { padding: space.lg, gap: space.md, alignItems: "flex-start" },
});
