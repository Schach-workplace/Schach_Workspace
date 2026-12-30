// @vitest-environment happy-dom
// U-NOTIF-07: the push logic does the same as before the move, and the new parts: groups, no banner for the open chat.
import { act, useLayoutEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { client } from "../../client";
import { reportNotificationReceipt } from "../../notifications";
import { iosAlertCategories } from "./iosAlertButtons";
import { chatIsOpen, useOpenChat, usePush, type AlertButtonResult } from "./usePush";

type Listener = (value: unknown) => void;
type Handler = { handleNotification: (n: unknown) => Promise<Record<string, boolean>> };
const env = vi.hoisted(() => ({
  go: false,
  platform: "android",
  granted: true,
  canAskAgain: true,
  resume: false,
  address: "/home",
  push: [] as unknown[],
  channels: new Map<string, { name: string; importance: number }>(),
  handler: null as unknown,
  received: (() => {}) as (value: unknown) => void,
  token: (() => {}) as (value: unknown) => void,
  response: (() => {}) as (value: unknown) => void,
  removed: 0,
  last: null as unknown,
  asked: 0,
  remembered: [] as string[],
  native: undefined as undefined | Record<string, (...given: never[]) => Promise<unknown>>,
  nativeDelivery: undefined as string | undefined,
  savedDevice: null as string | null,
  opened: "",
  tapped: () => {},
  appState: (() => {}) as (state: string) => void,
  state: "active",
  categories: [] as string[],
  phone: [] as string[],
  noToken: "",
}));
vi.mock("expo", () => ({ isRunningInExpoGo: () => env.go }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => env.savedDevice,
  setItemAsync: async (_key: string, id: string) => { env.savedDevice = id; },
}));
vi.mock("expo-router", () => ({
  router: { push: (to: unknown) => env.push.push(to) },
  usePathname: () => env.address,
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return env.platform;
    },
  },
  AppState: {
    get currentState() {
      return env.state;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      env.appState = listener;
      return { remove: () => {} };
    },
  },
}));
vi.mock("../../client", () => ({
  client: { token: "token", endpoint: "https://x.test", generation: 0, request: vi.fn() },
}));
vi.mock("../../callsNative/bridge", () => ({
  ANDROID_TELECOM_DELIVERY: "android_telecom_v1",
  nativeCallDelivery: async () => env.nativeDelivery,
  nativeCalls: () => env.native,
  onNativeAlertOpened: (listener: () => void) => {
    env.tapped = listener;
    return () => {};
  },
}));
vi.mock("../../callsNative/pushResume", () => ({
  shouldResumePush: async () => env.resume,
  rememberPushEnabled: async (id: string) => void env.remembered.push(id),
}));
vi.mock("../../meetingLobbyNotice", () => ({ openActiveMeetingLobby: () => false }));
vi.mock("../../notifications", () => ({
  notificationsChanged: vi.fn(),
  reportNotificationReceipt: vi.fn(async () => {}),
  resolveNotificationTarget: async (companyId: string, eventId: string) =>
    eventId === "gone"
      ? null
      : { companyId, eventId, conversationId: "room", ...(eventId === "meeting" ? { meetingId: "m", occurrenceId: "o" } : {}) },
}));
vi.mock("expo-notifications", () => {
  const listen = (key: "received" | "token" | "response") => (fn: Listener) => {
    env[key] = fn;
    return { remove: () => void env.removed++ };
  };
  return {
    AndroidImportance: { DEFAULT: 5, HIGH: 6 },
    setNotificationChannelAsync: async (id: string, channel: { name: string; importance: number }) =>
      void env.channels.set(id, channel),
    setNotificationCategoryAsync: async (id: string) => void env.categories.push(id),
    setNotificationHandler: (handler: unknown) => void (env.handler = handler),
    addNotificationReceivedListener: listen("received"),
    addPushTokenListener: listen("token"),
    addNotificationResponseReceivedListener: listen("response"),
    getLastNotificationResponseAsync: async () => env.last,
    requestPermissionsAsync: async () => {
      env.asked++;
      return { granted: env.granted, canAskAgain: env.canAskAgain };
    },
    getDevicePushTokenAsync: async () => {
      if (env.noToken) throw new Error(env.noToken);
      return { type: env.platform, data: "token-1" };
    },
  };
});

const calls = {
  onReceived: vi.fn(),
  enterCompany: vi.fn(),
  selectChat: vi.fn(),
  onError: vi.fn(),
  onTapError: vi.fn(),
};
let onButtonResult: ((result: AlertButtonResult) => void) | undefined;
let push: ReturnType<typeof usePush>;
let scope: { company: string; sessionId: string | undefined; foreground: boolean };
function Probe({ sessionId }: { sessionId: string | undefined }) {
  const now = useRef(scope);
  const required = useRef(false);
  const restored = useRef<Promise<void> | null>(null);
  const value = usePush({ sessionId, answered: true, scope: now, passwordRequired: required, restored, onButtonResult, ...calls });
  useOpenChat();
  useLayoutEffect(() => {
    push = value;
  });
  return null;
}

const request = vi.mocked(client.request);
const devices = () => request.mock.calls.filter(([path]) => path === "/devices").map(([, , body]) => body);
let root: Root;
const patient = { timeout: 4000, interval: 5 };
const show = async () => {
  await act(async () => root.render(<Probe sessionId={scope.sessionId} />));
  // React mounts only when the callback of act has ended, so waiting inside that callback waits for nothing.
  // expo-notifications loads on use, and on a busy computer that takes longer than any fixed time.
  await act(async () => {
    if (env.platform !== "web" && !env.go) await vi.waitFor(() => expect(env.handler).not.toBeNull(), patient);
    await new Promise((done) => setTimeout(done, 20));
  });
};
const tap = (data: object, identifier = "n") =>
  act(async () => env.response({ notification: { request: { identifier, content: { data } } } }));

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await import("expo-notifications");
  vi.clearAllMocks();
  Object.assign(env, {
    go: false, platform: "android", granted: true, canAskAgain: true, resume: false, address: "/home", push: [],
    handler: null, removed: 0, last: null, asked: 0, remembered: [], native: undefined, opened: "", phone: [],
    state: "active", categories: [], noToken: "", nativeDelivery: undefined, savedDevice: null,
  });
  onButtonResult = undefined;
  env.channels.clear();
  Object.assign(client, { token: "token", generation: 0 });
  scope = { company: "c", sessionId: "u", foreground: true };
  request.mockImplementation(async (path: string) =>
    (path === "/devices"
      ? { id: "device" }
      : { user: { id: "u" }, companies: [{ id: "c" }, { id: "d" }] }) as never,
  );
  root = createRoot(document.createElement("div"));
});
afterEach(async () => act(async () => root.unmount()));

it("registers once for a sign-in, without a token and without a question", async () => {
  await show();
  await show();
  expect(devices()).toEqual([{ platform: "android", name: "Workspace mobile" }]);
  expect(env.asked).toBe(0);
  expect(push.device).toBe("device");
});

it("attaches the token again after a sign-in when the person wanted alerts before", async () => {
  env.resume = true;
  await show();
  await act(async () => vi.waitFor(() => expect(devices()).not.toHaveLength(0), patient));
  expect(devices()).toEqual([expect.objectContaining({ pushProvider: "fcm", pushToken: "token-1" })]);
});

it("saves the new Android device and arms the receiver before advertising native calls", async () => {
  env.resume = true;
  env.nativeDelivery = "android_telecom_v1";
  const arm = vi.fn(async () => {
    expect(env.savedDevice).toBe("device");
    expect(devices()).toEqual([{ platform: "android", name: "Workspace mobile" }]);
  });
  env.native = { arm };
  await show();
  await act(async () => vi.waitFor(() => expect(push.device).toBe("device"), patient));
  expect(arm).toHaveBeenCalledOnce();
  expect(devices()[1]).toMatchObject({
    deviceId: "device", callDelivery: "android_telecom_v1", pushProvider: "fcm", pushToken: "token-1",
  });
});

it("registers ordinary Android notifications when the saved device cannot arm for calls", async () => {
  env.resume = true;
  env.nativeDelivery = "android_telecom_v1";
  env.savedDevice = "device";
  env.native = { arm: async () => { throw new Error("Call service unavailable"); } };
  await show();
  await act(async () => vi.waitFor(() => expect(push.device).toBe("device"), patient));
  expect(devices()).toEqual([expect.objectContaining({
    deviceId: "device", callDelivery: "", pushProvider: "fcm", pushToken: "token-1",
  })]);
});

it("makes exactly five groups, and the old names are gone", async () => {
  await show();
  await act(async () => push.registerDevice(true));
  expect([...env.channels.values()].map(({ name }) => name).sort()).toEqual([
    "Calls", "Meetings", "Mentions", "Messages", "Work",
  ]);
  // Only work is a quiet notice
  expect([...env.channels.values()].filter(({ importance }) => importance === 5).map(({ name }) => name)).toEqual(["Work"]);
  // The server of today sends these two ids
  expect(env.channels.get("schach-updates")?.name).toBe("Work");
  expect(env.channels.get("schach-incoming-calls")?.name).toBe("Calls");
  expect(env.remembered).toEqual(["u"]);
});

it("sends a new token only for the person who asked, and nothing after signing out", async () => {
  await show();
  await act(async () => env.token({ type: "android", data: "token-2" }));
  expect(devices()).toHaveLength(1);
  await act(async () => push.registerDevice(true));
  await act(async () => env.token({ type: "android", data: "token-2" }));
  expect(devices().at(-1)).toMatchObject({ deviceId: "device", pushToken: "token-2" });
  const sent = devices().length;
  scope.sessionId = undefined;
  await act(async () => push.forgetDevice());
  await show();
  await act(async () => env.token({ type: "android", data: "token-3" }));
  await act(async () => push.registerDevice(true));
  expect(devices()).toHaveLength(sent);
  expect(push.device).toBe("");
});

it("says how to switch alerts on when the phone says no", async () => {
  Object.assign(env, { granted: false, canAskAgain: false });
  await show();
  await expect(push.registerDevice(true)).rejects.toThrow("Enable them in device Settings");
  expect(devices()).toHaveLength(1);
  expect(env.remembered).toEqual([]);
});

// Found by the owner on 25 December 2026, in a build without the Firebase file
it("explains in plain words why there are no alerts, and sends nothing to the server", async () => {
  await show();
  env.noToken = "Default FirebaseApp is not initialized in this process. Did you configure `googleServicesFile`?";
  await expect(push.registerDevice(true)).rejects.toThrow(/^Alerts are not set up in this version of the app yet[.]/);
  env.noToken = "java.io.IOException: SERVICE_NOT_AVAILABLE";
  await expect(push.registerDevice(true)).rejects.toThrow(/^Your phone did not answer[.]/);
  expect(devices()).toHaveLength(1); // only the sign-in, without a token
  expect(env.remembered).toEqual([]);
});

it("shows no banner for the open chat, but still for its meeting, for other chats and never for a ringing call", async () => {
  env.address = "/chat/room";
  await show();
  const banner = async (title: string, data: object) => {
    const shown = await (env.handler as Handler).handleNotification({ request: { content: { title, data } } });
    return [shown.shouldShowBanner, shown.shouldShowList];
  };
  // The type decides, whatever the words are
  for (const alertType of ["message", "mention", "update"])
    expect(await banner("Any words", { conversationId: "room", alertType })).toEqual([false, true]);
  expect(await banner("New message", { conversationId: "other", alertType: "message" })).toEqual([true, true]);
  for (const alertType of ["meeting_reminder", "meeting_invitation", "meeting_lobby", "missed_call", undefined])
    expect(await banner("New message", { conversationId: "room", alertType })).toEqual([true, true]);
  expect(await banner("Incoming voice call", { conversationId: "other", callId: "k" })).toEqual([false, false]);
  env.address = "/home";
  await show();
  expect(await banner("New message", { conversationId: "room", alertType: "message" })).toEqual([true, true]);
});

it("opens the page of a tap once, and switches the company first", async () => {
  await show();
  const data = { eventId: "e", companyId: "d", conversationId: "room" };
  await tap(data);
  await tap(data);
  expect(calls.enterCompany.mock.calls).toEqual([["d"]]);
  expect(env.push).toEqual([{ pathname: "/chat/[id]", params: { id: "room", company: "d" } }]);
});

it("opens the alert that started the closed app", async () => {
  env.last = {
    notification: { request: { identifier: "n", content: { data: { eventId: "e", companyId: "c", conversationId: "room" } } } },
  };
  await show();
  expect(env.push).toEqual([{ pathname: "/chat/[id]", params: { id: "room", company: "c" } }]);
});

it("says that the target is gone and opens nothing", async () => {
  await show();
  await tap({ eventId: "gone", companyId: "c", conversationId: "room" });
  expect(env.push).toEqual([]);
  expect(calls.onTapError.mock.calls).toEqual([["This is no longer there."]]);
  expect(calls.onError).not.toHaveBeenCalled();
});

it.each(["web", "Expo Go"])("listens to nothing on %s", async (where) => {
  Object.assign(env, where === "web" ? { platform: "web" } : { go: true });
  await show();
  expect(env.handler).toBeNull();
  await expect(push.registerDevice(true)).rejects.toThrow("Push notifications");
  expect(env.asked).toBe(0);
});

// M10-T09: a build whose native part shows the alerts itself.
const withAlerts = () => {
  env.native = {
    armAlerts: async () => void env.phone.push("arm"),
    shownAlerts: async () => '[{"eventId":"old","companyId":"c"}]',
    showAlert: async (id: string, content: string) => void env.phone.push(`show:${id}:${content}`),
    clearChatAlerts: async (id: string) => void env.phone.push(`clear:${id}`),
    takeOpenedAlert: async () => {
      const { opened } = env;
      env.opened = "";
      return opened;
    },
  };
};

it("asks for alerts without words, and lets the phone show them only after the server agreed", async () => {
  withAlerts();
  await show();
  expect(devices()).toEqual([{ platform: "android", name: "Workspace mobile", alertDelivery: "preview_v1" }]);
  expect(env.phone).toEqual(["arm"]);
});

it("registers with an older server as before", async () => {
  withAlerts();
  request.mockImplementation(async (path: string, _method?: string, body?: unknown) => {
    if (path !== "/devices") return { user: { id: "u" }, companies: [{ id: "c" }] } as never;
    if ((body as object) && "alertDelivery" in (body as object)) throw Object.assign(new Error("Unknown field"), { status: 400 });
    return { id: "device" } as never;
  });
  await show();
  expect(devices()).toHaveLength(2);
  expect(devices()[1]).toEqual({ platform: "android", name: "Workspace mobile" });
  expect(push.device).toBe("device");
  expect(env.phone).toEqual([]);
  expect(calls.onError).not.toHaveBeenCalled();
});

it("opens the alert that the person tapped: at the start and later, Join with the check before the meeting", async () => {
  withAlerts();
  env.opened = JSON.stringify({ button: "open", eventId: "e", companyId: "c", conversationId: "room" });
  await show();
  expect(env.push).toEqual([{ pathname: "/chat/[id]", params: { id: "room", company: "c" } }]);
  env.opened = JSON.stringify({ button: "join", eventId: "meeting", companyId: "c", conversationId: "room" });
  await act(async () => {
    env.tapped();
    await new Promise((done) => setTimeout(done, 5));
  });
  expect(env.push.at(-1)).toEqual({ pathname: "/meeting/[id]", params: { id: "m", occurrence: "o", company: "c", panel: "join" } });
});

it("takes old alerts away when the app comes to the front, and those of a chat when it opens", async () => {
  withAlerts();
  env.address = "/chat/room";
  await show();
  expect(env.phone).toContain("clear:room");
  expect(chatIsOpen("room")).toBe(true);
  expect(chatIsOpen("other")).toBe(false);
  expect(env.phone.some((line) => line.startsWith("show:"))).toBe(false);
  request.mockImplementation(async () => {
    throw Object.assign(new Error("Not found"), { status: 404 });
  });
  await act(async () => env.appState("active"));
  await vi.waitFor(() => expect(env.phone).toContain("show:old:"));
});

// M10-T11: an iPhone has the ids in the trigger, and `content.data` is empty.
const alertOfIphone = (ids: object) => ({
  request: { identifier: "n", content: { title: "New message", data: null }, trigger: { type: "push", payload: { aps: {}, ...ids } } },
});
const pressOf = (ids: object, actionIdentifier = "expo.modules.notifications.actions.DEFAULT", userText?: string) => ({
  actionIdentifier, userText, notification: alertOfIphone(ids),
});
const press = (...given: Parameters<typeof pressOf>) =>
  act(async () => {
    env.response(pressOf(...given));
    await new Promise((done) => setTimeout(done, 20));
  });
const ids = { eventId: "e", companyId: "c", conversationId: "room", alertType: "message" };
const PREVIEW = "/companies/c/communication/notifications/e/preview";
const SEND = "/companies/c/conversations/room/messages";
const ADMIT = "/companies/c/meetings/m/lobby/w/admit";
const sentTo = (path: string) => request.mock.calls.filter(([to]) => to === path).map(([, , body]) => body);
const facts = { companyId: "c", eventId: "e", general: "New", title: "Person One", conversationId: "room" };
const answer = (more: Record<string, () => unknown>) =>
  request.mockImplementation(async (path: string) => {
    if (more[path]) return more[path]() as never;
    return (path === "/devices" ? { id: "device" } : { user: { id: "u" }, companies: [{ id: "c" }] }) as never;
  });
const offline = () => {
  throw Object.assign(new Error("No internet"), { status: 0 });
};

it("iPhone: registers for alerts with words, and sets the buttons only after the phone said yes", async () => {
  Object.assign(env, { platform: "ios", granted: false });
  await show();
  expect(devices()).toEqual([{ platform: "ios", name: "Workspace mobile", alertDelivery: "preview_v1" }]);
  await expect(push.registerDevice(true)).rejects.toThrow("disabled");
  expect(env.categories).toEqual([]);
  env.granted = true;
  await act(async () => push.registerDevice(true));
  expect(env.categories).toEqual(iosAlertCategories.map(({ id }) => id));
  expect(devices().at(-1)).toMatchObject({ pushProvider: "apns", pushToken: "token-1", alertDelivery: "preview_v1" });
  expect(env.channels.size).toBe(0);
});

it("iPhone: reads the ids of an alert that arrives", async () => {
  Object.assign(env, { platform: "ios", address: "/chat/room" });
  await show();
  await act(async () => env.received(alertOfIphone(ids)));
  expect(vi.mocked(reportNotificationReceipt).mock.calls).toEqual([["c", "e", "device", "displayed"]]);
  const shown = (more: object) => (env.handler as Handler).handleNotification(alertOfIphone({ ...ids, ...more }));
  expect(await shown({})).toMatchObject({ shouldShowBanner: false, shouldShowList: true });
  expect(await shown({ alertType: "missed_call", missedCallId: "k" })).toMatchObject({ shouldShowBanner: true });
  expect(await shown({ alertType: undefined, callId: "k" })).toMatchObject({ shouldShowBanner: false, shouldShowList: false });
});

it("iPhone: opens the page of a tap, also of the one that started the closed app", async () => {
  Object.assign(env, { platform: "ios", last: pressOf(ids) });
  await show();
  expect(env.push).toEqual([{ pathname: "/chat/[id]", params: { id: "room", company: "c" } }]);
  await press({ ...ids, eventId: "e2" });
  expect(env.push).toHaveLength(2);
});

it("iPhone: Join opens the check before the meeting, Message opens the chat with the keyboard", async () => {
  env.platform = "ios";
  await show();
  await press({ ...ids, eventId: "meeting" }, "join");
  expect(env.push.at(-1)).toEqual({ pathname: "/meeting/[id]", params: { id: "m", occurrence: "o", company: "c", panel: "join" } });
  await press({ ...ids, eventId: "missed" }, "message");
  expect(env.push.at(-1)).toEqual({ pathname: "/chat/[id]", params: { id: "room", company: "c", write: "1" } });
});

it("iPhone: sends a reply once, also when the closed app gets the press twice, and opens the chat", async () => {
  answer({ [PREVIEW]: () => ({ ...facts, type: "message", messageId: "msg", threadRootId: "root" }), [SEND]: () => ({}) });
  Object.assign(env, { platform: "ios", last: pressOf(ids, "reply", "On my way") });
  await show();
  await press(ids, "reply", "On my way");
  expect(sentTo(SEND)).toEqual([{ clientMessageId: "alert-e", body: "On my way", replyToId: "root" }]);
  expect(env.push).toEqual([{ pathname: "/chat/[id]", params: { id: "room", company: "c" } }]);
  expect(calls.onTapError).not.toHaveBeenCalled();
});

it("iPhone: keeps the words of a reply that was not sent, and tries again with the same number", async () => {
  answer({ [PREVIEW]: () => ({ ...facts, type: "message" }), [SEND]: offline });
  env.platform = "ios";
  const told: AlertButtonResult[] = [];
  onButtonResult = (result) => void told.push(result);
  await show();
  await press(ids, "reply", "On my way");
  expect(told).toEqual([{ ok: false, message: "Message not sent: On my way", again: expect.any(Function) }]);
  expect(env.push).toEqual([]);
  answer({ [PREVIEW]: () => ({ ...facts, type: "message" }), [SEND]: () => ({}) });
  await act(async () => {
    told[0]?.again?.();
    await new Promise((done) => setTimeout(done, 20));
  });
  expect(sentTo(SEND)).toHaveLength(2);
  expect(new Set(sentTo(SEND).map((body) => (body as { clientMessageId: string }).clientMessageId))).toEqual(new Set(["alert-e"]));
  expect(env.push).toHaveLength(1);
});

it("iPhone: Approve waits until the app is in front, and says what became of it", async () => {
  answer({
    [PREVIEW]: () => ({ ...facts, type: "meeting_lobby", meetingId: "m", waitingId: "w", waitingVersion: 4 }),
    [ADMIT]: () => ({}),
  });
  Object.assign(env, { platform: "ios", state: "background" });
  const told: AlertButtonResult[] = [];
  onButtonResult = (result) => void told.push(result);
  await show();
  await press({ ...ids, alertType: "meeting_lobby" }, "approve");
  expect(sentTo(ADMIT)).toEqual([]);
  await act(async () => {
    env.appState("active");
    await new Promise((done) => setTimeout(done, 20));
  });
  expect(sentTo(ADMIT)).toEqual([{ expectedVersion: 4 }]);
  expect(told).toEqual([{ ok: true, message: "Request approved" }]);
});

it("iPhone: tells a problem as an error of the tap when nobody listens to the buttons", async () => {
  answer({ [PREVIEW]: offline });
  env.platform = "ios";
  await show();
  await press(ids, "reject");
  expect(calls.onTapError.mock.calls).toEqual([["This did not work. Try again."]]);
});

it("iPhone: Mark read works in the background and opens nothing", async () => {
  answer({ [PREVIEW]: () => ({ ...facts, type: "message", messageId: "msg" }) });
  Object.assign(env, { platform: "ios", state: "background" });
  await show();
  await press(ids, "mark_read");
  expect(sentTo("/companies/c/communication/notifications/read")).toEqual([{ eventIds: ["e"] }]);
  expect(env.push).toEqual([]);
  expect(calls.onTapError).not.toHaveBeenCalled();
});

it("stops listening when the app closes the workspace", async () => {
  await show();
  await act(async () => root.unmount());
  expect(env.removed).toBe(3);
  expect(env.handler).toBeNull();
  root = createRoot(document.createElement("div"));
});
