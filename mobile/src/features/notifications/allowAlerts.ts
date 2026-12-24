// M10-T03.4: the question for alerts. It is remembered for each person on this phone.
import { isRunningInExpoGo } from "expo";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { shouldResumePush } from "../../callsNative/pushResume";

const key = (userId: string) => "schach.push.asked." + userId;

/** What the phone allows now. Never asks. Null in a browser and in Expo Go, which have no alerts. */
export async function alertPermission(): Promise<{ granted: boolean; canAskAgain: boolean } | null> {
  if (Platform.OS === "web" || isRunningInExpoGo()) return null;
  const { granted, canAskAgain } = await (await import("expo-notifications")).getPermissionsAsync();
  return { granted, canAskAgain };
}

/** True once for each person: alerts are not on, and the answer Allow can still switch them on. */
export async function shouldAskForAlerts(userId: string): Promise<boolean> {
  const permission = await alertPermission();
  if (!permission || !(permission.granted || permission.canAskAgain)) return false;
  if (await SecureStore.getItemAsync(key(userId))) return false;
  return !(await shouldResumePush(userId, false));
}

export const rememberAsked = (userId: string) => SecureStore.setItemAsync(key(userId), "1").catch(() => {});

/** The phone asks, then the server gets the token. "refused": the phone said no. Other problems throw. */
export async function allowAlerts(registerDevice: (push: boolean) => Promise<void>): Promise<"on" | "refused"> {
  try {
    await registerDevice(true);
    return "on";
  } catch (error) {
    const permission = await alertPermission().catch(() => null);
    if (permission && !permission.granted) return "refused";
    throw error;
  }
}
