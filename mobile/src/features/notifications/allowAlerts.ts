// M10-T03.4: the question for alerts. It is remembered for each person on this phone.
import { isRunningInExpoGo } from "expo";
import * as SecureStore from "expo-secure-store";
import { Platform, Settings } from "react-native";
import { shouldResumePush } from "../../callsNative/pushResume";

const key = (userId: string) => "schach.push.asked." + userId;

/**
 * What the person answered to the sheet: "later", or "asked" when the phone itself asked too. ("1" is from older
 * versions.) An iPhone keeps SecureStore when the app is deleted, so there the note is in the settings of the app,
 * which go away with it. It holds no secret.
 */
type Note = "later" | "asked";
const notes = {
  read: async (userId: string): Promise<unknown> =>
    Platform.OS === "ios" ? Settings.get(key(userId)) : SecureStore.getItemAsync(key(userId)),
  keep: async (userId: string, note: Note) => {
    if (Platform.OS === "ios") Settings.set({ [key(userId)]: note });
    else await SecureStore.setItemAsync(key(userId), note);
  },
};

/** What the phone allows now. Never asks. Null in a browser and in Expo Go, which have no alerts. */
export async function alertPermission(): Promise<{ granted: boolean; canAskAgain: boolean; neverAsked: boolean } | null> {
  if (Platform.OS === "web" || isRunningInExpoGo()) return null;
  const { granted, canAskAgain, status } = await (await import("expo-notifications")).getPermissionsAsync();
  return { granted, canAskAgain, neverAsked: status === "undetermined" };
}

/** True once for each person: alerts are not on, and the answer Allow can still switch them on. */
export async function shouldAskForAlerts(userId: string): Promise<boolean> {
  const permission = await alertPermission();
  if (!permission || !(permission.granted || permission.canAskAgain)) return false;
  const note = await notes.read(userId);
  // "asked", but this phone never asked: the note came with a backup from another phone
  if (note && !(note === "asked" && permission.neverAsked)) return false;
  return !(await shouldResumePush(userId, false));
}

export const rememberAsked = (userId: string, note: Note) => notes.keep(userId, note).catch(() => {});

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
