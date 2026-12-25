// @vitest-environment happy-dom
// C-AUTH-04: the text with the own email, Try again, and one card for each invitation.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NoCompanyScreen } from "./NoCompanyScreen";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  answer: vi.fn(),
  reloadSession: vi.fn(async (_id?: string) => {}),
  say: vi.fn(),
  list: [] as unknown[],
}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    session: { user: { id: "me", email: "me@example.test" }, companies: [] },
    reloadSession: env.reloadSession,
  }),
}));
vi.mock("../more/SignOutSheet", () => ({
  SignOutSheet: ({ open }: { open: boolean }) => (open ? createElement("aside") : null),
}));
// The sheet has its own test
vi.mock("../../ui/ConfirmSheet", () => ({
  ConfirmSheet: ({ open, title, error, onConfirm }: {
    open: boolean; title: string; error?: string; onConfirm: () => void;
  }) => (open ? createElement("section", {}, title, error, createElement("button", { onClick: onConfirm })) : null),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
}));
vi.mock("../../ui/icons", () => {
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
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const invitation = (id: string, companyName: string) => ({
  id, companyName, companyId: `company-${id}`, email: "me@example.test", role: "member", title: "Site engineer",
  invitedByName: "Fictional Founder", status: "pending", expiresAt: "2099-03-04T06:00:00Z",
});
let root: Root;
let host: HTMLElement;
let now = 0;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000)); // no press is a double tap
  env.list = [invitation("a", "Fictional Works"), invitation("b", "Example Builders")];
  env.answer.mockReset().mockResolvedValue({ ok: true });
  env.request.mockReset().mockImplementation(async (path: string) =>
    path === "/invitations" ? { invitations: env.list } : env.answer(path));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const show = () => act(async () => root.render(<NoCompanyScreen />));
const press = (label: string) =>
  act(async () => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
const confirm = () => act(async () => host.querySelector<HTMLElement>("section button")!.click());
const cards = () => [...host.querySelectorAll('[data-testid="no-company-invitation"]')].map((card) => card.textContent);

it("says which email address the admin must invite", async () => {
  env.list = [];
  await show();
  expect(host.textContent).toContain("Ask your company admin to invite this email address: me@example.test");
});

it("offers Try again when the list does not load", async () => {
  env.request.mockRejectedValueOnce(new Error("No answer."));
  await show();
  expect(host.textContent).toContain("We could not load your invitations");
  expect(host.textContent).not.toContain("Ask your company admin");
  await press("Try again");
  expect(cards()).toHaveLength(2);
});

it("shows company, person, role and last day of each invitation", async () => {
  await show();
  expect(cards()).toHaveLength(2);
  for (const words of ["Fictional Works", "Invited by Fictional Founder", "Site engineer", "4 Mar"])
    expect(cards()[0]).toContain(words);
  expect(cards()[1]).toContain("Example Builders");
});

it("joins the company and opens it", async () => {
  await show();
  await press("Join Example Builders");
  expect(env.answer).toHaveBeenCalledWith("/invitations/b/accept");
  expect(env.reloadSession).toHaveBeenCalledWith("company-b");
});

it("asks before it declines, then one card is left", async () => {
  await show();
  await press("Decline Fictional Works");
  expect(env.answer).not.toHaveBeenCalled();
  env.list = [invitation("b", "Example Builders")];
  await confirm();
  expect(env.answer).toHaveBeenCalledWith("/invitations/a/decline");
  expect(host.querySelector("section")).toBeNull();
  expect(cards()).toHaveLength(1);
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Invitation declined" });
});

it("keeps the question open with the reason when declining fails", async () => {
  env.answer.mockRejectedValue(Object.assign(new Error("No answer."), { code: "network" }));
  await show();
  await press("Decline Fictional Works");
  await confirm();
  expect(host.querySelector("section")?.textContent).toContain("The server did not answer.");
  expect(env.say).not.toHaveBeenCalled();
});

it("asks before it signs out", async () => {
  await show();
  await press("Sign out");
  expect(host.querySelector("aside")).not.toBeNull();
});
