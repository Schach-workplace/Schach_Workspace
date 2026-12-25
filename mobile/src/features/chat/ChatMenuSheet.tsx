import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { RadioRow } from "../../ui/RadioRow";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { splitSentence } from "../shell/messages";
import { useRoomAlerts, type AlertChoice } from "./logic/useRoomAlerts";

export type ChatMenuSheetProps = {
  open: boolean;
  onClose: () => void;
  company: string;
  conversation: string;
  // A row without its function is not shown: this person may not do it
  onDetails?: () => void;
  onSearch?: () => void;
  onMeeting?: () => void;
  onAskAi?: () => void;
};

const CHOICES: { value: AlertChoice; label: string; detail?: string; told: string }[] = [
  { value: "all", label: "All messages", told: "Alerts for all messages" },
  { value: "mentions", label: "Only when I am mentioned", detail: "Also for answers you follow", told: "Alerts only when you are mentioned" },
  { value: "mute", label: "Nothing", told: "Alerts are off" },
  { value: "default", label: "Same as in my settings", told: "Alerts as in your settings" },
];

// The menu behind the three dots of a chat, and the choice of its alerts
export function ChatMenuSheet({ open, onClose, company, conversation, ...rows }: ChatMenuSheetProps) {
  const say = useMessage();
  const alerts = useRoomAlerts(company, conversation, open);
  const [choosing, setChoosing] = useState(false);
  const { level } = alerts;
  const muted = level?.level === "mute";
  const chosen: AlertChoice | undefined =
    level ? (level.explicit && level.level !== "implicit" && level.level) || "default" : undefined;

  const close = () => {
    setChoosing(false);
    onClose();
  };
  const go = (to: () => void) => () => {
    close();
    to();
  };
  async function choose({ value, told }: (typeof CHOICES)[number]) {
    try {
      await alerts.save(value);
      close();
      say({ kind: "done", title: told });
    } catch (error) {
      say({ kind: "failed", ...splitSentence((error as Error).message) });
    }
  }

  return (
    <Sheet open={open} title={choosing ? "Alerts of this chat" : "Chat menu"} onClose={close} busy={alerts.saving}>
      {choosing ? (
        <>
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
          ) : alerts.failed ? (
            <Notice kind="red" text="The alerts could not be read. Close this and try again." />
          ) : (
            <Loading label="Reading the alerts" />
          )}
        </>
      ) : (
        <>
          {rows.onDetails ? (
            <MenuRow icon={icons.info} label="Chat details" onPress={go(rows.onDetails)} testID="chat-menu-details" />
          ) : null}
          {rows.onSearch ? (
            <MenuRow icon={icons.search} label="Search in chat" onPress={go(rows.onSearch)} testID="chat-menu-search" />
          ) : null}
          <MenuRow
            icon={icons.pauseAlerts}
            label="Mute alerts"
            detail={muted ? "Alerts are off" : undefined}
            onPress={() => setChoosing(true)}
            testID="chat-menu-mute"
          />
          {rows.onMeeting ? (
            <MenuRow
              icon={icons.newMeeting}
              label="Schedule a meeting"
              onPress={go(rows.onMeeting)}
              testID="chat-menu-meeting"
            />
          ) : null}
          {rows.onAskAi ? (
            <MenuRow icon={icons.askAi} label="Ask AI" onPress={go(rows.onAskAi)} testID="chat-menu-ai" />
          ) : null}
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  hint: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.sm },
});
