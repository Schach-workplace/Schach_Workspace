// M10-T03: everything about alerts of the phone in one place: registering this phone, a new token,
// alerts that arrive, and the tap that opens a page. Moved out of the workspace controller.
import { isRunningInExpoGo } from "expo";
import type * as NotificationTypes from "expo-notifications";
import { router, usePathname } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { AppState, Platform } from "react-native";
import { ANDROID_TELECOM_DELIVERY, nativeCallDelivery, nativeCalls, onNativeAlertOpened } from "../../callsNative/bridge";
import { rememberPushEnabled, shouldResumePush } from "../../callsNative/pushResume";
import { client, type Session } from "../../client";
import { openActiveMeetingLobby } from "../../meetingLobbyNotice";
import {
  AuthorizedNotificationTarget,
  type AttentionTarget,
  type NotificationDestination,
} from "../../notificationTarget";
import { notificationsChanged, reportNotificationReceipt, resolveNotificationTarget } from "../../notifications";
import { checkShownAlerts, isDirectPress, parseOpenedAlert, runPressedButton, type DirectPress } from "./alertActions";
import { makeAlertGroups } from "./alertGroups";
import { alertData, iosAlertPress, setIosAlertButtons } from "./iosAlertButtons";
import { askSystem } from "../shell/systemQuestion";

/** M10-T09, M10-T11: this build asks the server for the words of an alert. */
const PREVIEW_DELIVERY = "preview_v1";

/** What became of a button of an iPhone alert. The alert is gone by then, so the app says it. */
export type AlertButtonResult = { ok: boolean; message: string; again?: () => void };

export type PushOptions = {
  sessionId: string | undefined; // undefined: nobody is signed in, or the password must be changed first
  answered: boolean; // the server has confirmed the session
  scope: RefObject<{ company: string; sessionId: string | undefined; foreground: boolean }>;
  passwordRequired: RefObject<boolean>;
  restored: RefObject<Promise<void> | null>; // the first check of the session after the app starts
  onReceived: () => void; // an alert arrived: check the session again
  enterCompany: (id: string) => void;
  selectChat: (id: string) => void;
  onError: (message: string) => void; // in the background
  onTapError: (message: string) => void; // the person tapped an alert: becomes a message card
  onButtonResult?: (result: AlertButtonResult) => void; // without it only problems are told, through onTapError
};

type Registration = {
  userId: string;
  endpoint: string;
  sessionToken: string;
  id: string;
  pushEnabled: boolean;
  pending: Promise<void>;
};

// Loaded on use, because Expo Go has no such module. The start asks for it twice at the same time: both share one load.
let loading: Promise<typeof NotificationTypes> | undefined;
function loadNotifications() {
  loading ??= import("expo-notifications").catch((e: unknown) => {
    loading = undefined;
    throw e;
  });
  return loading;
}

/** The phone answers in words for developers ("Default FirebaseApp is not initialized"). Nobody else can use them. */
const noTokenWords = (error: unknown) =>
  /firebase|googleServicesFile|aps-environment/i.test(error instanceof Error ? error.message : "")
    ? "Alerts are not set up in this version of the app yet. Everything else works."
    : "Your phone did not answer. Check your internet, then try again.";

export function usePush(options: PushOptions) {
  const { sessionId, answered, scope, passwordRequired, restored } = options;
  const expoGo = isRunningInExpoGo();
  const [device, setDevice] = useState("");
  const registration = useRef<Registration | null>(null);

  /** Signed out, or the access was lost: nothing is sent for this phone any more. */
  const forgetDevice = useCallback(() => {
    registration.current = null;
    setDevice("");
  }, []);

  /**
   * Registers this device session. `push`:
   * - `true`: the person asked for alerts, so the phone may ask for the permission and the token is attached;
   * - `false`: register without touching the stored push token. Sign-in uses this, so a shared phone never
   *   attaches push for a person who did not ask for it.
   * `rotated` carries a token of the token change listener, only for the person who asked in this session.
   */
  async function registerDevice(push = false, rotated?: NotificationTypes.DevicePushToken) {
    // A browser preview has no Android/iOS device token or native call surface.
    if (Platform.OS === "web") {
      if (push || rotated) throw new Error("Push notifications require the mobile app.");
      return;
    }
    if (expoGo && (push || rotated)) throw new Error("Push notifications are unavailable in Expo Go.");
    const userId = sessionId;
    if (!userId) return;
    const { token: sessionToken, endpoint } = client;
    // System permission prompts can outlive a sign-out or server change.
    const current = () =>
      scope.current.sessionId === userId && client.token === sessionToken && client.endpoint === endpoint;
    if (!current()) return;
    let token = rotated;
    if (push && !token) {
      const Notifications = await loadNotifications();
      if (!current()) return;
      if (Platform.OS === "android") await makeAlertGroups(Notifications);
      if (!current()) return;
      const permission = await askSystem(() => Notifications.requestPermissionsAsync());
      if (!current()) return;
      if (!permission.granted)
        throw new Error(
          permission.canAskAgain === false
            ? "Notifications are disabled for Workplace. Enable them in device Settings."
            : "Notifications are disabled on this device.",
        );
      // At every start of a person who has alerts on, so a new build brings its new words. Alerts work without buttons.
      if (Platform.OS === "ios") await setIosAlertButtons(Notifications).catch(() => {});
      if (!current()) return;
      token = await Notifications.getDevicePushTokenAsync().catch((error: unknown) => {
        throw new Error(noTokenWords(error));
      });
    }
    if (!current()) return;
    const platform = Platform.OS === "ios" ? "ios" : "android";
    const pushData = token?.data;
    if (token && (token.type !== platform || typeof pushData !== "string" || !pushData.trim()))
      throw new Error("This build did not provide a valid device notification token.");
    if (
      registration.current?.userId !== userId ||
      registration.current.endpoint !== endpoint ||
      registration.current.sessionToken !== sessionToken
    ) {
      registration.current = { userId, endpoint, sessionToken, id: "", pushEnabled: false, pending: Promise.resolve() };
    }
    const mine = registration.current;
    // Sign-in registration and permission approval may finish together. Reuse
    // the first acknowledged device ID for the next request in this session.
    const next = mine.pending.catch(() => {}).then(async () => {
      if (!current()) return;
      const deviceKey = "schach.device." + userId;
      let id = mine.id || (await SecureStore.getItemAsync(deviceKey));
      if (!current()) return;
      // T030: the native call capability of this build (omitted where none exists).
      let callDelivery = await nativeCallDelivery();
      if (!current()) return;
      const register = (own: boolean, delivery: string | undefined, sendToken = true) =>
        client.request<{ id: string }>("/devices", "POST", {
          ...(id ? { deviceId: id } : {}),
          platform,
          name: "Workspace mobile",
          ...(sendToken && token ? { pushProvider: platform === "ios" ? "apns" : "fcm", pushToken: pushData } : {}),
          ...(delivery !== undefined ? { callDelivery: delivery } : {}),
          ...(own ? { alertDelivery: PREVIEW_DELIVERY } : {}),
        });
      if (callDelivery === ANDROID_TELECOM_DELIVERY) {
        // A push can arrive as soon as the server saves the capability. The
        // headless task must already be able to restore this device ID, and
        // the native receiver must already be armed. On a fresh install,
        // reserve the ID first without supplying a push token.
        if (!id) {
          const initial = await register(false, undefined, false);
          if (!current()) return;
          id = mine.id = initial.id;
        }
        try {
          await SecureStore.setItemAsync(deviceKey, id);
          if (!current()) return;
          const surface = nativeCalls();
          if (surface) await surface.arm();
          else callDelivery = "";
        } catch {
          // Keep ordinary notifications available if native setup fails.
          callDelivery = "";
        }
        if (!current()) return;
      }
      // iPhone: the helper of plugins/withAlertContent adds the words; without it the general text stays.
      let ownAlerts = platform === "ios" || typeof nativeCalls()?.armAlerts === "function";
      const result = await register(ownAlerts, callDelivery).catch((e: { status?: number }) => {
        // An older server refuses a field that it does not know: its alerts come as before.
        if (!ownAlerts || e.status !== 400 || !current()) throw e;
        ownAlerts = false;
        return register(false, callDelivery);
      });
      if (!current()) return;
      if (ownAlerts) await nativeCalls()?.armAlerts?.().catch(() => {});
      mine.id = result.id;
      if (push && token) {
        mine.pushEnabled = true;
        await rememberPushEnabled(userId);
      }
      setDevice(result.id);
      if (callDelivery !== ANDROID_TELECOM_DELIVERY || result.id !== id) await SecureStore.setItemAsync(deviceKey, result.id);
    });
    mine.pending = next;
    await next;
  }

  const registerEvent = useEffectEvent(registerDevice);
  const receivedEvent = useEffectEvent(() => options.onReceived());
  const errorEvent = useEffectEvent((message: string) => options.onError(message));
  const tapErrorEvent = useEffectEvent((message: string) => options.onTapError(message));
  const buttonEvent = useEffectEvent((result: AlertButtonResult) => {
    if (options.onButtonResult) options.onButtonResult(result);
    else if (!result.ok) options.onTapError(result.message);
  });
  const openEvent = useEffectEvent((target: NotificationDestination, button: string) => {
    // Same path as a manual switch: ends any call from the old company.
    if (target.companyId && scope.current.company !== target.companyId) options.enterCompany(target.companyId);
    openTarget(target, options.selectChat, button);
  });

  useEffect(() => {
    if (Platform.OS === "web" || expoGo) return;
    let disposed = false;
    let stop = () => {};
    void loadNotifications()
      .then((Notifications) => {
        if (disposed) return;
        if (Platform.OS === "android" && "setNotificationChannelAsync" in Notifications)
          void makeAlertGroups(Notifications, ["calls"]).catch(() => {});
        // Foreground hints contain fixed event categories and no record content.
        Notifications.setNotificationHandler({
          handleNotification: async (notification) => {
            const data = alertData(notification);
            const incoming = typeof data.callId === "string";
            return {
              shouldShowBanner: !incoming && !isOfOpenChat(data),
              shouldShowList: !incoming,
              shouldPlaySound: false,
              shouldSetBadge: false,
            };
          },
        });
        // T026.04: "displayed" and "opened" are reported for this device
        // separately from the provider's acceptance. Only ids are sent.
        const receipt = (hint: Record<string, unknown>, state: "displayed" | "opened") => {
          const id = registration.current?.id;
          if (
            client.token && id && !passwordRequired.current &&
            typeof hint.eventId === "string" && typeof hint.companyId === "string" &&
            typeof hint.attentionId !== "string"
          )
            void reportNotificationReceipt(hint.companyId, hint.eventId, id, state).then(() => {
              // Opening marks the notification read: refresh the icon badge.
              if (state === "opened") notificationsChanged();
            });
        };
        const received = Notifications.addNotificationReceivedListener((notification) => {
          receipt(alertData(notification), "displayed");
          notificationsChanged();
          if (client.token) receivedEvent();
        });
        const tokenChange = Notifications.addPushTokenListener((token) => {
          const known = registration.current;
          if (
            known?.pushEnabled &&
            known.userId === scope.current.sessionId &&
            known.sessionToken === client.token &&
            known.endpoint === client.endpoint
          )
            void registerEvent(false, token).catch((e: Error) => errorEvent(e.message));
        });
        let button = ""; // of the last tap
        const target = new AuthorizedNotificationTarget(
          () => client.request<Session>("/auth/session"),
          (company, id) => client.request(`/companies/${company}/conversations/${id}`),
          (destination) => openEvent(destination, button),
          () => client.generation,
          // Single-item endpoint re-authorizes the item for the current session.
          (company, id) =>
            client
              .request<{ item: AttentionTarget }>(`/companies/${company}/attention/${encodeURIComponent(id)}`)
              .then((r) => r.item),
          // T026.03: the notification event is re-authorized at open time.
          resolveNotificationTarget,
        );
        const presses = new Set<string>();
        const openResponse = (response: NotificationTypes.NotificationResponse | null) => {
          if (disposed || !response || !client.token || passwordRequired.current) return;
          const data = alertData(response.notification);
          const { identifier } = response.notification.request;
          const press = Platform.OS === "ios" ? iosAlertPress(response) : null;
          if (!press) return openTap(data, identifier);
          // An app that was closed can get one press twice: from the listener and as the last response.
          const key = `${press.eventId} ${press.action}`;
          if (presses.has(key)) return;
          presses.add(key);
          if (isDirectPress(press)) void runPress(press, () => openTap(data, identifier));
          else openTap(data, identifier, press.action);
        };
        // M10-T11.2: a button of an iPhone alert that does something. The others open a page.
        const runPress = async (press: DirectPress, openPage: () => void) => {
          // Going to the front may cancel requests, so what opens the app waits until it is there.
          if (press.action !== "mark_read" && press.action !== "clear") await untilActive();
          if (disposed || !client.token || passwordRequired.current) return;
          const { ok, message, canRetry } = await runPressedButton(press, {
            request: (path, method, body) => client.request(path, method, body),
            changed: async () => notificationsChanged(),
          });
          if (disposed) return;
          // The chat shows the message that was sent.
          if (ok && press.action === "reply") openPage();
          else if (message) buttonEvent({ ok, message, ...(canRetry ? { again: () => void runPress(press, openPage) } : {}) });
        };
        const openTap = (data: Record<string, unknown>, identifier?: string, pressed = "") => {
          button = pressed;
          receipt(data, "opened");
          void target.open(data, identifier).catch((e: Error) => {
            if (!disposed) tapErrorEvent(e.message);
          });
        };
        // M10-T09.3: a tap on an alert that this app made. It waits in the phone until somebody is signed in.
        const openNative = async () => {
          const native = nativeCalls();
          if (disposed || !native?.takeOpenedAlert || !client.token || passwordRequired.current) return;
          const opened = parseOpenedAlert(await native.takeOpenedAlert().catch(() => ""));
          if (opened && !disposed) openTap(opened.data, undefined, opened.button);
        };
        const stopNative = onNativeAlertOpened(() => void openNative());
        const response = Notifications.addNotificationResponseReceivedListener(openResponse);
        void Promise.resolve(restored.current)
          .then(() => (disposed ? null : Notifications.getLastNotificationResponseAsync()))
          .then(openResponse)
          .then(openNative)
          .catch((e: Error) => {
            if (!disposed) errorEvent(e.message);
          });
        stop = () => {
          received.remove();
          tokenChange.remove();
          response.remove();
          stopNative();
          Notifications.setNotificationHandler(null);
        };
      })
      .catch((e: Error) => {
        if (!disposed) errorEvent(e.message);
      });
    return () => {
      disposed = true;
      stop();
    };
  }, [expoGo, scope, passwordRequired, restored]);

  useEffect(() => {
    if (registration.current?.userId !== sessionId) registration.current = null;
    if (sessionId && answered && Platform.OS !== "web")
      // T030: sign-out cleared the push token; resume pushes the person enabled.
      void shouldResumePush(sessionId, expoGo)
        .then((push) => registerEvent(push))
        .catch((e: Error) => errorEvent(e.message));
  }, [sessionId, answered, expoGo]);

  // M10-T09.4: alerts that are no longer true go away when the app comes to the front.
  useEffect(() => {
    if (!sessionId || !answered || !nativeCalls()?.shownAlerts) return;
    const check = () => {
      const native = nativeCalls();
      if (native && client.token) void checkShownAlerts({ native, request: (path) => client.request(path) }).catch(() => {});
    };
    check();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => listener.remove();
  }, [sessionId, answered]);

  return { device, registerDevice, forgetDevice };
}

const untilActive = () =>
  new Promise<void>((done) => {
    if (AppState.currentState === "active") return done();
    const listener = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      listener.remove();
      done();
    });
  });

function openTarget(target: NotificationDestination, selectChat: (id: string) => void, button: string) {
  if ("inbox" in target) {
    router.push({ pathname: "/(tabs)/inbox", params: { view: "notifications" } });
    return;
  }
  if ("route" in target) {
    if (target.route.pathname === "/chat/[id]") selectChat(target.route.params.id);
    router.push(target.route);
    return;
  }
  const { companyId } = target;
  if ("taskId" in target) {
    router.push({ pathname: "/task/[id]", params: { id: target.taskId, company: companyId } });
    return;
  }
  if ("expenseId" in target) {
    router.push({ pathname: "/expense/[id]", params: { id: target.expenseId, company: companyId } });
    return;
  }
  selectChat(target.conversationId);
  const { meetingId, occurrenceId, panel, messageId } = target;
  if (meetingId && occurrenceId) {
    if (panel === "lobby" && openActiveMeetingLobby({ company: companyId, meetingId, occurrenceId })) return;
    // T036: a meeting reminder opens its occurrence with Join. The button Join opens the check before it.
    const part = panel ?? (button === "join" ? "join" : undefined);
    router.push({
      pathname: "/meeting/[id]",
      params: { id: meetingId, occurrence: occurrenceId, company: companyId, ...(part ? { panel: part } : {}) },
    });
    return;
  }
  router.push({
    pathname: "/chat/[id]",
    params: {
      id: target.conversationId,
      company: companyId,
      ...(messageId ? { messageId } : {}),
      ...(button === "message" ? { write: "1" } : {}), // the button Message of a missed call: with the keyboard
    },
  });
}

// ---- The chat that is open on the screen (G-NOTIF-C10) ----

let openChat = "";
const setOpenChat = (id: string) => {
  openChat = id;
};

/** For the app layout: one call. Without it every alert shows its banner. */
export function useOpenChat() {
  const address = usePathname();
  useEffect(() => {
    const chat = /^\/chat\/([^/?]+)/.exec(address)?.[1] ?? "";
    setOpenChat(chat);
    // What the chat shows needs no alert any more (M10-T09.4).
    if (chat) void nativeCalls()?.clearChatAlerts?.(chat).catch(() => {});
    return () => setOpenChat("");
  }, [address]);
}

/** The person looks at this chat now. */
export const chatIsOpen = (id: string) => !!openChat && openChat === id && AppState.currentState === "active";

// A meeting reminder, a person who waits and a missed call carry the same chat, and they must still show. The type
// (alertType in backend/platform/push_providers.go) tells them apart. An alert without one keeps its banner.
const CHAT_ALERTS: readonly unknown[] = ["message", "mention", "update"];

const isOfOpenChat = (data: Record<string, unknown>) =>
  !!openChat && data.conversationId === openChat && CHAT_ALERTS.includes(data.alertType);
