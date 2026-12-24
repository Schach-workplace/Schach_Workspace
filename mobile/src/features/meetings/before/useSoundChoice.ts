// M9-T09.3: where the sound of the meeting comes from. The choice is the remembered one that every call uses, so
// nothing has to be handed over when the person joins.
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import {
  callDevicePreferences,
  devicePreferenceScope,
  initialRoute,
  routeOptions,
  type NativeAudioRoute,
} from "../../../../../shared/communication/callDevices";
import type { MeetingCallKind } from "../../../../../shared/communication/meetingLobby";
import { currentAudioOutput, loadNativeDevicePreferences } from "../../../calls/devices/nativeCallMedia";
import { client } from "../../../client";

export const soundWords: Record<NativeAudioRoute, string> = {
  speaker: "Phone speaker",
  force_speaker: "Phone speaker",
  earpiece: "Phone at your ear",
  headset: "Wired headset",
  bluetooth: "Bluetooth",
  default: "Phone or headset",
};

const platform = () => (Platform.OS === "ios" ? "ios" : "android");
const usual = () => (platform() === "ios" ? ["default", "force_speaker"] : ["speaker", "earpiece"]);

export function useSoundChoice(userId: string, kind: MeetingCallKind) {
  const scope = devicePreferenceScope(client.endpoint, userId);
  const [outputs, setOutputs] = useState<readonly string[]>(usual);
  const [chosen, setChosen] = useState<NativeAudioRoute | undefined>();

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        await loadNativeDevicePreferences();
        if (live) setChosen(callDevicePreferences.get(scope).route);
        // Loaded here only: a build without calls does not have it
        const { AudioSession } = await import("@livekit/react-native");
        const found = await (AudioSession as { getAudioOutputs?: () => Promise<string[]> }).getAudioOutputs?.();
        if (live && found?.length) setOutputs(found);
      } catch {
        // The usual outputs of a phone stay in the list
      }
    })();
    return () => {
      live = false;
    };
  }, [scope]);

  const active = platform() === "ios" ? currentAudioOutput() : undefined;
  return {
    route: initialRoute(platform(), kind, outputs, chosen, active),
    options: routeOptions(platform(), outputs).map(({ route }) => ({ route, label: soundWords[route] })),
    choose: (route: NativeAudioRoute) => {
      callDevicePreferences.set(scope, { route });
      setChosen(route);
    },
  };
}
