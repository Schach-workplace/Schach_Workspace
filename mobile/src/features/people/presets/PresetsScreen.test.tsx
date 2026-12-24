// @vitest-environment happy-dom
// U-PEOPLE-07: the empty list, a new preset, archive, and Load again after somebody else saved it.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { clearAllDrafts } from "../../../conversationDrafts";
import type { AppMessage } from "../../shell/messages";
import { PresetsScreen } from "./PresetsScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  request: vi.fn(),
  say: vi.fn(),
  router: { push: vi.fn(), back: vi.fn(), canGoBack: () => true, dismissTo: vi.fn() },
}));
vi.mock("expo-router", () => ({ router: env.router, usePreventRemove: () => () => {} }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://test.invalid", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ children, strip, floating }: { children: ReactNode; strip?: ReactNode; floating?: ReactNode }) => (
    <main>
      {children}
      {floating}
      <footer>{strip}</footer>
    </main>
  ),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, children, actions }: { open: boolean; children?: ReactNode; actions?: ReactNode }) =>
    open ? (
      <section role="dialog">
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
    Keyboard: { isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const me = {
  id: "me", name: "Rohan Mehta", email: "founder@schach.demo", role: "founder", departmentId: "", managerId: "",
  memberAccessEpoch: 1, active: true,
};
const preset = {
  id: "p1", version: 3, name: "Site engineer", description: "", archived: false, templateIds: [],
  membership: { role: "member", departmentId: "", managerId: "", title: "", capacityHours: 40 },
};
let items: object[];
let answer: () => unknown;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  items = [preset];
  answer = () => ({ id: "p1" });
  env.w = {
    company: "c", foreground: true, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0, session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    work: { readBasis: "b", me, people: [me], departments: [], company: { id: "c", timezone: "Asia/Kolkata" } },
  };
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (method === "POST" || method === "PATCH") return answer();
    if (path.endsWith("/people/presets")) return { items };
    if (path.endsWith("/task-templates")) return { templates: [] };
    return { people: [me], departments: [], roles: ["founder", "member"], readBasis: "b" };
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

const show = (id?: string) => act(async () => root.render(<PresetsScreen id={id} />));
const find = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.findLast((one) => one.getAttribute("aria-label") === label) ??
    all.find((one) => one.getAttribute("aria-label")!.startsWith(`${label},`))
  );
};
const press = (label: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500); // two taps close together are one double tap
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const type = (label: string, value: string) =>
  act(async () => {
    const field = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;
const sent = () => env.request.mock.calls.filter(([, method]) => method === "POST" || method === "PATCH");

it("says that there are no presets yet", async () => {
  items = [];
  await show();
  expect(host.textContent).toContain("No presets yet");
  await press("New preset");
  expect(env.router.push).toHaveBeenCalledWith({ pathname: "/people/presets", params: { company: "c", id: "new" } });
});

it("shows archived presets last, with the word", async () => {
  items = [{ ...preset, id: "p0", name: "A old one", archived: true }, preset];
  await show();
  expect(host.textContent!.indexOf("Site engineer")).toBeLessThan(host.textContent!.indexOf("A old one"));
  await press("A old one, Member, Archived");
  expect(env.router.push).toHaveBeenCalledWith({ pathname: "/people/presets", params: { company: "c", id: "p0" } });
});

it("needs a name, then saves a new preset", async () => {
  await show("new");
  await press("Save");
  expect(said()).toMatchObject({ kind: "missing", title: "Name is missing" });
  expect(sent()).toHaveLength(0);
  await type("Name", "Fitter");
  await press("Save");
  expect(sent()[0]).toEqual([
    "/companies/c/people/presets",
    "POST",
    expect.objectContaining({ name: "Fitter", archived: false }),
  ]);
  expect(said()).toMatchObject({ kind: "done", title: "Preset saved" });
  expect(env.router.back).toHaveBeenCalledOnce();
});

it("archives a preset with its version", async () => {
  await show("p1");
  await press("Archive");
  expect(sent()[0]).toEqual([
    "/companies/c/people/presets/p1",
    "PATCH",
    expect.objectContaining({ archived: true, expectedVersion: 3 }),
  ]);
  expect(said()).toMatchObject({ title: "Preset archived" });
});

it("loads the preset again when somebody else changed it", async () => {
  await show("p1");
  await type("Name", "My name");
  answer = () => {
    throw new NativeApiError(409, "version_conflict", "Changed");
  };
  await press("Save");
  expect(said()).toMatchObject({ title: "Somebody changed this preset" });
  expect((find("Name") as HTMLInputElement).value).toBe("My name");
  await press("Save");
  expect(sent()).toHaveLength(1);
  items = [{ ...preset, version: 4, name: "Their name" }];
  await press("Load again");
  expect((find("Name") as HTMLInputElement).value).toBe("Their name");
  answer = () => ({ id: "p1" });
  await press("Save");
  expect(sent()[1][2]).toMatchObject({ name: "Their name", expectedVersion: 4 });
});
