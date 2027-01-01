// @vitest-environment happy-dom
// C-SHELL-07: the switch sheet asks only when a call or a form would be lost.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keptForms } from "./keepForm";
import { CompanySwitched, SwitchCompanySheet } from "./SwitchCompanySheet";

const env = vi.hoisted(() => ({
  w: {
    company: "c_1",
    foreground: true,
    call: null as object | null,
    session: {
      user: { id: "u_1", name: "Asha" },
      companies: [
        { id: "c_1", name: "First Works", industry: "Formwork" },
        { id: "c_2", name: "second Works", industry: "Practice company" },
        { id: "c_3", name: "Third Works", industry: "" },
      ],
    },
    switchCompany: vi.fn(),
  },
  say: vi.fn(),
  dismissTo: vi.fn(),
  order: [] as string[],
}));
vi.mock("./WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../look/splashLook", () => ({ setSplashLook: async () => {} }));
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null, Rect: () => null }));
vi.mock("expo-router", () => ({ router: { dismissTo: env.dismissTo } }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) =>
        (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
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
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

let root: Root;
let host: HTMLElement;
const onClose = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.order = [];
  env.dismissTo.mockImplementation(() => void env.order.push("home"));
  env.w.switchCompany.mockImplementation(() => void env.order.push("switch"));
  Object.assign(env.w, { company: "c_1", foreground: true, call: null });
  keptForms.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  keptForms.clear();
});

const show = (open = true) =>
  act(async () =>
    root.render(
      <>
        <CompanySwitched />
        <SwitchCompanySheet open={open} onClose={onClose} />
      </>,
    ),
  );
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });

it("lists every company with its first letter and its line of business", async () => {
  await show();
  expect(find("First Works. You are here now")?.textContent).toBe("FFirst WorksYou are here nowOpen");
  expect(find("second Works. Practice company")?.textContent).toBe("Ssecond WorksPractice company");
  // No line of business: no second line
  expect(find("Third Works")?.textContent).toBe("TThird Works");
});

it("shows the mark of a company that has its own look", async () => {
  const before = env.w.session.companies;
  env.w.session.companies = [
    { id: "c_1", name: "Schach Engineers", industry: "Formwork" },
    { id: "c_2", name: "KaroTrip", industry: "Travel" },
    { id: "c_3", name: "Third Works", industry: "" },
  ];
  await show();
  const signs = [...host.querySelectorAll('[data-testid^="company-sign-"]')].map((one) => one.getAttribute("data-testid"));
  expect(signs).toEqual(["company-sign-schach", "company-sign-karotrip"]);
  env.w.session.companies = before;
});

it("switches with one tap, opens Home first and says it when the new company is open", async () => {
  await show();
  await press("second Works. Practice company");
  expect(env.w.switchCompany.mock.calls).toEqual([["c_2"]]);
  expect(env.dismissTo.mock.calls).toEqual([["/(tabs)/home"]]);
  expect(env.order).toEqual(["home", "switch"]);
  expect(onClose).toHaveBeenCalledTimes(1);

  // The server has not confirmed the new company yet
  Object.assign(env.w, { company: "c_2", foreground: false });
  await show(false);
  expect(env.say).not.toHaveBeenCalled();
  env.w.foreground = true;
  await show(false);
  await show(false);
  expect(env.say.mock.calls).toEqual([
    [{ kind: "done", title: "Company switched", detail: "You are in second Works." }],
  ]);
});

it("only closes when the person taps the company that is open", async () => {
  await show();
  await press("First Works. You are here now");
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(env.w.switchCompany).not.toHaveBeenCalled();
  expect(env.dismissTo).not.toHaveBeenCalled();
});

it.each([
  ["a call", true, false, "Switching ends your current call."],
  ["an unsaved form", false, true, "Switching clears unsaved forms in the current company."],
  ["both", true, true, "Switching ends your current call and clears unsaved forms."],
])("asks first with %s", async (_what, call, form, words) => {
  if (call) env.w.call = { id: "call" };
  if (form) keptForms.keep("task/new", { title: "Check the panels" });
  await show();
  await press("Third Works");
  expect(env.w.switchCompany).not.toHaveBeenCalled();
  const question = [...host.querySelectorAll('[role="dialog"]')].at(-1);
  expect(question?.textContent).toContain("Switch to Third Works?");
  expect(question?.textContent).toContain(words);

  await press("Go back"); // to the list
  expect(host.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  expect(env.w.switchCompany).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  // The same row twice within a moment counts as one tap
  await act(async () => void (await new Promise((done) => setTimeout(done, 1000))));
  await press("Third Works");
  await press("Switch company");
  expect(env.w.switchCompany.mock.calls).toEqual([["c_3"]]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("says nothing when another company opened than the chosen one", async () => {
  await show();
  await press("Third Works");
  Object.assign(env.w, { company: "c_2" }); // a notification was faster
  await show(false);
  Object.assign(env.w, { company: "c_3" });
  await show(false);
  expect(env.say).not.toHaveBeenCalled();
});
