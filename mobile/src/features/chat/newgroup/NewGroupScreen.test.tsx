// @vitest-environment happy-dom
// C-CHAT-19, the side Group: the name, the people, 100 people, one group for two taps, going back.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NewGroupScreen } from "./NewGroupScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  select: vi.fn(),
  request: vi.fn(),
  say: vi.fn(),
  strip: null as { state: string } | null,
  router: { replace: vi.fn() },
  held: false,
  leave: (_options: { repeat: () => void }) => {},
  free: vi.fn(),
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
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ children, strip }: Record<string, ReactNode>) => (
    <main>
      {children}
      <footer>{strip}</footer>
    </main>
  ),
}));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean, callback: typeof env.leave) => {
    env.held = held;
    env.leave = callback;
    return env.free;
  },
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/icons", () => {
  const Icon = () => createElement("i");
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions }: { open: boolean; title: string; children?: ReactNode; actions?: ReactNode }) =>
    open ? (
      <section role="dialog" aria-label={title}>
        {children}
        {actions}
      </section>
    ) : null,
}));
vi.mock("../../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const person = (id: string, name: string) => ({ id, name, title: "Buyer", active: true });
const workspace = (people: object[], role = "member") => ({
  company: "c",
  session: { user: { id: "me" } },
  select: env.select,
  refresh: async () => {},
  work: { me: { role }, people: [person("me", "Asha Verma"), ...people] },
});
let root: Root;
let host: HTMLElement;
const show = () => act(async () => root.render(<NewGroupScreen />));
/** The whole spoken name, or its start: "Group name, required". */
const find = (label: string) =>
  host.querySelector<HTMLElement>(`[aria-label="${label}"]`) ??
  host.querySelector<HTMLElement>(`[aria-label^="${label},"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const type = (label: string, value: string) =>
  act(async () => {
    const field = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const note = () => host.querySelector("footer")!.textContent;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.request.mockReset().mockResolvedValue({ id: "g1" });
  env.strip = null;
  vi.spyOn(Date, "now").mockImplementation(() => (env.clock += 1000)); // two taps are never one double tap
  env.w = workspace([person("u2", "Vikram Desai"), person("u3", "Neha Kapoor")]);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("says what is missing, then makes one group for two taps", async () => {
  await show();
  expect(note()).toContain("Name is missing");
  await press("Create group");
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "missing", title: "Name is missing" }));
  await type("Group name", "Site team");
  expect(note()).toContain("No people chosen");
  await press("Vikram Desai, Buyer");
  await press("Neha Kapoor, Buyer");
  expect(note()).toContain("2 people chosen");
  let finish!: (value: object) => void;
  env.request.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  await press("Create group");
  await act(async () => host.querySelector<HTMLElement>('[data-testid="group-create"]')?.click());
  expect(env.request).toHaveBeenCalledExactlyOnceWith("/companies/c/conversations", "POST", {
    kind: "group",
    title: "Site team",
    public: false,
    participantIds: ["u2", "u3"],
  });
  await act(async () => finish({ id: "g1" }));
  expect(env.free).toHaveBeenCalled();
  expect(env.select).toHaveBeenCalledWith("g1");
  expect(env.router.replace).toHaveBeenCalledExactlyOnceWith({ pathname: "/chat/[id]", params: { id: "g1", company: "c" } });
});

it("does not take more than 100 people", async () => {
  env.w = workspace(Array.from({ length: 101 }, (_, index) => person(`u${index}`, `Person ${index}`)));
  await show();
  for (let index = 0; index < 101; index++) {
    // The search brings each person into the part of the list that is drawn
    await type("Find a person", `Person ${index}`);
    await press(`Person ${index}, Buyer`);
  }
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "100 people is the most" }));
  expect(host.textContent).toContain("100 people chosen");
}, 30_000);

it("keeps everything when the server refuses, and asks before it goes back", async () => {
  env.request.mockRejectedValue(new Error("This did not work."));
  await show();
  expect(env.held).toBe(false);
  await type("Group name", "Site team");
  await press("Vikram Desai, Buyer");
  await press("Create group");
  expect(host.textContent).toContain("This did not work.");
  expect((find("Group name") as HTMLInputElement).value).toBe("Site team");
  expect(env.router.replace).not.toHaveBeenCalled();
  expect(env.held).toBe(true);
  const repeat = vi.fn();
  await act(async () => env.leave({ repeat }));
  await press("Leave");
  expect(repeat).toHaveBeenCalledOnce();
});

it("sends nothing without internet, and lets a viewer make no group", async () => {
  env.strip = { state: "off" };
  await show();
  await type("Group name", "Site team");
  await press("Vikram Desai, Buyer");
  await press("Create group");
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "failed", title: "Group not made" }));
  expect(env.request).not.toHaveBeenCalled();
  env.w = workspace([], "viewer");
  await show();
  expect(host.textContent).toContain("You can only read chats");
});
