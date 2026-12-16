import { useEffect, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import {
  levelLabels,
  NOTIFICATION_LEVELS,
  type NotificationLevel,
  type RoomNotificationLevel,
} from "../../shared/communication/notifications";
import { loadRoomLevel, saveRoomLevel } from "./notifications";

/**
 * T026.01 on mobile: this person's notification level for one room. A room
 * the person can no longer read answers 404 and the setting is not shown.
 */
export default function RoomNotificationSettings({
  company,
  conversationId,
}: {
  company: string;
  conversationId: string;
}) {
  const [level, setLevel] = useState<RoomNotificationLevel | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    loadRoomLevel(company, conversationId)
      .then((v) => {
        if (current) setLevel(v);
      })
      .catch(() => {
        if (current) setLevel(null);
      });
    return () => {
      current = false;
    };
  }, [company, conversationId]);
  if (!level) return null;
  async function change(next: NotificationLevel | "default") {
    setSaving(true);
    setError("");
    try {
      setLevel(await saveRoomLevel(company, conversationId, next));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const selected = level.explicit ? level.level : "default";
  const choices: (NotificationLevel | "default")[] = ["default", ...NOTIFICATION_LEVELS];
  return (
    <Box>
      <Text accessibilityRole="header" style={ui.name}>
        Notifications for this conversation
      </Text>
      <Text style={ui.subtitle}>
        Personal mentions always reach you, even when muted. Do not disturb pauses every alert.
      </Text>
      {choices.map((choice) => {
        const title =
          choice === "default" ? `Default (${levelLabels[level.default]})` : levelLabels[choice];
        return (
          <Action
            key={choice}
            title={title}
            selected={choice === selected}
            busy={saving}
            onPress={() => void change(choice)}
          />
        );
      })}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.subtitle}>
          {error}
        </Text>
      )}
    </Box>
  );
}
