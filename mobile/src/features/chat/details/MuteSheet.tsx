import { StyleSheet, Text } from "react-native";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { splitSentence } from "../../shell/messages";
import { useRoomAlerts, type AlertChoice } from "../logic/useRoomAlerts";

export type MuteSheetProps = {
  open: boolean;
  onClose: () => void;
  company: string;
  conversation: string;
};

// The same words as in the menu of the chat
const CHOICES: { value: AlertChoice; label: string; detail?: string; told: string }[] = [
  { value: "all", label: "All messages", told: "Alerts for all messages" },
  { value: "mentions", label: "Only when I am mentioned", detail: "Also for answers you follow", told: "Alerts only when you are mentioned" },
  { value: "mute", label: "Nothing", told: "Alerts are off" },
  { value: "default", label: "Same as in my settings", told: "Alerts as in your settings" },
];

// M7-T13.1: how loud this chat is for this person
export function MuteSheet({ open, onClose, company, conversation }: MuteSheetProps) {
  const say = useMessage();
  const { level, failed, saving, save } = useRoomAlerts(company, conversation, open);
  const chosen: AlertChoice | undefined =
    level ? (!level.explicit || level.level === "implicit" ? "default" : level.level) : undefined;

  async function choose({ value, told }: (typeof CHOICES)[number]) {
    try {
      await save(value);
      onClose();
      say({ kind: "done", title: told });
    } catch (error) {
      say({ kind: "failed", ...splitSentence((error as Error).message) });
    }
  }

  return (
    <Sheet open={open} title="Alerts of this chat" onClose={onClose} busy={saving}>
      <Text style={styles.hint}>A message that mentions you still arrives.</Text>
      {level ? (
        CHOICES.map((choice) => (
          <RadioRow
            key={choice.value}
            label={choice.label}
            detail={choice.detail}
            selected={choice.value === chosen}
            onPress={() => void choose(choice)}
          />
        ))
      ) : failed ? (
        <Notice kind="red" text="The alerts could not be read. Close this and try again." />
      ) : (
        <Loading label="Reading the alerts" />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  hint: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.sm },
});
