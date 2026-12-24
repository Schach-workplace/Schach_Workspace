import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { roomSchedules, scheduledOverview, scheduledStore } from "../../../../../shared/communication/scheduling";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { Sheet } from "../../../ui/Sheet";
import { space } from "../../../ui/theme";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { ScheduledCards } from "../later/ScheduledCards";
import { phoneZone, whenWords } from "../later/times";
import { useSchedules } from "../later/useSchedule";

export type ScheduledSlotProps = {
  company: string;
  conversation: string;
  offered: boolean; // the server can send messages later
  canWrite: boolean;
};

const messages = (count: number) => `${count} ${count === 1 ? "message" : "messages"}`;

// M7-T18.2, above the message box: "1 message waits until 4:00 pm". The page of the chat reads the list
export function ScheduledSlot({ company, conversation, offered, canWrite }: ScheduledSlotProps) {
  const key = scheduledStore.key(company, useWorkspace().session?.user.id ?? "");
  const all = useSchedules(key);
  const [open, setOpen] = useState(false);
  if (!offered) return null;
  const rows = scheduledOverview(roomSchedules(all, conversation));
  const failed = rows.filter(({ status }) => status === "failed");
  const waiting = rows.filter(({ status }) => status === "scheduled");
  const next = waiting[0] ? whenWords(waiting[0].sendAt, phoneZone(), new Date()).replace(/^Today, /, "") : "";
  const show = { label: "Open", spokenLabel: "Open the messages for later", onPress: () => setOpen(true) };
  return (
    <>
      {failed.length ? (
        <Notice kind="red" text={`${messages(failed.length)} ${failed.length === 1 ? "was" : "were"} not sent.`} action={show} />
      ) : waiting.length ? (
        <Notice
          icon={icons.sendLater}
          text={
            waiting.length === 1 ? `1 message waits until ${next}` : `${messages(waiting.length)} wait. The next is sent: ${next}`
          }
          action={show}
        />
      ) : null}
      <Sheet open={open} title="Messages for later" onClose={() => setOpen(false)}>
        {rows.length ? (
          <ScheduledCards company={company} storeKey={key} rows={rows} canEdit={() => canWrite} />
        ) : (
          <View style={styles.empty}>
            <Notice text="No message waits in this chat now." />
          </View>
        )}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({ empty: { padding: space.lg } });
