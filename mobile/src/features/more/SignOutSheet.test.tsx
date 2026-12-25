// @vitest-environment happy-dom
// C-ACCT-02: the words of the design, nothing happens before the answer, and sign-out runs once.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keptForms } from "../shell/keepForm";
import { SignOutSheet, whatIsLost } from "./SignOutSheet";

const env = vi.hoisted(() => ({
  w: { call: null as object | null, signOut: vi.fn(), setError: vi.fn() },
  waiting: 0,
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useWaitingItems", () => ({ useWaitingCount: () => env.waiting }));
vi.mock("../../ui/Message", () => ({ useMessage: () => vi.fn(), MessageLayer: () => null }));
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
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

let root: Root;
let host: HTMLElement;
const onClose = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.w.call = null;
  env.w.signOut.mockReset().mockResolvedValue(undefined);
  env.waiting = 0;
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

const show = (open = true) => act(async () => root.render(<SignOutSheet open={open} onClose={onClose} />));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });

it("asks with the words of the design and does nothing by itself", async () => {
  await show(false);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await show();
  expect(host.textContent).toContain("Sign out of this phone?");
  expect(host.textContent).toContain(
    "Messages that are still waiting to send will be lost. You can sign in again at any time.",
  );
  // Nothing to lose now, so no extra line
  expect(host.querySelector('[data-icon="missing"]')).toBeNull();
  expect(env.w.signOut).not.toHaveBeenCalled();
});

it.each(["Stay signed in", "Close"])("only closes with %s", async (label) => {
  await show();
  await press(label);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(env.w.signOut).not.toHaveBeenCalled();
});

it("signs out once, and cannot be closed meanwhile", async () => {
  let finish: () => void = () => {};
  env.w.signOut.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
  await show();
  await press("Sign out");
  expect(find("Signing out…")?.getAttribute("aria-busy")).toBe("true");
  expect(find("Stay signed in")).toBeNull();
  expect(find("Close")).toBeNull();
  await press("Signing out…");
  expect(env.w.signOut).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(env.w.setError).not.toHaveBeenCalled();
});

it("tells when sign-out did not work", async () => {
  env.w.signOut.mockRejectedValue(new Error("The phone did not answer."));
  await show();
  await press("Sign out");
  expect(env.w.setError.mock.calls).toEqual([["The phone did not answer."]]);
  expect(find("Sign out")).not.toBeNull();
});

it("names what is lost now", async () => {
  env.waiting = 2;
  env.w.call = { id: "call" };
  keptForms.keep("task/new", { title: "Check the panels" });
  await show();
  expect(host.textContent).toContain(
    "2 messages are not sent yet. A form is not saved yet and will be cleared. Your current call ends.",
  );
  expect(whatIsLost({ waiting: 1, call: false, form: false })).toBe("1 message is not sent yet.");
  expect(whatIsLost({ waiting: 0, call: false, form: false })).toBe("");
});
