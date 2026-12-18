import { Platform } from "react-native";
import { clientHeaders, clientInfo } from "../../shared/communication/clientInfo";

/** Must equal `version` in app.config.ts (clientInfo.test.ts checks it). */
export const APP_VERSION = "1.0.0";

/** T056: this build, as the server sees it. */
export const nativeClient = clientInfo(
  Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web",
  APP_VERSION,
);

/** Native requests have no CORS; the browser preview sends no header. */
export function nativeClientHeaders(): Record<string, string> {
  return clientHeaders(nativeClient, Platform.OS !== "web");
}
