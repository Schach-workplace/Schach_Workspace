import { AppState } from "react-native";
import { File } from "expo-file-system";
import { printAsync, printToFileAsync } from "expo-print";

// The HTML print callback in Expo Print can outlive the Android activity.
// Render the reviewed HTML first, then open the print dialog from its PDF URI.
// The URI print path reports a missing activity as a rejected promise.
export async function printPage(html: string, current: () => boolean) {
  if (!current() || AppState.currentState !== "active") return;

  const { uri } = await printToFileAsync({ html });
  const file = new File(uri);
  const remove = () => {
    try {
      if (file.exists) file.delete();
    } catch {
      // Private, OS-reclaimable cache. Do not mask the original print result.
    }
  };

  if (!current() || AppState.currentState !== "active") {
    remove();
    return;
  }

  // Android resolves printAsync when the dialog opens. The print adapter may
  // still need the PDF until the system preview closes.
  let leftForeground = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const detach = () => {
    subscription.remove();
    if (timeout !== undefined) clearTimeout(timeout);
  };
  const subscription = AppState.addEventListener("change", state => {
    if (state !== "active") leftForeground = true;
    else if (leftForeground) {
      detach();
      setTimeout(remove, 30_000);
    }
  });
  // Some print services do not change AppState. Bound the listener lifetime.
  // If the app is still backgrounded, the preview may still need the file.
  timeout = setTimeout(() => {
    detach();
    if (AppState.currentState === "active") remove();
  }, 60 * 60_000);
  try {
    await printAsync({ uri });
  } catch (error) {
    detach();
    remove();
    throw error;
  }
}
