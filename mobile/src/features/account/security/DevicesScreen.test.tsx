// @vitest-environment happy-dom
// M11-T04.2: the rows of My devices, and Sign out for another device and for this phone.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DevicesScreen, deviceDates } from "./DevicesScreen";
import type { Device } from "./useDevices";

const env = vi.hoisted(() => ({ list: [] as unknown[], revoke: vi.fn(), request: vi.fn(), say: vi.fn() }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({ company: "c", foreground: true, policyEpoch: 1, device: "d1", session: { user: { id: "me" } } }),
}));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ page, children }: { page: string; children?: ReactNode }) =>
    createElement("main", { "data-frame": page }, children),
}));
vi.mock("../../meetings/useMeetingCalendar", () => ({ deviceTimeZone: () => "Asia/Kolkata" }));
vi.mock("../../more/SignOutSheet", () => ({
  SignOutSheet: ({ open }: { open: boolean }) => (open ? createElement("aside", {}, "Sign out of this phone?") : null),
}));
// The sheet has its own test
vi.mock("../../../ui/ConfirmSheet", () => ({
  ConfirmSheet: ({ open, title, error, onConfirm }: {
    open: boolean; title: string; error?: string; onConfirm: () => void;
  }) => (open ? createElement("section", {}, title, error, createElement("button", { onClick: onConfirm })) : null),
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
  return { ...web, Platform: { ...web.Platform, OS: "android" } };
});

const device = (id: string, change: Partial<Device> = {}): Device => ({
  id, name: "Workspace mobile", platform: "android", active: true, ...change,
});
let root: Root;
let host: HTMLElement;
let now = 0;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000)); // no press is a double tap
  env.list = [device("d2", { platform: "ios" }), device("d1"), device("d3", { active: false, platform: "web" })];
  env.revoke.mockReset().mockResolvedValue({ ok: true });
  env.request.mockReset().mockImplementation(async (path: string) =>
    path === "/devices" ? { devices: env.list } : env.revoke(path));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const show = () => act(async () => root.render(<DevicesScreen />));
const press = (label: string) =>
  act(async () => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
const confirm = () => act(async () => host.querySelector<HTMLElement>("section button")!.click());
const rows = () => [...host.querySelectorAll('[data-testid="device"]')].map((row) => row.textContent);

it("shows this phone first and no device that is signed out", async () => {
  await show();
  expect(rows()).toEqual(["Android phoneThis phone", "iPhone"]);
});

it("signs another device out after the question", async () => {
  await show();
  await press("Sign out iPhone");
  expect(env.revoke).not.toHaveBeenCalled();
  await confirm();
  expect(env.revoke).toHaveBeenCalledWith("/devices/d2/revoke");
  expect(rows()).toEqual(["Android phoneThis phone"]);
  expect(host.textContent).toContain("No other device is signed in.");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "done" }));
});

it("uses the sign-out of the app for this phone", async () => {
  await show();
  await press("Sign out of this phone");
  expect(host.querySelector("aside")).not.toBeNull();
  expect(env.revoke).not.toHaveBeenCalled();
});

it("keeps the question open with the reason when nothing answers", async () => {
  env.revoke.mockRejectedValue(Object.assign(new Error("No answer."), { status: 0, code: "network" }));
  await show();
  await press("Sign out iPhone");
  await confirm();
  expect(host.querySelector("section")?.textContent).toContain("We cannot reach Workplace.");
  expect(rows()).toHaveLength(2);
});

it("closes the question and loads the list again when the device changed meanwhile", async () => {
  env.revoke.mockRejectedValue(Object.assign(new Error("Changed."), { status: 409 }));
  await show();
  env.list = [device("d1")];
  await press("Sign out iPhone");
  await confirm();
  expect(host.querySelector("section")).toBeNull();
  expect(rows()).toHaveLength(1);
});

it("has words for no device and for a failed read", async () => {
  env.list = [];
  await show();
  expect(host.textContent).toContain("No other device");
  await act(async () => root.render(null));
  env.request.mockRejectedValueOnce(new Error("No answer."));
  await show();
  expect(host.textContent).toContain("We could not load your devices");
  await press("Try again");
  expect(host.textContent).toContain("No other device");
});

it("says when a device was added and last used", () => {
  const today = new Date("2026-12-24T10:00:00Z");
  const words = deviceDates(
    device("d2", { createdAt: "2026-10-03T06:00:00Z", lastSeenAt: "2026-12-24T05:00:00Z" }),
    "Asia/Kolkata",
    today,
  );
  expect(words).toMatch(/^Added 3 Oct\. Last used today, \d{1,2}:\d{2} (am|pm)$/);
  expect(deviceDates(device("d2"), "Asia/Kolkata", today)).toBe("");
});
