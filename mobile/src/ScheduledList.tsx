// Connect 2.0 T027.01–02 on mobile: the sender's schedules, of one room
// (above the composer, also read-only rooms) or of every room (overview).
// Free of expo-crypto so the conversation list can import it.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Share } from "react-native";
import { Box, Text } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { client, NativeApiError } from "./client";
import { messagePreview } from "../../shared/communication/richText";
import {
  describeScheduleTime,
  deviceTimeZone,
  localTimeIn,
  roomSchedules,
  scheduledOverview,
  scheduledRoomLabel,
  scheduleConflictText,
  scheduleEditRequest,
  scheduleFailureText,
  scheduledCancelPath,
  scheduledDismissPath,
  scheduledEditPath,
  scheduledListPath,
  scheduledStore,
  type ScheduledMessage,
} from "../../shared/communication/scheduling";
import type { Conversation } from "./Workspace";
import { ScheduleSheet } from "./ScheduleSheet";

const companyPath = (company: string, path: string) => `/companies/${encodeURIComponent(company)}${path}`;

/** Loads the signed-in user's schedules into the shared store. */
export function useScheduledMessages(company: string, userId: string, enabled: boolean) {
  const key = scheduledStore.key(company, userId);
  const rows = useSyncExternalStore(scheduledStore.subscribe, () => scheduledStore.get(key));
  const reload = useCallback(async () => {
    const answer = await client.request<{ scheduledMessages: ScheduledMessage[] }>(
      companyPath(company, scheduledListPath()),
    );
    scheduledStore.set(key, answer.scheduledMessages ?? []);
  }, [company, key]);
  useEffect(() => {
    if (!enabled || !company || !userId) return;
    void reload().catch(() => {});
    const timer = setInterval(() => void reload().catch(() => {}), 30_000);
    return () => clearInterval(timer);
  }, [enabled, company, userId, reload]);
  return { key, rows, reload };
}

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
  async function lostRace(e: unknown) {
    if (e instanceof NativeApiError && e.status === 409) {
      setNotice(scheduleConflictText(e.code));
      await reload().catch(() => {});
      return;
    }
    throw e;
  }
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
                    client
                      .request<{ scheduledMessage: ScheduledMessage }>(companyPath(company, scheduledCancelPath(row.id)), "POST", {
                        expectedVersion: row.version,
                      })
                      .then((answer) => {
                        scheduledStore.upsert(storeKey, answer.scheduledMessage);
                        setNotice("Scheduled message cancelled.");
                      })
                      .catch((e) => lostRace(e).catch((err: Error) => setNotice(err.message)));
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
                    client
                      .request(companyPath(company, scheduledDismissPath(row.id)), "POST", {})
                      .then(() => scheduledStore.remove(storeKey, row.id))
                      .catch((e: Error) => setNotice(e.message));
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
            try {
              const answer = await client.request<{ scheduledMessage: ScheduledMessage }>(
                companyPath(company, scheduledEditPath(editing.conversationId, editing.id)),
                "PATCH",
                scheduleEditRequest(editing, { body, local: value.local, zone: value.zone, choice: value.choice }),
              );
              scheduledStore.upsert(storeKey, answer.scheduledMessage);
              setNotice("Scheduled message updated.");
            } catch (e) {
              await lostRace(e);
            }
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
