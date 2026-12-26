// Android: a link that is tapped while the app starts comes after the first question ("what opened the app?") and
// before the pages listen. React Native drops it, and the app showed Home. expo-linking still has it.
import { useEffect } from "react";
import { DeviceEventEmitter, Platform } from "react-native";
import { clearInitialURL, getLinkingURL } from "expo-linking";

let checked = false;
let handled: string | undefined;

/** +native-intent.ts tells every link that reached the pages. Only the last one is kept, and only until the check. */
export function linkHandled(link: string) {
  if (!checked) handled = link;
}

/** Hands over a link that nobody heard, once after the start. Beside the pages in the root layout. */
export function useLateLink() {
  useEffect(() => {
    if (checked || Platform.OS !== "android") return;
    // The pages listen after this commit
    const timer = setTimeout(() => {
      checked = true;
      const link = getLinkingURL();
      clearInitialURL();
      // The same way as a link that comes in while the app is open
      if (link && link !== handled) DeviceEventEmitter.emit("url", { url: link });
      handled = undefined;
    }, 0);
    return () => clearTimeout(timer);
  }, []);
}
