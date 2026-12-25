// @vitest-environment happy-dom
// M9-T16.2 (G-MEET-C32): the page of a webinar for a person and for a host.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../../client";
import { WebinarScreen } from "./WebinarScreen";

const env = vi.hoisted(() => ({ w: {} as any, say: vi.fn(), request: vi.fn() }));
vi.mock("expo-router", () => ({ router: { back: vi.fn(), canGoBack: () => true, replace: vi.fn() } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../../client", () => ({
  client: { generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../useMeetingCalendar", () => ({ deviceTimeZone: () => "Asia/Kolkata" }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ title, strip, children }: any) => createElement("main", {}, createElement("h1", {}, title), strip, children),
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
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const PATH = "/companies/c/conversations/room/webinar";
const webinar = {
  id: "w", title: "Safety on site", description: "Bring your questions.", startsAt: "2026-12-30T10:00:00Z",
  registrationRequired: true, questionsOpen: true, state: "open", version: 4,
};
let state: Record<string, unknown>;
let questions: { questions: unknown[]; canModerate: boolean };
let failure: Error | null;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  failure = null;
  state = { webinar, canManage: false, canRegister: true, registered: false, full: false };
  questions = { questions: [{ id: "q", authorId: "asha", body: "Who brings the helmets?", state: "approved" }], canModerate: false };
  env.w = {
    company: "c",
    foreground: true,
    session: { user: { id: "me" } },
    work: { company: { id: "c", timezone: "Asia/Kolkata" }, people: [{ id: "asha", name: "Asha Rao" }] },
  };
  env.request.mockImplementation(async (path: string, method = "GET") => {
    if (failure) throw failure;
    if (method !== "GET") return {};
    if (path.endsWith("/registrations")) return { registrations: [{ userId: "asha", note: "I come late" }] };
    return structuredClone(path.endsWith("/questions") ? questions : state);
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

const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const show = () => settle(() => root.render(<WebinarScreen conversationId="room" />));
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const tap = (id: string) =>
  settle(() => {
    const button = byId(id);
    if (!button) throw new Error(`No ${id} in ${host.textContent}`);
    button.click();
  });
const press = (label: string) =>
  settle(() => {
    const button = [...host.querySelectorAll<HTMLElement>("[aria-label], button, [role=button]")]
      .filter((one) => (one.getAttribute("aria-label") ?? one.textContent) === label)
      .at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.textContent}`);
    button.click();
  });
const write = (id: string, words: string) =>
  settle(() => {
    const field = byId(id) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const sent = () =>
  env.request.mock.calls.filter(([, method]) => method && method !== "GET").map(([path, method, body]) => [method, path, body]);

it("signs up with a note, and gives the place back only after a question", async () => {
  await show();
  expect(host.textContent).toContain("Safety on site");
  expect(host.textContent).toContain("Wed 30 Dec, 3:30 pm");
  expect(host.textContent).toContain("Asha Rao, Everybody sees it");
  expect(byId("webinar-people")).toBe(null);
  expect(byId("webinar-ask")).toBe(null);
  await write("webinar-note", "I come late");
  state = { ...state, registered: true };
  await tap("webinar-sign-up");
  expect(sent()).toEqual([["POST", `${PATH}/registration`, { note: "I come late" }]]);
  expect(host.textContent).toContain("You are signed up.");
  expect(byId("webinar-ask")).not.toBe(null);

  await tap("webinar-leave");
  expect(sent()).toHaveLength(1);
  state = { ...state, registered: false };
  await press("Cancel my place");
  expect(sent()[1].slice(0, 2)).toEqual(["DELETE", `${PATH}/registration`]);
  expect(byId("webinar-sign-up")).not.toBe(null);
});

it.each([
  [{ full: true }, "All places are taken."],
  [{ canRegister: false }, "You cannot sign up in this chat."],
  [{ webinar: { ...webinar, state: "closed" } }, "This webinar is over."],
  [{ webinar: { ...webinar, state: "cancelled" } }, "This webinar was cancelled."],
  [{ webinar: { ...webinar, questionsOpen: false }, registered: true }, "The hosts take no new questions now."],
  [{ webinar: null }, "No webinar planned"],
])("says its state %#", async (more, words) => {
  state = { ...state, ...more };
  await show();
  expect(host.textContent).toContain(words);
  expect(byId("webinar-sign-up")).toBe(null);
});

it("lets a host answer, see the notes, stop questions and close after a yes", async () => {
  state = { ...state, canManage: true, registered: true, registrations: 1, audienceCap: 39 };
  questions.canModerate = true;
  await show();
  expect(host.textContent).toContain("1 of 39 places");
  expect(host.textContent).not.toContain("I come late");
  await press("Mark answered: Who brings the helmets?");
  await tap("webinar-people");
  expect(host.textContent).toContain("I come late");
  await press("Close");
  expect(host.textContent).not.toContain("I come late");
  await tap("webinar-questions");
  await tap("webinar-close");
  expect(sent()).toHaveLength(2);
  await press("Close webinar");
  expect(sent()).toEqual([
    ["POST", `${PATH}/questions/q`, { state: "answered" }],
    ["PATCH", PATH, { expectedWebinarId: "w", expectedVersion: 4, questionsOpen: false }],
    ["PATCH", PATH, { expectedWebinarId: "w", expectedVersion: 4, state: "closed" }],
  ]);
});

it("plans a webinar, and says what is missing", async () => {
  state = { ...state, webinar: null, canManage: true };
  await show();
  await tap("webinar-plan");
  expect(env.say).toHaveBeenCalledWith({ kind: "missing", title: "Give the webinar a title" });
  await write("webinar-title", "Safety");
  await tap("webinar-plan");
  expect(host.textContent).toContain("Choose the day.");
  expect(sent()).toEqual([]);
  await press("Tomorrow, Fri 25 Dec 2026");
  await tap("webinar-plan");
  expect(sent()).toEqual([["POST", PATH, { title: "Safety", startsAt: "2026-12-25T04:30:00.000Z" }]]);
});

it("tells a failure from a missing right, and tries again", async () => {
  failure = new NativeApiError(503, "", "Busy");
  await show();
  expect(host.textContent).toContain("The webinar did not load");
  failure = null;
  await press("Try again");
  expect(host.textContent).toContain("Safety on site");
  failure = new NativeApiError(403, "forbidden", "No");
  await tap("webinar-sign-up");
  expect(host.textContent).toContain("No webinar for you here");
  expect(host.textContent).not.toContain("Safety on site");
});
