import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePressOnce } from "../../../ui/Button";
import { icons, type AppIcon } from "../../../ui/icons";
import { color, size, space, stroke, text } from "../../../ui/theme";

export type ViewerBarProps = {
  // A button without its function is not shown
  onReply?: () => void;
  onForward?: () => void;
  onSave?: () => void;
  saving?: boolean;
};

const WIDTH = 70;
const HEIGHT = 58;

// The charcoal bar under a photo or a file
export function ViewerBar({ onReply, onForward, onSave, saving = false }: ViewerBarProps) {
  const { bottom } = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(bottom, space.block) }]}>
      {onReply ? <BarButton id="viewer-reply" icon={icons.reply} label="Reply" onPress={onReply} /> : null}
      {onForward ? <BarButton id="viewer-forward" icon={icons.forward} label="Forward" onPress={onForward} /> : null}
      {onSave ? (
        <BarButton
          id="viewer-save"
          icon={icons.save}
          label={saving ? "Saving…" : "Save"}
          busy={saving}
          onPress={onSave}
        />
      ) : null}
    </View>
  );
}

type BarButtonProps = { id: string; icon: AppIcon; label: string; busy?: boolean; onPress: () => void };

function BarButton({ id, icon: Icon, label, busy = false, onPress }: BarButtonProps) {
  const press = usePressOnce(onPress, busy);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-busy={busy}
      testID={id}
      style={({ pressed }) => [styles.button, pressed && !busy && styles.pressed]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={color.onBar} />
      ) : (
        <Icon size={size.topBarIcon} color={color.onBar} strokeWidth={stroke.icon} />
      )}
      <Text style={styles.word}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    justifyContent: "space-around",
    backgroundColor: color.bar,
    paddingTop: space.sm,
    paddingHorizontal: space.near,
  },
  button: { minWidth: WIDTH, minHeight: HEIGHT, flexShrink: 1, alignItems: "center", justifyContent: "center", gap: space.xs },
  word: { ...text.metaStrong, color: color.onBar, textAlign: "center" },
  pressed: { opacity: 0.6 },
});
