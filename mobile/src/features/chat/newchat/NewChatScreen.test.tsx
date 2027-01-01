// @vitest-environment happy-dom
// C-CHAT-19, the side One person and the way to the side Group. The group itself is in NewGroupScreen.test.tsx.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NewChatScreen } from "./NewChatScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  select: vi.fn(),
  request: vi.fn(),
  router: { replace: vi.fn(), dismissTo: vi.fn() },
  clock: 1_000_000,
}));
vi.mock("../../../client", () => ({ client: { request: env.request } }));
// The list of the whole company has its own test (useNewChat.test.tsx)
vi.mock("../../meetings/useCompanyPeople", () => ({
  useEverybody: (_company: string, known: { id: string; active: boolean }[] = [], me = "") => ({
    people: known.filter(({ id, active }) => active && id !== me), failed: false, retry: () => undefined,
  }),
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ children, strip }: { children: ReactNode; strip?: ReactNode }) => (
    <main>
      {children}
      {strip}
    </main>
  ),
}));
vi.mock("expo-router", () => ({ router: env.router, usePreventRemove: () => () => {} }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => () => {}, MessageLayer: () => null }));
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
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const workspace = (role = "member") => ({
  company: "c", session: { user: { id: "me" } }, select: env.select, refresh: async () => {},
  work: {
    me: { role },
    people: [
      { id: "me", name: "Asha Verma", active: true },
      { id: "u2", name: "Vikram Desai", title: "Head of design", active: true },
      { id: "u3", name: "Neha Kapoor", title: "Buyer", active: true },
      { id: "u4", name: "Vik Old", active: false },
    ],
  },
});
let root: Root;
let host: HTMLElement;
const show = () => act(async () => root.render(<NewChatScreen />));
const words = () => host.textContent ?? "";
const rows = () => [...host.querySelectorAll<HTMLElement>('[data-testid="new-chat-person"]')];
const press = (element: HTMLElement | null | undefined) =>
  act(async () => {
    if (!element) throw new Error(`Nothing to press in ${host.innerHTML}`);
    element.click();
  });
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const type = (value: string) =>
  act(async () => {
    const field = find("Find a person") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (env.clock += 1000));
  env.w = workspace();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("lists only active people, and opens one chat for two taps", async () => {
  let finish!: (value: object) => void;
  env.request.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  await show();
  expect(rows()).toHaveLength(2);
  await type("vik");
  expect(rows()).toHaveLength(1);
  expect(words()).toContain("Head of design");
  await press(rows()[0]);
  await press(rows()[0]);
  expect(env.request).toHaveBeenCalledExactlyOnceWith(
    "/companies/c/conversations", "POST", expect.objectContaining({ kind: "dm", participantIds: ["u2"] }),
  );
  await act(async () => finish({ id: "d1" }));
  expect(env.select).toHaveBeenCalledWith("d1");
  expect(env.router.replace).toHaveBeenCalledExactlyOnceWith({ pathname: "/chat/[id]", params: { id: "d1", company: "c" } });
});

it("does not tell who has blocked whom, and offers a new try for other errors", async () => {
  env.request.mockRejectedValueOnce(new Error("Your role does not permit this action."));
  await show();
  await press(rows()[0]);
  expect(words()).toContain("You cannot write to this person.");
  expect(words()).not.toContain("Try again");
  env.request.mockRejectedValueOnce(new Error("Cannot reach the server."));
  await press(rows()[1]);
  expect(words()).toContain("Cannot reach the server.");
  env.request.mockResolvedValueOnce({ id: "d2" });
  await press(find("Try again"));
  expect(env.request.mock.calls.at(-1)?.[2]).toMatchObject({ participantIds: ["u3"] });
  expect(env.select).toHaveBeenCalledWith("d2");
});

it("says when nobody has the name", async () => {
  await show();
  await type("zzz");
  expect(words()).toContain("No person found");
  await press(find("Clear"));
  expect(rows()).toHaveLength(2);
});

it("shows the page for a new group on the side Group, and comes back to the people", async () => {
  await show();
  expect(host.querySelector('[data-testid="group-create"]')).toBeNull();
  await press(find("Group"));
  expect(host.querySelector('[data-testid="group-name"]')).not.toBeNull();
  expect(host.querySelector('[data-testid="group-create"]')).not.toBeNull();
  expect(rows()).toHaveLength(0);
  expect(env.router.dismissTo).not.toHaveBeenCalled(); // not the page of before
  await press(find("One person"));
  expect(host.querySelector('[data-testid="group-create"]')).toBeNull();
  expect(rows()).toHaveLength(2);
});

it("lets a viewer start no chat", async () => {
  env.w = workspace("viewer");
  await show();
  expect(rows()).toHaveLength(0);
  expect(words()).toContain("You can only read chats");
});
