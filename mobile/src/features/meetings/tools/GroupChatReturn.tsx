// M9-T12.4: stands at the top of the group chat while its meeting or call runs: the orange line with Return, and the
// warning that guests do not see this chat, so that nobody writes here by mistake.
import { StyleSheet, View } from "react-native";
import { CallLine } from "../../../ui/CallLine";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { color, space } from "../../../ui/theme";

export type GroupChatReturnProps = {
  /** "meeting", or an ordinary call */
  of: "meeting" | "call";
  title: string; // the title of the meeting, or "Call with Aditi"
  onReturn: () => void;
};

export function GroupChatReturn({ of, title, onReturn }: GroupChatReturnProps) {
  const meeting = of === "meeting";
  return (
    <View testID="group-chat-return">
      <CallLine
        icon={meeting ? icons.meetings : icons.call}
        title={title}
        text={`You are still in this ${of}`}
        actionLabel="Return"
        onAction={onReturn}
      />
      {meeting ? (
        <View style={styles.warning}>
          <Notice text="This is the group chat. Guests of the meeting do not see it." />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  warning: { padding: space.md, paddingBottom: 0, backgroundColor: color.page },
});
