// M7-T06.1 (G-CHAT-C24): how loud one chat is for this person.
import { useEffect, useState } from "react";
import type { NotificationLevel, RoomNotificationLevel } from "../../../../../shared/communication/notifications";
import { loadRoomLevel, saveRoomLevel } from "../../../notifications";

export type AlertChoice = NotificationLevel | "default";

/** @param open reads the choice again each time the menu opens. */
export function useRoomAlerts(company: string, conversation: string, open: boolean) {
  const key = company + ":" + conversation;
  const [known, setKnown] = useState<{ key: string; value: RoomNotificationLevel } | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !conversation) return;
    let current = true;
    loadRoomLevel(company, conversation)
      .then((value) => {
        if (!current) return;
        setKnown({ key, value });
        setFailed(false);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [company, conversation, key, open]);

  return {
    /** Null: not known (yet). */
    level: known?.key === key ? known.value : null,
    failed,
    saving,
    /** Throws when the server does not take it. */
    async save(choice: AlertChoice) {
      setSaving(true);
      try {
        const value = await saveRoomLevel(company, conversation, choice);
        setKnown({ key, value });
      } finally {
        setSaving(false);
      }
    },
  };
}
