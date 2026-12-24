// M10-T03.2: the five groups of alerts in the Android settings of the app (G-NOTIF-D07).
import type * as NotificationTypes from "expo-notifications";

type AlertGroup = {
  id: string;
  name: string;
  importance: "HIGH" | "DEFAULT"; // HIGH may show a banner on top, DEFAULT is a quiet notice
  vibrationPattern?: readonly number[];
};
export type AlertGroupName = "calls" | "messages" | "mentions" | "meetings" | "work";

// Calls and Work keep the ids of the two old groups, so Android gives the old groups the new names. Deleting
// them would lose what the person chose, and alerts of a server that only knows the old ids would land in
// "Miscellaneous".
export const alertGroups: Readonly<Record<AlertGroupName, AlertGroup>> = {
  calls: { id: "schach-incoming-calls", name: "Calls", importance: "HIGH", vibrationPattern: [0, 350, 250, 350] },
  messages: { id: "schach-messages", name: "Messages", importance: "HIGH" },
  mentions: { id: "schach-mentions", name: "Mentions", importance: "HIGH" },
  meetings: { id: "schach-meetings", name: "Meetings", importance: "HIGH" },
  work: { id: "schach-updates", name: "Work", importance: "DEFAULT" },
};
const ALL: readonly AlertGroupName[] = ["calls", "messages", "mentions", "meetings", "work"];

type Channels = Pick<typeof NotificationTypes, "AndroidImportance" | "setNotificationChannelAsync">;

/** Android only. Making a group again changes its name, never what the person chose for it. */
export async function makeAlertGroups(Notifications: Channels, names = ALL) {
  await Promise.all(
    names.map((key) => {
      const { id, name, importance, vibrationPattern } = alertGroups[key];
      return Notifications.setNotificationChannelAsync(id, {
        name,
        importance: Notifications.AndroidImportance[importance],
        ...(vibrationPattern ? { vibrationPattern: [...vibrationPattern] } : {}),
      });
    }),
  );
}
