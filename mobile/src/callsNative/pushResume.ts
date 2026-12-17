import * as SecureStore from "expo-secure-store";

// T030: sign-out clears the device's push token and native call capability on
// the server. The person's choice to receive pushes on this phone is a local
// preference, not a credential: remember it so the next sign-in registers a
// fresh token without asking again (only while the OS still allows it; no
// prompt is shown here, so push stays opt-in).

const key = (userId: string) => "schach.push." + userId;

export async function rememberPushEnabled(userId: string) {
  await SecureStore.setItemAsync(key(userId), "1").catch(() => {});
}

export async function shouldResumePush(userId: string, expoGo: boolean): Promise<boolean> {
  if (expoGo || !userId) return false;
  try {
    if ((await SecureStore.getItemAsync(key(userId))) !== "1") return false;
    const Notifications = await import("expo-notifications");
    return (await Notifications.getPermissionsAsync()).granted === true;
  } catch {
    return false;
  }
}
