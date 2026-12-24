// M7-T06.4: "2 waiting messages sent", once, when the last waiting message of the chat has arrived.
import { useEffect } from "react";
import { offlineStore } from "../../../../../shared/communication/offline";
import { useMessage } from "../../../ui/Message";

export function useSentNotice(conversation: string) {
  const say = useMessage();
  useEffect(() => {
    let sent = 0;
    return offlineStore.onDelivered((item) => {
      if (item.conversationId !== conversation) return;
      sent++;
      if (offlineStore.items(conversation).some((one) => one.state !== "failed")) return;
      say({ kind: "done", title: sent === 1 ? "1 waiting message sent" : `${sent} waiting messages sent` });
      sent = 0;
    });
  }, [conversation, say]);
}
