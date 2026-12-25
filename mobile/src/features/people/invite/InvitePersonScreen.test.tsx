// @vitest-environment happy-dom
// U-PEOPLE-05: the form and the page of an invitation: roles, missing words, a server without email, Withdraw asks first.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppMessage } from "../../shell/messages";
import { InvitePersonScreen } from "./InvitePersonScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  invitations: {} as any,
  say: vi.fn(),
  router: { back: vi.fn(), canGoBack: () => true, dismissTo: vi.fn(), replace: vi.fn() },
}));
vi.mock("./useInvitations", () => ({
  useInvitations: () => env.invitations,
  inviteErrorText: () => "Clear words",
}));
vi.mock("expo-router", () => ({ router: env.router, usePreventRemove: () => () => {} }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({ useAsksItself: () => {}, useUnsavedForm: () => () => {} }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ children, strip }: { children: ReactNode; strip?: ReactNode }) => (
    <main>
      {children}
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
  Sheet: ({ open, title, children, actions }: { open: boolean; title: string; children?: ReactNode; actions?: ReactNode }) =>
    open ? (
      <section role="dialog">
        <h2>{title}</h2>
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

const open = {
  id: "i1", email: "new@example.test", role: "member", title: "Engineer", departmentId: "", invitedByName: "Rohan Mehta",
  status: "pending", expiresAt: "2027-01-07T06:00:00Z",
};
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  const done = (kind: string) => vi.fn(async (what: any) => ({ kind: "done", job: { kind, fields: what, invitation: what } }));
  env.invitations = {
    state: "ready", available: true, rows: [open], busy: "", lost: null, retry: vi.fn(),
    send: done("send"), again: done("again"), withdraw: done("withdraw"), check: vi.fn(async () => null),
  };
  env.w = {
    company: "c",
    refresh: vi.fn(async () => {}),
    work: { me: { id: "me", role: "admin" }, departments: [{ id: "d1", name: "Site" }], company: { timezone: "Asia/Kolkata" } },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (id?: string) => act(async () => root.render(<InvitePersonScreen id={id} />));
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

it("says that the email is missing, then sends and goes back", async () => {
  await show();
  await press("Send invitation");
  expect(said()).toMatchObject({ kind: "missing", title: "Email is missing" });
  expect(host.textContent).toContain("Write the email address of the person.");
  expect(env.invitations.send).not.toHaveBeenCalled();
  await type("Email", "asha@example.test");
  await press("Department");
  await press("Site");
  await press("Send invitation");
  expect(env.invitations.send).toHaveBeenCalledExactlyOnceWith({
    email: "asha@example.test", title: "", capacityInput: "40", role: "member", departmentId: "d1",
  });
  expect(said()).toMatchObject({ kind: "done", title: "Invitation sent" });
  expect(env.router.back).toHaveBeenCalledOnce();
  expect(env.w.refresh).toHaveBeenCalledWith("attention");
});

it("sends nothing with weekly hours that cannot be", async () => {
  await show();
  await type("Email", "asha@example.test");
  await type("Hours a week", "169");
  await press("Send invitation");
  expect(said()).toMatchObject({ kind: "missing", title: "Hours are missing" });
  expect(env.invitations.send).not.toHaveBeenCalled();
  await type("Hours a week", "31.5");
  await press("Send invitation");
  expect(env.invitations.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ capacityInput: "31.5" }));
});

it("offers only roles up to the own role", async () => {
  await show();
  await press("Role");
  const roles = [...host.querySelectorAll('[role="dialog"] [role="radio"]')].map((one) => one.getAttribute("aria-label"));
  expect(roles).toContain("Member");
  expect(roles).not.toContain("Founder");
});

it("sends nothing from a server without email", async () => {
  env.invitations.available = false;
  await show();
  await type("Email", "asha@example.test");
  await press("Send invitation");
  expect(said()).toMatchObject({ kind: "refused", title: "Nothing was sent" });
  expect(env.invitations.send).not.toHaveBeenCalled();
});

it("only checks after a lost answer", async () => {
  env.invitations.lost = { kind: "send" };
  await show();
  await press("Check again");
  expect(env.invitations.check).toHaveBeenCalledOnce();
  expect(env.invitations.send).not.toHaveBeenCalled();
});

it("asks before it withdraws", async () => {
  await show("i1");
  await press("Withdraw");
  expect(host.textContent).toContain("Withdraw this invitation?");
  expect(env.invitations.withdraw).not.toHaveBeenCalled();
  // The button of the question, not the one of the page
  await act(async () => {
    vi.setSystemTime(Date.now() + 500);
    host.querySelector<HTMLElement>('[role="dialog"] [aria-label="Withdraw"]')!.click();
  });
  expect(env.invitations.withdraw).toHaveBeenCalledExactlyOnceWith(open);
  expect(said()).toMatchObject({ title: "Invitation withdrawn" });
  expect(env.router.back).toHaveBeenCalledOnce();
});

it("sends an ended invitation again, without Withdraw", async () => {
  env.invitations.rows = [{ ...open, status: "expired" }];
  await show("i1");
  expect(find("Withdraw")).toBeUndefined();
  await press("Send again");
  expect(env.invitations.again).toHaveBeenCalledOnce();
  expect(said()).toMatchObject({ title: "Invitation sent again" });
  expect(env.router.back).not.toHaveBeenCalled();
});

it("says that an invitation is closed", async () => {
  env.invitations.rows = [];
  await show("i1");
  expect(host.textContent).toContain("This invitation is closed");
});
