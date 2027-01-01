// @vitest-environment happy-dom
// C-GUEST-01: an honest empty list, the right word for every guest, and rows that stay when the server is down.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuestListSheet } from "./GuestListSheet";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../client", () => ({ NativeApiError: class extends Error {}, client: { request: env.request } }));
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../meetings/useMeetingCalendar", () => ({ deviceTimeZone: () => "Asia/Kolkata" }));
vi.mock("../../ui/Message", () => ({ useMessage: () => () => {}, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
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

const guest = (id: string, displayName: string, more: object) => ({
  id, displayName, occurrenceId: "o", guest: true, version: 1, createdAt: "2026-12-24T10:00:00Z", ...more,
});
let root: Root;
let host: HTMLElement;
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  act(async () => {
    all(label).at(-1)!.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const show = () =>
  act(async () => {
    root.render(<GuestListSheet company="co" meetingId="m" occurrenceId="o" onClose={() => {}} />);
    await vi.advanceTimersByTimeAsync(10);
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T10:05:00Z") });
  vi.resetAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("says that nobody is here only after the server said it", async () => {
  let answer!: (value: unknown) => void;
  env.request.mockReturnValueOnce(new Promise((resolve) => {
    answer = resolve;
  }));
  await show();
  expect(host.textContent).toContain("Loading the guests");
  expect(host.textContent).not.toContain("No guests yet");
  await act(async () => answer({ guests: [] }));
  expect(host.textContent).toContain("No guests yet");
});

it("has a word for every guest, and buttons only where something can be done", async () => {
  env.request.mockResolvedValue({
    guests: [
      guest("1", "Kiran", { state: "waiting", company: "Glass Works", requestedAt: "2026-12-24T10:03:00Z" }),
      guest("2", "Sam", { state: "admitted" }),
      guest("3", "Ann", { state: "removed", endReason: "denied" }),
      guest("4", "Raj", { state: "removed", endReason: "link_revoked" }),
      guest("5", "Mia", { state: "left" }),
      guest("6", "Leo", { state: "removed", endReason: "meeting_ended" }),
      guest("7", "Tom", { state: "removed", endReason: "removed" }),
    ],
  });
  await show();
  expect(all("Kiran, guest, Waiting to join, Glass Works, Today, 3:33 pm")).toHaveLength(1);
  for (const words of ["Sam, guest, Approved", "Ann, guest, Not let in", "Raj, guest, Link stopped", "Mia, guest, Left", "Leo, guest, Access ended", "Tom, guest, Removed"])
    expect(all(words)).toHaveLength(1);
  for (const words of ["Approve Kiran", "Reject Kiran", "Remove Sam"]) expect(all(words)).toHaveLength(1);
  for (const words of ["Approve Sam", "Remove Ann", "Remove Mia"]) expect(all(words)).toHaveLength(0);

  await press("Approve Kiran");
  expect(env.request).toHaveBeenCalledWith("/companies/co/meetings/m/guests/1/admit", "POST", { expectedVersion: 1 }, expect.anything());
  // Putting somebody out asks first
  await press("Remove Sam");
  expect(host.textContent).toContain("Remove Sam?");
  expect(env.request).not.toHaveBeenCalledWith("/companies/co/meetings/m/guests/2/remove", "POST", expect.anything(), expect.anything());
  await press("Remove");
  expect(env.request).toHaveBeenCalledWith("/companies/co/meetings/m/guests/2/remove", "POST", { expectedVersion: 1 }, expect.anything());
});

it.each([10, 15, 25, 50, 100])("accepts rapid decisions with %d requests waiting", async (count) => {
  let release!: (value: unknown) => void;
  const blocked = new Promise((resolve) => { release = resolve; });
  const waiting = Array.from({ length: count }, (_, i) => guest(String(i), 'Visitor ' + String(i).padStart(3, '0'), { state: 'waiting' }));
  env.request.mockImplementation((path, method) => {
    if (method !== "POST") return Promise.resolve({ guests: waiting });
    return path.includes("/0/") ? blocked : Promise.resolve({});
  });
  await show();
  expect(all("Approve Visitor ")).toHaveLength(count);
  await press("Approve Visitor 000");
  await press("Approve Visitor 001");
  await press("Reject Visitor 002");
  await press("Reject");
  const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");
  expect(posts()).toHaveLength(3);
  expect(posts().map(([path]) => path.split("/").slice(-2).join("/"))).toEqual(["0/admit", "1/admit", "2/remove"]);
  await act(async () => { release({}); });
  expect(posts()).toHaveLength(3);
}, 15_000);

it("keeps the rows when the server is down, without buttons on old rows", async () => {
  env.request.mockResolvedValue({ guests: [guest("1", "Kiran", { state: "waiting" })] });
  await show();
  env.request.mockRejectedValue(Object.assign(new Error("The server is down."), { status: 503 }));
  await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
  expect(all("Kiran, guest")).toHaveLength(1);
  expect(all("Approve Kiran")).toHaveLength(0);
  expect(host.textContent).toContain("The server is down.");
});
