import { Linking, StyleSheet, View } from "react-native";
import { icons } from "../../../ui/icons";
import { PermissionCard } from "../../../ui/PermissionCard";
import { Sheet } from "../../../ui/Sheet";
import { space } from "../../../ui/theme";

export type MicrophoneOffSheetProps = { open: boolean; onClose: () => void };

// The phone does not allow the microphone. Only its settings can change that.
export function MicrophoneOffSheet({ open, onClose }: MicrophoneOffSheetProps) {
  return (
    <Sheet open={open} title="Voice note" onClose={onClose}>
      <View style={styles.content}>
        <PermissionCard
          icon={icons.micOff}
          title="The microphone is off for this app"
          detail="Turn it on in Settings to record a voice note."
          onOpenSettings={() => {
            onClose();
            void Linking.openSettings();
          }}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.xs, paddingHorizontal: space.lg },
});
