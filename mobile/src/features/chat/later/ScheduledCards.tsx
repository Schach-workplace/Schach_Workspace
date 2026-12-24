// No drawing: follows Tasks
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { messagePreview } from "../../../../../shared/communication/richText";
import type { ScheduledMessage } from "../../../../../shared/communication/scheduling";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { copyText } from "../../../ui/copyText";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Meta } from "../../../ui/Meta";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { splitSentence } from "../../shell/messages";
import { ScheduleSheet } from "./ScheduleSheet";
import { notSentWords, sendTimeWords } from "./times";
import { loadSchedules, scheduleActions } from "./useSchedule";

export type ScheduledCardsProps = {
  company: string;
  storeKey: string; // of scheduledStore
  rows: readonly ScheduledMessage[];
  canEdit: (row: ScheduledMessage) => boolean; // whoever cannot write in the chat can only cancel
  chatName?: (row: ScheduledMessage) => string; // in the list of all chats
  onOpenChat?: (conversationId: string) => void;
};

// The messages that wait, and those that were not sent with the reason
export function ScheduledCards({ company, storeKey, rows, canEdit, chatName, onOpenChat }: ScheduledCardsProps) {
  const say = useMessage();
  const actions = scheduleActions(company, storeKey, () => loadSchedules(company, storeKey));
  const [editing, setEditing] = useState<ScheduledMessage | null>(null);
  const [cancelling, setCancelling] = useState<ScheduledMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const now = new Date();

  async function cancel(row: ScheduledMessage) {
    setBusy(true);
    const { ok, text: words } = await actions.cancel(row);
    setBusy(false);
    if (!ok) return setError(words);
    setCancelling(null);
    say({ kind: "done", title: "Message cancelled", detail: "It is not sent." });
  }
  async function hide(row: ScheduledMessage) {
    const { ok, text: words } = await actions.hide(row);
    if (!ok)
      say({ kind: "failed", ...splitSentence(words), action: { label: "Try again", onPress: () => void hide(row) } });
  }

  return (
    <View style={styles.cards}>
      {rows.map((row) => {
        const words = messagePreview(row.body, { format: row.format }, 160) || "Message";
        const failed = row.status === "failed";
        return (
          <Card key={row.id} testID="scheduled-message">
            {chatName ? <Text style={styles.chat}>{`To ${chatName(row)}`}</Text> : null}
            <Text style={styles.words}>{words}</Text>
            {failed ? (
              <>
                <Meta icon={icons.missing} late>
                  Not sent
                </Meta>
                <Text style={styles.reason}>{notSentWords(row.failureReason)}</Text>
              </>
            ) : (
              <Meta icon={icons.sendLater}>{sendTimeWords(row.sendAt, row.timeZone, now)}</Meta>
            )}
            <View style={styles.buttons}>
              {failed ? (
                <>
                  <Button kind="line" label="Copy text" icon={icons.copy} onPress={() => void copyText(row.body, "Text", say)} />
                  <Button kind="line" label="Hide" spokenLabel={`Hide ${words}`} onPress={() => void hide(row)} />
                </>
              ) : (
                <>
                  {canEdit(row) ? (
                    <Button
                      kind="line"
                      label="Edit"
                      icon={icons.edit}
                      spokenLabel={`Edit ${words}`}
                      onPress={() => setEditing(row)}
                    />
                  ) : null}
                  <Button
                    kind="line"
                    label="Cancel"
                    spokenLabel={`Cancel ${words}`}
                    onPress={() => {
                      setError("");
                      setCancelling(row);
                    }}
                  />
                </>
              )}
            </View>
            {onOpenChat && row.roomAccessible !== false ? (
              <TextButton label="Open the chat" onPress={() => onOpenChat(row.conversationId)} style={styles.open} />
            ) : null}
          </Card>
        );
      })}

      {editing ? (
        <ScheduleSheet
          key={editing.id}
          message={editing}
          row={editing}
          onClose={() => setEditing(null)}
          onSubmit={async (when, body) => {
            const { ok, text: words } = await actions.edit(editing, when, body);
            setEditing(null);
            say({ kind: ok ? "done" : "info", ...(ok ? { title: "Message changed" } : splitSentence(words)) });
          }}
        />
      ) : null}
      <ConfirmSheet
        open={!!cancelling}
        title="Do not send this message?"
        detail="It is thrown away. Copy the text first if you still need it."
        confirmLabel="Do not send"
        cancelLabel="Keep it"
        danger
        busy={busy}
        busyLabel="Cancelling…"
        error={error || undefined}
        onConfirm={() => cancelling && void cancel(cancelling)}
        onClose={() => setCancelling(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  cards: { gap: space.md, padding: space.lg },
  chat: { ...text.metaStrong, color: color.sub },
  words: { ...text.body, color: color.ink },
  reason: { ...text.note, color: color.ink },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.near },
  open: { alignSelf: "flex-start" },
});
