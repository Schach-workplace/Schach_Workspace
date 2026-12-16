// T026: the app icon badge (the server-computed unread count of this user in
// the open company). Replaceable so tests and Expo Go need no native module.
let shownBadge = 0;
export const appBadge = {
  set: async (count: number) => {
    // Expo Go has no native notification module: never load it there.
    const { isRunningInExpoGo } = await import("expo");
    if (isRunningInExpoGo()) return;
    const Notifications = await import("expo-notifications");
    await Notifications.setBadgeCountAsync(count);
  },
};
export function applyAppBadge(count: number) {
  shownBadge = count;
  void appBadge.set(count).catch(() => {});
}
export function shownAppBadge() {
  return shownBadge;
}
