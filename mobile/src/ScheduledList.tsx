// Connect 2.0 T027.01–02 on mobile: the sender's schedules, of one room
// (above the composer, also read-only rooms) or of every room (overview).
// Free of expo-crypto so the conversation list can import it.
import { useMemo, useState } from "react";
import { Share } from "react-native";
import { Box, Text } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { messagePreview } from "../../shared/communication/richText";
import {
  describeScheduleTime,
  deviceTimeZone,
  localTimeIn,
  roomSchedules,
  scheduledOverview,
  scheduledRoomLabel,
  scheduleFailureText,
  type ScheduledMessage,
} from "../../shared/communication/scheduling";
import { scheduleActions, useScheduledMessages } from "./features/chat/later/useSchedule";
import type { Conversation } from "./Workspace";
import { ScheduleSheet } from "./ScheduleSheet";

export { useScheduledMessages };

/** The room's pending and failed schedules, above the composer. */
export function ScheduledMessages({
  company,
  storeKey,
  rows,
  conversationId,
  reload,
  editable = true,
  roomLabel,
  onOpenRoom,
  emptyText,
}: {
  company: string;
  storeKey: string;
  rows: readonly ScheduledMessage[];
  /** One room's list; omitted for the overview of every room. */
  conversationId?: string;
  reload: () => Promise<void>;
  /** False where the sender cannot post (edit would be refused). */
  editable?: boolean;
  /** Overview: where each schedule goes (never names a lost room). */
  roomLabel?: (row: ScheduledMessage) => string;
  onOpenRoom?: (row: ScheduledMessage) => void;
  emptyText?: string;
}) {
  const mine = conversationId ? roomSchedules(rows, conversationId) : scheduledOverview(rows);
  const device = useMemo(() => deviceTimeZone(), []);
  const [editing, setEditing] = useState<ScheduledMessage | null>(null);
  const [notice, setNotice] = useState("");
  if (!mine.length && !notice && !editing) return emptyText ? <Text style={ui.subtitle}>{emptyText}</Text> : null;
  const actions = scheduleActions(company, storeKey, reload);
  return (
    <Box accessibilityLabel="Scheduled messages">
      {mine.map((row) => (
        <Box key={row.id} style={ui.quote}>
          {roomLabel && <Text style={ui.subtitle}>To {roomLabel(row)}</Text>}
          <Text numberOfLines={3}>{messagePreview(row.body, { format: row.format }, 120) || "Message"}</Text>
          {row.status === "failed" ? (
            <Text accessibilityRole="alert" style={ui.error}>
              {scheduleFailureText(row.failureReason)}
            </Text>
          ) : (
            <Text style={ui.subtitle}>
              Scheduled for {describeScheduleTime(row.sendAt, row.timeZone)}
              {row.timeZone !== device ? ` · your time ${localTimeIn(row.sendAt, device).replace("T", " ")}` : ""}
            </Text>
          )}
          <Box layout="row">
            {row.status === "scheduled" ? (
              <>
                {editable && <Action quiet title="Edit" onPress={() => setEditing(row)} />}
                <Action
                  quiet
                  title="Cancel schedule"
                  onPress={() => {
                    setNotice("");
                    void actions.cancel(row).then(({ text }) => setNotice(text));
                  }}
                />
              </>
            ) : (
              <>
                <Action
                  quiet
                  title="Share text"
                  onPress={() => {
                    Share.share({ message: row.body }).catch(() => setNotice("Sharing is not available."));
                  }}
                />
                <Action
                  quiet
                  title="Dismiss"
                  onPress={() => {
                    void actions.hide(row).then(({ ok, text }) => {
                      if (!ok) setNotice(text);
                    });
                  }}
                />
              </>
            )}
            {onOpenRoom && row.roomAccessible !== false && (
              <Action quiet title="Open conversation" onPress={() => onOpenRoom(row)} />
            )}
          </Box>
        </Box>
      ))}
      {!!notice && <Text accessibilityLiveRegion="polite" style={ui.subtitle}>{notice}</Text>}
      {editing && (
        <ScheduleSheet
          title="Edit scheduled message"
          row={editing}
          onClose={() => setEditing(null)}
          onSubmit={async (value, body) => {
            const { text } = await actions.edit(editing, value, body);
            setNotice(text);
            setEditing(null);
          }}
        />
      )}
    </Box>
  );
}

/**
 * "Scheduled messages": every room's pending and failed schedules, reachable
 * from the conversation list, so a schedule in a room the sender can no
 * longer open (or post in) can still be read, cancelled or dismissed.
 */
export function ScheduledOverviewSheet({
  company,
  userId,
  rooms,
  label,
  onOpen,
  onClose,
}: {
  company: string;
  userId: string;
  rooms: readonly Conversation[];
  label: (room: Conversation) => string;
  onOpen: (conversationId: string) => void;
  onClose: () => void;
}) {
  const { key, rows, reload } = useScheduledMessages(company, userId, true);
  return (
    <Sheet title="Scheduled messages" onClose={onClose}>
      <Text style={ui.subtitle}>Your pending and failed scheduled messages in every conversation. Only you see them.</Text>
      <ScheduledMessages
        company={company}
        storeKey={key}
        rows={rows}
        reload={reload}
        editable={false}
        roomLabel={(row) => {
          const room = rooms.find((r) => r.id === row.conversationId);
          return scheduledRoomLabel(row, room ? label(room) : undefined);
        }}
        onOpenRoom={(row) => onOpen(row.conversationId)}
        emptyText="No scheduled or failed messages."
      />
    </Sheet>
  );
}
