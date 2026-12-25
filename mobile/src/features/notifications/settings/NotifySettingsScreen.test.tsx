// @vitest-environment happy-dom
// C-NOTIF-03: the rows of Notifications, the pause, and what is hidden when.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PhoneSettings } from "./notifySettingsApi";
import { NotifySettingsScreen } from "./NotifySettingsScreen";
import type { PauseView } from "./useNotifySettings";

const all: PhoneSettings = {
  muted: false, mentionsOnly: false, calls: true, mentions: true, meetings: true, work: true, sound: true,
  showDetails: false, quietStart: "22:00", quietEnd: "07:00",
};
const env = vi.hoisted(() => ({
  os: "android",
  strip: null as { state: string } | null,
  w: {
    company: "a",
    policyEpoch: 1,
    session: { user: { id: "u" }, companies: [{ id: "a", name: "Acme" }] },
    work: { me: { role: "member" }, company: { timezone: "Asia/Kolkata" } },
    registerDevice: vi.fn(async () => {}),
  },
  page: {
    status: "ready",
    readAgain: vi.fn(),
    settings: null as unknown,
    noPhone: false,
    saving: [] as string[],
    change: vi.fn(),
    pause: { choice: "off", only: [] } as unknown,
    pausing: false,
    setPause: vi.fn(),
  },
  rows: [] as { id: string; state: string; canAsk: boolean; page: string }[],
  verdict: "ready",
  turnOn: vi.fn(),
  openSettings: vi.fn(),
  openPhone: vi.fn(async () => {}),
  push: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("./useNotifySettings", () => ({ useNotifySettings: () => env.page }));
vi.mock("../useCallReadiness", () => ({
  useCallReadiness: () => ({
    readiness: { rows: env.rows, verdict: env.verdict },
    turnOn: env.turnOn,
    openSettings: env.openSettings,
  }),
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: async () => {} }),
  openNetworkSettings: async () => {},
}));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, children }: { title: string; children: ReactNode }) =>
    createElement("main", {}, createElement("h1", {}, title), children),
}));
vi.mock("../../../callsNative/bridge", () => ({ openPhoneSettings: env.openPhone }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => vi.fn() }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: {
      ...web.Platform,
      get OS() {
        return env.os;
      },
    },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

let root: Root;
let host: HTMLElement;
const show = () => act(async () => root.render(<NotifySettingsScreen />));
const switches = () => [...host.querySelectorAll<HTMLElement>('[role="switch"]')];
const row = (label: string) => switches().find((one) => one.getAttribute("aria-label")?.startsWith(label));
const labels = () => switches().map((one) => one.getAttribute("aria-label")?.split(",")[0]);
const press = (element: Element | null | undefined) =>
  act(async () => {
    if (!element) throw new Error(`Nothing to press in ${host.innerHTML}`);
    (element as HTMLElement).click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date("2026-12-24T10:50:00Z"), toFake: ["Date"] });
  Object.assign(env, { os: "android", strip: null, verdict: "ready", rows: [{ id: "alerts", state: "on", canAsk: false, page: "alerts" }] });
  env.w.session.companies = [{ id: "a", name: "Acme" }];
  env.w.work.me.role = "member";
  Object.assign(env.page, {
    status: "ready", settings: all, noPhone: false, saving: [], pausing: false,
    pause: { choice: "off", only: [] } satisfies PauseView,
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

// Every kind of alert the server sends, and the one row that switches it
const KINDS: Record<string, readonly string[]> = {
  Calls: ["call", "missed_call"],
  Messages: ["message_created", "message_automated", "thread_reply"],
  Mentions: ["message_mention", "mention_all"],
  Meetings: ["meeting_reminder", "meeting_invitation", "meeting_lobby"],
  Work: [
    "task:assignment", "task:update", "task:task_review", "task:deadline", "task:blocker", "expense:expense_review",
    "finance_extraction:receipt_review", "finance_duplicate:duplicate_review",
    "finance_reconciliation:reconciliation_review", "record:decision", "record:update", "intake:intake_triage",
    "bookmark:saved_reminder", "report_export:report_ready", "goal:update",
    "comment", "nudge", "finance", "review", "automation", "work_request",
  ],
};
it("has one row for every kind of alert", async () => {
  const kinds = Object.values(KINDS).flat();
  expect(new Set(kinds).size).toBe(kinds.length);
  await show();
  for (const label of Object.keys(KINDS)) expect(labels().filter((one) => one === label)).toEqual([label]);
  expect(labels()).toEqual(["Calls", "Messages", "Mentions", "Meetings", "Work", "Show details on the lock screen"]);
  expect(row("Calls")?.textContent).toContain("On");
  expect(row("Show details")?.textContent).toContain("Names and words are hidden");
});

it("says On or Off, and Messages Off keeps the mentions", async () => {
  env.page.settings = { ...all, mentionsOnly: true };
  await show();
  expect(row("Messages")?.getAttribute("aria-checked")).toBe("false");
  expect(row("Messages")?.textContent).toContain("Only messages that mention you");
  await press(row("Messages"));
  expect(env.page.change).toHaveBeenCalledWith("mentionsOnly", false);
});

it("hides the rows that an older server does not know", async () => {
  env.page.settings = { muted: false, mentionsOnly: false, quietStart: "", quietEnd: "" };
  await show();
  expect(labels()).toEqual(["Messages"]);
  env.page.settings = null;
  await show();
  expect(labels()).toEqual([]);
  expect(host.querySelector('[data-testid="notify-call-setup"]')).not.toBeNull();
  expect(host.querySelector('[data-testid="notify-quiet-hours"]')).not.toBeNull();
});

it("pauses, and shows the time when it ends", async () => {
  await show();
  await press(host.querySelector('[role="radio"][aria-label="Pause for 1 hour"]'));
  expect(env.page.setPause).toHaveBeenCalledWith("1");
  env.page.pause = { choice: "1", until: "2026-12-24T11:50:00Z", only: [] };
  await show();
  expect(host.textContent).toContain("Paused until 5:20 pm. Calls do not ring either.");
  await press(host.querySelector('[data-testid="notify-pause-open"]'));
  expect(env.page.setPause).toHaveBeenCalledWith("open");
  env.page.pause = { choice: "open", only: ["Acme"] };
  await show();
  expect(host.textContent).toContain("Paused until you turn it on. Only in Acme.");
});

it("shows the row of the company only with two companies", async () => {
  await show();
  expect(row("Alerts from")).toBeUndefined();
  env.w.session.companies = [{ id: "a", name: "Acme" }, { id: "b", name: "Beta" }];
  await show();
  expect(row("Alerts from Acme")?.getAttribute("aria-checked")).toBe("true");
  await press(row("Alerts from Acme"));
  expect(env.page.change).toHaveBeenCalledWith("muted", true);
  expect(host.textContent).toContain("On this phone, for Acme.");
});

it("says in red that alerts are off for this phone", async () => {
  env.rows = [{ id: "alerts", state: "off", canAsk: true, page: "alerts" }];
  await show();
  const alert = host.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Notifications are off on this phone.");
  expect(host.querySelector('[data-testid="notify-call-setup"]')?.textContent).toContain("One setting is off");
  await press(alert?.querySelector('[role="button"]'));
  expect(env.turnOn).toHaveBeenCalledWith("alerts");
});

it("tells a Viewer that calls do not ring, without a switch", async () => {
  env.w.work.me.role = "viewer";
  env.verdict = "viewer";
  await show();
  expect(row("Calls")).toBeUndefined();
  expect(host.textContent).toContain("With your role calls do not ring.");
});

it("has the sound as a switch on an iPhone and in the phone settings on Android", async () => {
  await show();
  await press(host.querySelector('[data-testid="notify-sound"]'));
  expect(env.openPhone).toHaveBeenCalledWith("alerts");
  env.os = "ios";
  await show();
  expect(host.querySelector('[data-testid="notify-sound"]')).toBeNull();
  await press(row("Sound"));
  expect(env.page.change).toHaveBeenCalledWith("sound", false);
});

it("opens the pages behind the rows", async () => {
  await show();
  expect(host.querySelector('[data-testid="notify-quiet-hours"]')?.textContent).toContain("10:00 pm to 7:00 am");
  await press(host.querySelector('[data-testid="notify-call-setup"]'));
  await press(host.querySelector('[data-testid="notify-quiet-hours"]'));
  expect(env.push.mock.calls.map(([to]) => to.pathname)).toEqual(["/call-setup", "/quiet-hours"]);
});

it("shows loading, failed and no internet without any value", async () => {
  Object.assign(env.page, { status: "loading", settings: undefined });
  await show();
  expect(host.textContent).toContain("Loading your settings");
  env.page.status = "failed";
  await show();
  expect(host.textContent).toContain("Your settings did not load");
  env.strip = { state: "off" };
  await show();
  expect(host.textContent).toContain("Notifications need internet");
  expect(switches()).toEqual([]);
});

it("cuts no text", async () => {
  await show();
  expect(host.innerHTML).not.toMatch(/-webkit-line-clamp|text-overflow: ellipsis/);
});
