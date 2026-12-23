// Connect 2.0 T024: queued and failed sends above a composer, and the notices
// that explain removed sends. A failed send stays until the user shares,
// edits, retries or discards it; nothing queued is dropped silently.
// The logic is in features/shell/useWaitingItems.ts; this is only the old view.
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { noticeText } from "../../shared/communication/offline";
import { useWaitingItems, useWaitingNotices } from "./features/shell/useWaitingItems";

export { useOfflineStatus } from "./features/shell/useWaitingItems";

export function QueuedMessages({ conversationId, threadRootId = "" }: { conversationId: string; threadRootId?: string }) {
  const waiting = useWaitingItems(conversationId, threadRootId);
  if (!waiting.items.length) return null;
  return (
    <Box accessibilityLabel="Messages waiting to send">
      {waiting.items.map((row) => (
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
              onPress={() => waiting.share(row.text)}
            />
          )}
          {row.canEdit && (
            <Action
              quiet
              title="Edit"
              onPress={() => waiting.edit(row.id)}
            />
          )}
          {row.canRetry && <Action quiet title="Retry" onPress={() => waiting.retry(row.id)} />}
          {row.canCancel && <Action quiet title="Cancel" onPress={() => waiting.cancel(row.id)} />}
          {row.canDiscard && <Action quiet title="Discard" onPress={() => waiting.discard(row.id)} />}
        </Box>
      ))}
      {!!waiting.problem && (
        <Text accessibilityRole="alert" style={ui.error}>
          {waiting.problem}
        </Text>
      )}
    </Box>
  );
}

export function OfflineNotices() {
  const { notices, dismiss } = useWaitingNotices();
  if (!notices.length) return null;
  return (
    <Box>
      {notices.map((notice) => (
        <Box key={notice.id} style={ui.quote}>
          <Text accessibilityLiveRegion="polite">{noticeText(notice)}</Text>
          <Action quiet title="Dismiss" onPress={() => dismiss(notice.id)} />
        </Box>
      ))}
    </Box>
  );
}
