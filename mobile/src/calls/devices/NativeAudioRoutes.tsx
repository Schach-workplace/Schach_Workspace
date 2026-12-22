import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { Text } from "../../GluestackUI";
import { AudioSession } from "@livekit/react-native";
import {
  callDevicePreferences,
  initialRoute,
  iosRouteAfterChange,
  iosRouteNotice,
  routeAfterOutputsChanged,
  routeLabel,
  routeOptions,
  type NativeAudioRoute,
} from "../../../../shared/communication/callDevices";
import { CallIconButton } from "../../ConnectPresentation";
import { currentAudioOutput, loadNativeDevicePreferences, onCallMediaEvent } from "./nativeCallMedia";
import speakerIcon from "../../../assets/tabs/speaker.png";
import headphonesIcon from "../../../assets/tabs/headphones.png";

// The route applied per call. The controls stay mounted for the whole call,
// but the call screen itself can remount (for example the call modal after a
// navigation change); a remount must not undo a choice made during the call.
const appliedRoutes = new Map<string, NativeAudioRoute>();

type Session = typeof AudioSession & {
  getAudioOutputs?: () => Promise<string[]>;
  showAudioRoutePicker?: () => Promise<void>;
};

/**
 * T032.01/.04 audio routes on phones. Android lists the real outputs
 * (speaker, phone earpiece, wired headset, Bluetooth) and follows a headset
 * that connects or disconnects during the call; an audio call never falls
 * back to the loudspeaker on its own. iOS lets the app choose only the
 * speaker or the system route, so it offers the system route picker for
 * headsets and AirPlay and explains route changes. The last manual choice
 * is remembered per user on this device. It stays mounted for the whole
 * call (route changes are followed in the background too); `visible` only
 * hides the buttons.
 */
export function NativeAudioRoutes({
  callId,
  kind,
  scope,
  onNotice,
  visible = true,
}: {
  callId: string;
  kind: string;
  scope: string;
  onNotice: (text: string) => void;
  /** The buttons are shown (the app is in the foreground). */
  visible?: boolean;
}) {
  const platform = Platform.OS === "ios" ? "ios" : "android";
  const session = AudioSession as Session;
  const [outputs, setOutputs] = useState<string[]>([]);
  const [route, setRoute] = useState<NativeAudioRoute | undefined>();
  const current = useRef<{ route?: NativeAudioRoute; outputs: string[] }>({ outputs: [] });

  const read = useCallback(async () => {
    try {
      const list = (await session.getAudioOutputs?.()) ?? [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }, [session]);

  const select = useCallback(
    async (next: NativeAudioRoute) => {
      try {
        await AudioSession.selectAudioOutput(next);
        current.current.route = next;
        appliedRoutes.delete(callId);
        appliedRoutes.set(callId, next);
        while (appliedRoutes.size > 4) appliedRoutes.delete(appliedRoutes.keys().next().value as string);
        setRoute(next);
        return true;
      } catch (error) {
        onNotice(`Could not change audio output: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    },
    [onNotice, callId],
  );

  // The starting route: a headset first, then the remembered choice.
  useEffect(() => {
    let live = true;
    void (async () => {
      await loadNativeDevicePreferences();
      const list = await read();
      if (!live) return;
      current.current.outputs = list;
      setOutputs(list);
      if (!list.length) return;
      const already = appliedRoutes.get(callId);
      if (already && list.includes(already)) {
        current.current.route = already;
        setRoute(already);
        return;
      }
      const chosen = scope ? callDevicePreferences.get(scope).route : undefined;
      // iOS: a headset, Bluetooth or AirPlay output in use is kept.
      const active = platform === "ios" ? currentAudioOutput() : undefined;
      await select(initialRoute(platform, kind, list, chosen, active));
    })();
    return () => {
      live = false;
    };
  }, [callId, kind, platform, read, scope, select]);

  // Bluetooth or wired headset connected/disconnected during the call.
  useEffect(
    () =>
      onCallMediaEvent("onRouteChange", async (event: { reason?: string; port?: string }) => {
        if (platform === "ios") {
          const reason = event?.reason ?? "";
          const port = event?.port ?? "";
          const text = iosRouteNotice(reason, port);
          if (text) onNotice(text);
          // iOS chose the output itself: show what plays now (no new selection).
          const shown = iosRouteAfterChange({ reason, port, output: currentAudioOutput(), current: current.current.route });
          if (shown && shown !== current.current.route) {
            current.current.route = shown;
            appliedRoutes.delete(callId);
            appliedRoutes.set(callId, shown);
            setRoute(shown);
          }
          return;
        }
        const previous = current.current.outputs;
        const list = await read();
        current.current.outputs = list;
        setOutputs(list);
        const chosen = scope ? callDevicePreferences.get(scope).route : undefined;
        const change = routeAfterOutputsChanged({
          platform,
          kind,
          current: current.current.route ?? initialRoute(platform, kind, previous, chosen),
          previous,
          outputs: list,
          chosen,
        });
        if (change && (await select(change.route))) onNotice(change.notice);
      }),
    [callId, kind, platform, read, scope, select, onNotice],
  );

  const choose = async (next: NativeAudioRoute) => {
    if ((await select(next)) && scope) callDevicePreferences.set(scope, { route: next });
  };

  const options = routeOptions(platform, outputs.length ? outputs : platform === "ios" ? ["default", "force_speaker"] : ["speaker", "earpiece"]);
  const speaker: NativeAudioRoute = platform === "ios" ? "force_speaker" : "speaker";
  const onSpeaker = route === speaker;
  if (!visible) return null;
  return (
    <>
      <CallIconButton
        label={onSpeaker ? "Turn speaker off" : "Use speaker"}
        icon={speakerIcon}
        tone={onSpeaker ? "inCall" : "off"}
        onPress={() => {
          const fallback = options.find((option) => option.route !== speaker)?.route ?? (platform === "ios" ? "default" : "earpiece");
          void choose(onSpeaker ? fallback : speaker);
        }}
      />
      {platform === "ios" ? (
        <CallIconButton
          label="Choose audio output"
          icon={headphonesIcon}
          tone="inCall"
          onPress={async () => {
            if (!session.showAudioRoutePicker) {
              onNotice("Choose audio output in Control Center on this device.");
              return;
            }
            try {
              await session.showAudioRoutePicker();
            } catch {
              onNotice("Could not open audio outputs. Try Control Center.");
            }
          }}
        />
      ) : (
        options
          .filter((option) => option.route !== "speaker")
          .map((option) => (
            <CallIconButton
              key={option.route}
              label={`Use ${routeLabel(option.route).toLowerCase()}${route === option.route ? " (in use)" : ""}`}
              icon={headphonesIcon}
              tone={route === option.route ? "inCall" : "off"}
              onPress={() => void choose(option.route)}
            />
          ))
      )}
      {!!route && (
        <Text accessibilityLiveRegion="polite" style={{ color: "#D7DFD9", textAlign: "center", width: "100%" }}>
          Audio: {routeLabel(route)}
        </Text>
      )}
    </>
  );
}
