// @vitest-environment happy-dom
// Delete my account: never without the password and a second question, the phone is cleared after it, and a refusal
// of the server keeps the account and says why.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DeleteAccountScreen, deleteTexts } from "./DeleteAccountScreen";

const env = vi.hoisted(() => ({ w: {} as Record<string, unknown>, request: vi.fn(), signOut: vi.fn(async () => {}) }));
vi.mock("../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ strip, children }: { strip?: ReactNode; children?: ReactNode }) => createElement("main", {}, children, strip),
}));
vi.mock("../../ui/ConfirmSheet", () => ({
  ConfirmSheet: ({ open, confirmLabel, detail, onConfirm, onClose }: {
    open: boolean; confirmLabel: string; detail: string; onConfirm: () => void; onClose: () => void;
  }) =>
    open
      ? createElement("aside", {}, detail,
          createElement("button", { "aria-label": confirmLabel, onClick: onConfirm }),
          createElement("button", { "aria-label": "Keep my account", onClick: onClose }))
      : null,
}));
vi.mock("../../ui/icons", () => ({ icons: new Proxy({}, { get: () => () => null }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

let root: Root;
let host: HTMLElement;
let now = 0;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
  env.request.mockReset().mockResolvedValue({ ok: true });
  env.w = { company: "c", foreground: true, session: { user: { id: "me" }, companies: [{ id: "c" }] }, signOut: env.signOut };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<DeleteAccountScreen />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const field = () => host.querySelector<HTMLInputElement>('[data-testid="delete-account-password"]')!;
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (label: string) => act(async () => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
const asks = () => !!host.querySelector("aside");

it("asks for the password first", async () => {
  await press("Delete my account");
  expect(host.textContent).toContain(deleteTexts.noPassword);
  expect(asks()).toBe(false);
  expect(env.request).not.toHaveBeenCalled();
});

it("deletes only after the second question, then clears the phone", async () => {
  await type("my-password");
  await press("Delete my account");
  expect(env.request).not.toHaveBeenCalled();
  await press("Keep my account");
  expect(asks()).toBe(false);
  await press("Delete my account");
  await press("Delete");
  expect(env.request).toHaveBeenCalledExactlyOnceWith("/auth/account/delete", "POST", {
    password: "my-password", expectedUserId: "me",
  });
  expect(env.signOut).toHaveBeenCalledOnce();
});

it("stays signed in with a wrong password", async () => {
  env.request.mockRejectedValueOnce(Object.assign(new Error("no"), { status: 403, code: "invalid_password" }));
  await type("wrong");
  await press("Delete my account");
  await press("Delete");
  expect(host.textContent).toContain(deleteTexts.wrong);
  expect(asks()).toBe(false);
  expect(env.signOut).not.toHaveBeenCalled();
});

it("says what to do first when the server refuses", async () => {
  env.request.mockRejectedValueOnce(Object.assign(new Error("You are the only founder of Schach."), { status: 409 }));
  await type("my-password");
  await press("Delete my account");
  await press("Delete");
  expect(host.textContent).toContain("Your account was not deleted. You are the only founder of Schach.");
  expect(env.signOut).not.toHaveBeenCalled();
});
