// An iPhone keeps the Keychain when the app is deleted, so the sign-in of the last person is still there after a new
// install. A file in the folder of the app goes away with it: a sign-in without this file is from before.
// Android deletes both.
import { Platform } from "react-native";

const MARK = "installed";
/** Folders of versions without the file (offlineVault.ts, savedData.ts). With one of them this is an update. */
const OLDER = ["connect-offline", "workplace-saved-data"];

let answer: Promise<boolean> | undefined;

/** True from the first start after an install until markInstalled. When in doubt false: nobody is signed out. */
export const isNewInstall = (): Promise<boolean> => (answer ??= look());

async function look(): Promise<boolean> {
  if (Platform.OS !== "ios") return false;
  try {
    const { Directory, File, Paths } = await import("expo-file-system");
    return !new File(Paths.document, MARK).exists && !OLDER.some((name) => new Directory(Paths.document, name).exists);
  } catch {
    return false;
  }
}

/** What was kept from before is gone. From now on a sign-in belongs to this install. */
export async function markInstalled(): Promise<void> {
  if (Platform.OS !== "ios") return;
  answer = Promise.resolve(false);
  try {
    const { File, Paths } = await import("expo-file-system");
    const mark = new File(Paths.document, MARK);
    if (!mark.exists) mark.create();
  } catch {
    // The next start tries again
  }
}
