// T030: the app entry. The Android native call bridge starts a headless JS
// task (re-validate a pushed call invitation, decline) while the app may not
// be running; it must be registered before the router renders anything.
import { AppRegistry } from "react-native";
import "expo-router/entry";

AppRegistry.registerHeadlessTask("SchachNativeCall", () => async (data: unknown) => {
  const { runNativeCallTask } = await import("./src/callsNative/headless");
  await runNativeCallTask(data);
});
