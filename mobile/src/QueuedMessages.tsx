// Connect 2.0 T024: queued and failed sends above a composer, and the notices
// that explain removed sends. A failed send stays until the user shares,
// edits, retries or discards it; nothing queued is dropped silently.
import { useCallback, useState, useSyncExternalStore } from "react";
import { Share } from "react-native";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { noticeText, offlineStore } from "../../shared/communication/offline";

const subscribe = (listener: () => void) => offlineStore.subscribe(listener);

export function useOfflineStatus() {
  return useSyncExternalStore(subscribe, () => offlineStore.offline);
}

export function QueuedMessages({ conversationId, threadRootId = "" }: { conversationId: string; threadRootId?: string }) {
  const read = useCallback(() => offlineStore.rows(conversationId, threadRootId), [conversationId, threadRootId]);
  const rows = useSyncExternalStore(subscribe, read);
  const [problem, setProblem] = useState("");
  if (!rows.length) return null;
  return (
    <Box accessibilityLabel="Messages waiting to send">
      {rows.map((row) => (
        <Box key={row.id} style={ui.quote}>
          <Text numberOfLines={3}>{row.text}</Text>
          <Text
            style={row.failed ? ui.error : ui.subtitle}
            accessibilityRole={row.failed ? "alert" : undefined}
            accessibilityLiveRegion="polite"
          >
            {row.status}
          </Text>
          {row.failed && (
            <Action
              quiet
              title="Share text"
              onPress={() => {
                Share.share({ message: row.text }).catch(() => setProblem("Sharing is not available."));
              }}
            />
          )}
          {row.canEdit && (
            <Action
              quiet
              title="Edit"
              onPress={() =>
                setProblem(
                  offlineStore.restoreToDraft(row.id)
                    ? ""
                    : "Send or clear the message you are writing, then choose Edit again.",
                )
              }
            />
          )}
          {row.canRetry && <Action quiet title="Retry" onPress={() => offlineStore.retry(row.id)} />}
          {row.canCancel && <Action quiet title="Cancel" onPress={() => offlineStore.cancel(row.id)} />}
          {row.canDiscard && <Action quiet title="Discard" onPress={() => offlineStore.discard(row.id)} />}
        </Box>
      ))}
      {!!problem && (
        <Text accessibilityRole="alert" style={ui.error}>
          {problem}
        </Text>
      )}
    </Box>
  );
}

export function OfflineNotices() {
  const notices = useSyncExternalStore(subscribe, () => offlineStore.notices());
  if (!notices.length) return null;
  return (
    <Box>
      {notices.map((notice) => (
        <Box key={notice.id} style={ui.quote}>
          <Text accessibilityLiveRegion="polite">{noticeText(notice)}</Text>
          <Action quiet title="Dismiss" onPress={() => offlineStore.dismissNotice(notice.id)} />
        </Box>
      ))}
    </Box>
  );
}
