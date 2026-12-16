import { useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import {
  dndUntil,
  reasonLabels,
  type NotificationItem,
} from "../../shared/communication/notifications";
import { markNotificationsRead, setDnd, useNotificationCenter } from "./notifications";

function when(value: string) {
  const time = Date.parse(value);
  return Number.isFinite(time)
    ? new Date(time).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
    : "";
}

/**
 * T026 on mobile: do not disturb and the recent notifications of this
 * company. Items carry ids and a reason only; the room name comes from the
 * rooms this session can list, and opening one re-authorizes it first.
 */
export default function NotificationCenterPanel({
  company,
  userId,
  enabled,
  roomName,
  onOpen,
}: {
  company: string;
  userId: string;
  enabled: boolean;
  roomName: (conversationId: string) => string | undefined;
  onOpen: (item: NotificationItem) => void;
}) {
  const { center, error, refresh } = useNotificationCenter(company, userId, enabled);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setActionError("");
    try {
      await action();
      await refresh();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!center)
    return (
      <Box>
        <Text accessibilityRole={error ? "alert" : undefined} style={ui.subtitle}>
          {error || "Loading notifications…"}
        </Text>
      </Box>
    );
  const dnd = center.dnd;
  const unread = center.items.filter((item) => !item.read).length;
  return (
    <Box>
      <Text accessibilityRole="header" style={ui.name}>
        Do not disturb
      </Text>
      <Text style={ui.subtitle}>
        {dnd.active
          ? dnd.until
            ? `Notifications are paused until ${when(dnd.until)}. Mentions still collect here.`
            : "Notifications are paused until you resume them. Mentions still collect here."
          : "Notifications are on."}
      </Text>
      {dnd.active ? (
        <Action title="Resume notifications" busy={busy} onPress={() => void run(() => setDnd(company, false))} />
      ) : (
        <>
          <Action title="Pause for 1 hour" busy={busy} onPress={() => void run(() => setDnd(company, true, dndUntil(60)))} />
          <Action title="Pause for 8 hours" busy={busy} onPress={() => void run(() => setDnd(company, true, dndUntil(480)))} />
          <Action title="Pause until I resume" busy={busy} onPress={() => void run(() => setDnd(company, true))} />
        </>
      )}
      <Text accessibilityRole="header" style={ui.name}>
        {unread > 0 ? `Recent notifications (${unread} unread)` : "Recent notifications"}
      </Text>
      {unread > 0 && (
        <Action title="Mark all as read" busy={busy} onPress={() => void run(() => markNotificationsRead(company))} />
      )}
      {!!(actionError || error) && (
        <Text accessibilityRole="alert" style={ui.subtitle}>
          {actionError || error}
        </Text>
      )}
      {center.items.length === 0 ? (
        <Text style={ui.subtitle}>Nothing needs you right now.</Text>
      ) : (
        center.items.map((item) => {
          const room = roomName(item.conversationId) ?? "a conversation";
          return (
            <Action
              key={item.eventId}
              title={`${reasonLabels[item.reason]} in ${room}${item.read ? "" : " (unread)"} · ${when(item.createdAt)}`}
              onPress={() => onOpen(item)}
            />
          );
        })
      )}
    </Box>
  );
}
