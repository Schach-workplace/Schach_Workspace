// M10-T06.2: can calls ring on this phone, and what is missing.
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { openPhoneSettings, phoneCallSettings, type PhoneCallSettings } from "../../callsNative/bridge";
import { shouldResumePush } from "../../callsNative/pushResume";
import { useMessage } from "../../ui/Message";
import { splitSentence } from "../shell/messages";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { alertPermission, allowAlerts } from "./allowAlerts";
import { askSystem } from "../shell/systemQuestion";

type Permission = { granted: boolean; canAskAgain: boolean } | null; // null: the phone gave no answer

export type PhoneFacts = {
  ios: boolean;
  alerts: Permission;
  wanted: boolean; // this person switched alerts on, on this phone
  phone: PhoneCallSettings | null;
  microphone: Permission;
  camera: Permission;
};
export type CallFacts = PhoneFacts & {
  viewer: boolean;
  server: boolean | null; // false: the company has not set up ringing. null: the server does not say it
};

export type ReadinessId = "alerts" | "lockScreen" | "microphone" | "camera";
export type ReadinessRow = {
  id: ReadinessId;
  state: "on" | "off" | "unknown";
  canAsk: boolean; // the phone can be asked now, without its settings
  page: Parameters<typeof openPhoneSettings>[0];
};
export type Verdict =
  | "viewer" // the role never rings
  | "server" // the person cannot change it
  | "noRing"
  | "notHeard"
  | "notSeen"
  | "notification" // no call system on this phone: a call is only a notification
  | "unknown"
  | "ready";
export type Readiness = { rows: ReadinessRow[]; verdict: Verdict; first: ReadinessRow | null; firstInApp: boolean };

export function callReadiness(facts: CallFacts): Readiness {
  const { ios, alerts, wanted, phone } = facts;
  const alertsOn = !!alerts?.granted && wanted;
  const groupOff = alertsOn && phone?.callGroup === false;
  const rows: ReadinessRow[] = [
    {
      id: "alerts",
      state: !alerts ? "unknown" : alertsOn && !groupOff ? "on" : "off",
      canAsk: !!alerts && !alertsOn && (alerts.granted || alerts.canAskAgain),
      page: groupOff ? "calls" : "alerts",
    },
  ];
  // An iPhone and Android before 14 have no such setting, and an older build cannot read it
  if (!ios && phone?.lockScreen)
    rows.push({ id: "lockScreen", state: phone.lockScreen, canAsk: false, page: "lockScreen" });
  for (const id of ["microphone", "camera"] as const) {
    const permission = facts[id];
    rows.push({
      id,
      state: !permission ? "unknown" : permission.granted ? "on" : "off",
      canAsk: !!permission && !permission.granted && permission.canAskAgain,
      page: "app",
    });
  }

  const is = (id: ReadinessId, state: ReadinessRow["state"]) => rows.some((row) => row.id === id && row.state === state);
  const first = rows.find(({ state }) => state === "off") ?? null;
  const verdict: Verdict = facts.viewer
    ? "viewer"
    : facts.server === false
      ? "server"
      : is("alerts", "off") || is("lockScreen", "off")
        ? "noRing"
        : is("microphone", "off")
          ? "notHeard"
          : is("camera", "off")
            ? "notSeen"
            : rows.some(({ state }) => state === "unknown")
              ? "unknown"
              : phone?.callSystem === false
                ? "notification"
                : "ready";
  return {
    rows,
    verdict,
    first,
    // The settings of the phone do not help here: alerts also need the yes of the person in the app, and an
    // iPhone lists the microphone and the camera only after the first question
    firstInApp: !!first?.canAsk && (first.id === "alerts" || ios),
  };
}

async function readPhone(userId: string): Promise<PhoneFacts> {
  const orNull = <T,>(read: () => Promise<T>) => read().catch(() => null);
  const [alerts, wanted, phone, microphone, camera] = await Promise.all([
    orNull(alertPermission),
    shouldResumePush(userId, false),
    phoneCallSettings(),
    // Loaded on use: expo-audio must not run when the app starts
    orNull(async () => (await import("expo-audio")).getRecordingPermissionsAsync()),
    orNull(async () => (await import("expo-image-picker")).getCameraPermissionsAsync()),
  ]);
  return { ios: Platform.OS === "ios", alerts, wanted, phone, microphone, camera };
}

export function useCallReadiness() {
  const w = useWorkspace();
  const say = useMessage();
  const userId = w.session?.user.id ?? "";
  const [facts, setFacts] = useState<PhoneFacts | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useRef(0);
  const alertSettingsOpened = useRef(false);

  const check = useCallback(async () => {
    const mine = ++run.current;
    const next = await readPhone(userId);
    if (mine === run.current) setFacts(next);
    return next;
  }, [userId]);

  const turnOn = async (id: ReadinessId) => {
    if (busy) return;
    setBusy(true);
    try {
      if (id === "alerts") {
        if ((await allowAlerts(w.registerDevice)) === "refused")
          say({ kind: "info", title: "Notifications are still off" });
      } else if (id === "microphone") await askSystem((await import("expo-audio")).requestRecordingPermissionsAsync);
      else if (id === "camera") await askSystem((await import("expo-image-picker")).requestCameraPermissionsAsync);
    } catch (e) {
      say({
        kind: "failed",
        ...splitSentence((e as Error).message),
        action: { label: "Try again", onPress: () => void turnOn(id) },
      });
    } finally {
      setBusy(false);
      void check();
    }
  };

  // Also when the person comes back from the phone settings
  const look = useEffectEvent(async () => {
    const { alerts, wanted } = await check();
    const opened = alertSettingsOpened.current;
    alertSettingsOpened.current = false;
    // Switched on over there for this page: that was the yes of the person
    if (opened && alerts?.granted && !wanted) await turnOn("alerts");
  });
  // The phone itself says when the app is in front again. "foreground" of the workspace stays true while the person
  // is away only for a moment, and that is just how long a switch in the phone settings takes.
  useEffect(() => {
    if (!userId) return;
    void look();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void look();
    });
    return () => {
      listener.remove();
      run.current++;
    };
  }, [userId]);

  const openSettings = (row: ReadinessRow) => {
    alertSettingsOpened.current = row.id === "alerts";
    openPhoneSettings(row.page).catch(() =>
      say({ kind: "failed", title: "The phone settings did not open", detail: "Open them on your phone." }),
    );
  };

  return {
    // BE-NOTIF-08: the server does not say yet if ringing is set up
    readiness: facts && callReadiness({ ...facts, viewer: w.work?.me.role === "viewer", server: null }),
    busy,
    turnOn: (id: ReadinessId) => void turnOn(id),
    openSettings,
  };
}
