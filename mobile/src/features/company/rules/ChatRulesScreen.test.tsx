// @vitest-environment happy-dom
// C-COMP-01: without the right for a part, the value and a short reason stand there, never Change. The row Activity record
// comes only with its right. A Member opens nothing.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatRulesScreen } from "./ChatRulesScreen";

const env = vi.hoisted(() => ({ w: {} as any, policy: {} as any, request: vi.fn(), push: vi.fn(), say: vi.fn() }));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null, retry: async () => {} }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ title, children }: any) => createElement("main", {}, createElement("h1", {}, title), children),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const rule = (days: number) => ({ days, source: "company" });
const policy = () => ({
  version: 4, role: "founder", retention: { messages: rule(365), files: rule(365), recordings: rule(90) },
  overrides: { messageRetentionDays: 365, fileRetentionDays: null, recordingRetentionDays: 90 },
  defaults: { messages: 730, files: 365, recordings: 90 }, limits: { messages: 3650, files: 3650, recordings: 365 },
  guests: { allowed: true, linkMaxMinutes: null, linkMaxUses: 5 },
  editors: { retention: "founder", guests: "ceo", holds: "admin", exports: "ceo" },
  can: { retention: true, guests: true, holds: true, exports: true },
  kinds: [{ kind: "messages", label: "Messages", class: "messages" }],
  rooms: [{ conversationId: "r", title: "Site updates", retention: { messages: rule(30), files: rule(30), recordings: rule(30) } }],
  hiddenRooms: 2, moreRooms: false, holds: [] as object[],
  removedLast30Days: [{ kind: "messages", label: "Messages", count: 12 }], lastSweepAt: "2026-12-24T10:00:00Z",
});
let root: Root;
let host: HTMLElement;
const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const open = () => settle(() => root.render(<ChatRulesScreen />));
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) =>
  settle(() => {
    const button = find(id);
    if (!button) throw new Error(`No ${id} in ${host.innerHTML}`);
    button.click();
  });
const pressLabel = (label: string) =>
  settle(() => {
    const button = [...host.querySelectorAll<HTMLElement>("[aria-label]")]
      .filter((one) => one.getAttribute("aria-label")?.startsWith(label))
      .at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const as = (role: string) => {
  env.w = { ...env.w, work: { ...env.w.work, me: { id: "me", role } } };
};
const writes = () => env.request.mock.calls.filter(([, method]) => method);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.policy = policy();
  env.request.mockReset().mockImplementation(async (path: string, method?: string, body?: any) => {
    if (method === "PATCH") {
      env.policy = { ...env.policy, version: 5 };
      if ("guestLinkMaxMinutes" in body)
        env.policy = { ...env.policy, guests: { ...env.policy.guests, linkMaxMinutes: body.guestLinkMaxMinutes } };
    }
    return path.endsWith("/preview") ? { impact: [], total: 0, confirmation: "signed" } : structuredClone(env.policy);
  });
  env.w = {
    company: "c", foreground: true,
    work: { company: { id: "c", timezone: "Asia/Kolkata" }, people: [{ id: "me", name: "Aarav Sharma" }] },
  };
  as("founder");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("shows a founder every rule with Change", async () => {
  await open();
  for (const words of [
    "Last cleaned up", "Removed in the last 30 days: Messages 12", "Site updates: Messages 30 days",
    "2 private chats have their own rule.", "Nothing is on hold", "Until the meeting ends", "5 guests",
  ])
    expect(host.textContent).toContain(words);
  expect(find("rules-keep-messages")?.getAttribute("aria-label")).toBe("Messages, 365 days, Change");
  await press("rules-activity-record");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/company/activity-record", params: { company: "c" } });
});

it("says when a number is the default and not a choice of the company", async () => {
  env.policy.retention = { ...env.policy.retention, recordings: { days: 90, source: "deployment" } };
  await open();
  expect(find("rules-keep-recordings")?.getAttribute("aria-label")).toBe("Recordings, 90 days, the default, Change");
  expect(find("rules-keep-messages")?.getAttribute("aria-label")).toBe("Messages, 365 days, Change");
});

it("shows a Company admin without the right the value and a reason, and no Activity record", async () => {
  as("admin");
  env.policy = { ...env.policy, role: "admin", can: { retention: false, guests: false, holds: false, exports: false } };
  await open();
  expect(find("rules-keep-messages")?.getAttribute("aria-label")).toBe("Messages, 365 days");
  expect(host.textContent).toContain("Only the founder can change this.");
  expect(host.textContent).toContain("Only the founder and the CEO can change this.");
  expect(host.textContent).not.toContain("Change");
  expect(find("rules-stop")).toBeNull();
  expect(find("rules-activity-record")).toBeNull();
});

it.each(["member", "manager", "head", "finance", "viewer"])("opens nothing for the role %s", async (role) => {
  as(role);
  await open();
  expect(host.textContent).toContain("You cannot open these rules");
  expect(env.request).not.toHaveBeenCalled();
});

it("saves how long a guest link works", async () => {
  await open();
  await press("rules-link-time");
  await pressLabel("1 day");
  await press("rule-save");
  expect(writes()).toEqual([
    ["/companies/c/connect/v2/policy", "PATCH", { expectedVersion: 4, guestLinkMaxMinutes: 1440 }],
  ]);
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Rule saved" });
  expect(find("rules-link-time")?.getAttribute("aria-label")).toBe("A link works for, 1 day, Change");
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});

it("asks for a reason before the deletion stops", async () => {
  await open();
  await press("rules-stop");
  await press("hold-save");
  expect(host.textContent).toContain("Write why nothing may be deleted.");
  expect(writes()).toEqual([]);
});

it("says neither the name nor the reason of a hold in a private chat", async () => {
  env.policy.holds = [
    {
      id: "h", scope: "room", hidden: true, title: "Private name", kind: "files", label: "Files", reason: "Private reason",
      placedBy: "me", placedAt: "2026-12-20T10:00:00Z",
    },
  ];
  await open();
  expect(host.textContent).toContain("Files, A private chat you are not in");
  expect(host.innerHTML).not.toContain("Private name");
  expect(host.innerHTML).not.toContain("Private reason");
  await press("rules-hold-end");
  expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Files, A private chat you are not in, since 20 Dec");
  expect(host.innerHTML).not.toContain("Private name");
  expect(host.innerHTML).not.toContain("Private reason");
});

it("checks what is deleted, then ends the hold with a second tap", async () => {
  env.policy.holds = [
    { id: "h", scope: "company", kind: "", label: "Everything", reason: "Audit", placedBy: "me", placedAt: "2026-12-20T10:00:00Z" },
  ];
  await open();
  expect(find("rules-hold")?.getAttribute("aria-label")).toBe("Everything, Audit, Aarav Sharma, 20 Dec, 3:30 pm");
  await press("rules-hold-end");
  const question = host.querySelector('[role="dialog"]')?.textContent;
  expect(question).toContain("Everything, since 20 Dec, 3:30 pm.");
  expect(question).toContain("Nothing is old enough to be deleted now.");
  expect(writes()).toHaveLength(1);
  env.policy.holds = [];
  await pressLabel("End hold");
  expect(writes().at(-1)?.[0]).toContain("/holds/h/release");
  expect(host.textContent).toContain("Nothing is on hold");
});
