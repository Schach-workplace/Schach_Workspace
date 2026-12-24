import { getRecordingPermissionsAsync } from "expo-audio";

/** The phone does not ask any more: only its Settings can allow the microphone. */
export async function microphoneBlocked(): Promise<boolean> {
  try {
    const right = await getRecordingPermissionsAsync();
    return !right.granted && right.canAskAgain === false;
  } catch {
    return false;
  }
}
