// M8-T11.1, M8-T11.3: where the call plays. One owner of the sound: Android Telecom when it runs the call, else
// this app. While Telecom owns it, nothing here touches the AudioSession, because both would fight.
// Use it ONCE for a call, for its whole life: it also follows headsets while no sheet is open.
import { AudioSession } from "@livekit/react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import {
  callDevicePreferences,
  initialRoute,
  iosRouteAfterChange,
  iosRouteNotice,
  routeAfterOutputsChanged,
  routeOptions,
  type NativeAudioRoute as AppRoute,
} from "../../../../../shared/communication/callDevices";
import { currentAudioOutput, loadNativeDevicePreferences, onCallMediaEvent } from "../../../calls/devices/nativeCallMedia";
import { nativeCallOwnsAudio, requestNativeRoute, routeChoices } from "../../../callsNative/activeCall";
import { useNativeAudioState } from "../../../callsNative/NativeCallSession";

// The route of each call. The hook can mount again (a page change); that must not undo a choice made in the call.
const appliedRoutes = new Map<string, AppRoute>();
const KEEP = 4;

type Session = typeof AudioSession & {
  getAudioOutputs?: () => Promise<string[]>;
  showAudioRoutePicker?: () => Promise<void>;
};

export type SoundKind = "speaker" | "earpiece" | "headset" | "bluetooth" | "other";

export interface SoundChoice {
  route: string;
  kind: SoundKind;
  name: string;
  /** The one that plays now. */
  inUse: boolean;
}

export interface AudioRoutes {
  /** The phone has not told its outputs yet. */
  loading: boolean;
  choices: SoundChoice[];
  /** false: the phone did not change it. */
  choose: (route: string) => Promise<boolean>;
  /** iPhone: the list of the system, for headsets and AirPlay. false: it did not open. */
  openPicker?: () => Promise<boolean>;
}

const APP_NAMES: Record<AppRoute, [SoundKind, string]> = {
  speaker: ["speaker", "Speaker"],
  force_speaker: ["speaker", "Speaker"],
  earpiece: ["earpiece", "Phone at the ear"],
  default: ["earpiece", "Phone or headset"],
  bluetooth: ["bluetooth", "Bluetooth"],
  headset: ["headset", "Headset with wire"],
};
type TelecomRoute = ReturnType<typeof routeChoices>[number]["route"];
const TELECOM_NAMES: Record<TelecomRoute, [SoundKind, string]> = {
  speaker: ["speaker", "Speaker"],
  earpiece: ["earpiece", "Phone at the ear"],
  bluetooth: ["bluetooth", "Bluetooth"],
  wired_headset: ["headset", "Headset with wire"],
  streaming: ["other", "Other device"],
};

export type AudioRoutesInput = {
  callId: string;
  kind: string;
  /** This person on this server: the last choice is remembered for it. */
  scope: string;
  /** What the phone did by itself: a headset came or went. */
  onNotice: (text: string) => void;
};

export function useAudioRoutes({ callId, kind, scope, onNotice }: AudioRoutesInput): AudioRoutes {
  const telecom = nativeCallOwnsAudio(callId);
  const state = useNativeAudioState(callId);
  const app = useAppRoutes({ callId, kind, scope, onNotice }, !telecom);
  if (!telecom) return app;
  const choices = routeChoices(state);
  return {
    loading: choices.length === 0,
    choices: choices.map(({ route, selected }) => {
      const [sound, name] = TELECOM_NAMES[route];
      return { route, kind: sound, name, inUse: selected };
    }),
    choose: (route) => requestNativeRoute(route as TelecomRoute),
  };
}

/** The sound of this app: LiveKit's AudioSession. A voice call never goes to the loudspeaker by itself. */
function useAppRoutes({ callId, kind, scope, onNotice }: AudioRoutesInput, active: boolean): AudioRoutes {
  const platform = Platform.OS === "ios" ? "ios" : "android";
  const [outputs, setOutputs] = useState<string[] | null>(null);
  const [route, setRoute] = useState<AppRoute | undefined>();
  const current = useRef<{ route?: AppRoute; outputs: string[] }>({ outputs: [] });

  const read = useCallback(async () => {
    try {
      const list = (await (AudioSession as Session).getAudioOutputs?.()) ?? [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }, []);

  const apply = useCallback(
    (next: AppRoute) => {
      current.current.route = next;
      appliedRoutes.delete(callId);
      appliedRoutes.set(callId, next);
      while (appliedRoutes.size > KEEP) appliedRoutes.delete(appliedRoutes.keys().next().value as string);
      setRoute(next);
    },
    [callId],
  );
  const select = useCallback(
    async (next: AppRoute) => {
      try {
        await AudioSession.selectAudioOutput(next);
      } catch {
        return false;
      }
      apply(next);
      return true;
    },
    [apply],
  );

  // The start: a headset first, then the last choice of this person
  useEffect(() => {
    if (!active) return;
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
      // iOS: a headset, Bluetooth or AirPlay output in use is kept
      const playing = platform === "ios" ? currentAudioOutput() : undefined;
      if (!(await select(initialRoute(platform, kind, list, chosen, playing))) && live) onNotice("The sound could not be changed.");
    })();
    return () => {
      live = false;
    };
  }, [active, callId, kind, platform, read, scope, select, onNotice]);

  // A headset came or went during the call
  useEffect(() => {
    if (!active) return;
    return onCallMediaEvent("onRouteChange", async (event: { reason?: string; port?: string }) => {
      if (platform === "ios") {
        const reason = event?.reason ?? "";
        const port = event?.port ?? "";
        const text = iosRouteNotice(reason, port);
        if (text) onNotice(text);
        // iOS chose by itself: show what plays now, choose nothing
        const playing = iosRouteAfterChange({ reason, port, output: currentAudioOutput(), current: current.current.route });
        if (playing && playing !== current.current.route) apply(playing);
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
    });
  }, [active, kind, platform, read, scope, select, apply, onNotice]);

  const fallback = platform === "ios" ? ["default", "force_speaker"] : ["speaker", "earpiece"];
  return {
    loading: outputs === null,
    choices: routeOptions(platform, outputs?.length ? outputs : fallback).map((option) => {
      const [sound, name] = APP_NAMES[option.route];
      return { route: option.route, kind: sound, name, inUse: option.route === route };
    }),
    choose: async (next) => {
      const done = await select(next as AppRoute);
      if (done && scope) callDevicePreferences.set(scope, { route: next as AppRoute });
      return done;
    },
    ...(platform === "ios"
      ? {
          openPicker: async () => {
            try {
              const session = AudioSession as Session;
              if (!session.showAudioRoutePicker) return false;
              await session.showAudioRoutePicker();
              return true;
            } catch {
              return false;
            }
          },
        }
      : {}),
  };
}
