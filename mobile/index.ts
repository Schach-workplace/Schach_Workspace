// T030: the app entry. The Android native call bridge starts a headless JS
// task (re-validate a pushed call invitation, decline) while the app may not
// be running; it must be registered before the router renders anything.
import "./src/keepSplash"; // before everything else
import { AppRegistry, LogBox, Platform } from "react-native";
import "expo-router/entry";

// The phone tests read the log. The strip with warnings of a development build would cover the tab bar.
if (__DEV__ && process.env.EXPO_PUBLIC_QA_BUILD === "1") LogBox.ignoreAllLogs();

// Only Android has the native call surface that starts this task.
if (Platform.OS === "android")
  AppRegistry.registerHeadlessTask("SchachNativeCall", () => async (data: unknown) => {
    const { runNativeCallTask } = await import("./src/callsNative/headless");
    await runNativeCallTask(data);
  });
