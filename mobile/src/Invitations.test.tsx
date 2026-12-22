// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { grantableRoles, InviteSheet, MyInvitations } from "./Invitations";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  confirm: vi.fn(),
  reloadSession: vi.fn(async (_id?: string) => {}),
}));
vi.mock("./client", () => ({ client: { request: env.request } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: "c1",
    foreground: true,
    session: { user: { id: "u" }, companies: [] },
    work: {
      me: { role: "admin" },
      departments: [{ id: "d1", name: "Operations" }],
    },
    reloadSession: env.reloadSession,
    signOut: vi.fn(),
  }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
  Sheet: ({ children, title }: any) =>
    createElement("section", { "aria-label": title }, children),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: any) => createElement("main", {}, children),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(value: T) => value },
  Alert: {
    alert: (
      _title: string,
      _description: string,
      buttons: { text: string; onPress: () => void }[],
    ) => {
      env.confirm.mockImplementation(
        buttons.find((button) => button.text === "Withdraw invitation")!
          .onPress,
      );
    },
  },
  View: ({ children }: any) => createElement("div", {}, children),
  ScrollView: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onInput: (e: any) => onChangeText(e.target.value),
    }),
}));

const invitation = {
  id: "inv1",
  employeeName: "Fictional Person",
  employeeId: "OPS/12",
  email: "me@example.test",
  role: "member",
  title: "",
  invitedByName: "Founder",
  status: "pending",
  expiresAt: "2026-12-24T00:00:00Z",
  companyId: "c9",
  companyName: "Fictional Works",
};
let root: ReturnType<typeof createRoot> | null = null;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.request.mockReset();
  env.reloadSession.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});
async function render(node: any) {
  const c = document.createElement("div");
  root = createRoot(c);
  await act(async () => root!.render(node));
  const press = async (label: string) => {
    const b = [...c.querySelectorAll("button")].find(
      (e) => e.textContent === label,
    ) as HTMLButtonElement;
    await act(async () => b.click());
  };
  return { c, press };
}

it("limits roles to the inviter rank", () => {
  expect(grantableRoles("admin")).not.toContain("ceo");
  expect(grantableRoles("admin")).toContain("member");
});

it("offers retry when the invitation lookup fails instead of showing an empty inbox", async () => {
  env.request.mockRejectedValueOnce(new Error("offline"));
  env.request.mockResolvedValueOnce({ invitations: [] });
  const { c, press } = await render(
    createElement(MyInvitations, { empty: "Ask an administrator." }),
  );
  expect(c.textContent).toContain("Unable to check invitations.");
  expect(c.textContent).not.toContain("No pending invitations");
  await press("Retry invitations");
  expect(c.textContent).toContain("No pending invitations");
});

it("accepts an invitation and enters the joined company", async () => {
  let accepted = false;
  env.request.mockImplementation(async (path: string) => {
    if (path === "/invitations/inv1/accept") {
      accepted = true;
      return { ok: true };
    }
    return { invitations: accepted ? [] : [invitation] };
  });
  const { c, press } = await render(createElement(MyInvitations));
  expect(c.textContent).toContain("Fictional Works");
  await press("Accept and join");
  expect(env.request).toHaveBeenCalledWith(
    "/invitations/inv1/accept",
    "POST",
    {},
  );
  expect(env.reloadSession).toHaveBeenCalledWith("c9");
  expect(c.textContent).not.toContain("Fictional Works");
});

it("sends an invitation with the chosen role and department", async () => {
  env.request.mockImplementation(async (_path: string, method?: string) =>
    method === "POST"
      ? { invitation }
      : { invitations: [invitation], available: true },
  );
  const { c, press } = await render(
    createElement(InviteSheet, { onClose: () => {} }),
  );
  expect(c.textContent).not.toContain("CEO");
  const email = c.querySelector(
    '[aria-label="Email address"]',
  ) as HTMLInputElement;
  await act(async () => {
    email.value = "next@example.test";
    email.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Manager");
  await press("Operations");
  expect(c.textContent).toContain("Fictional Person");
  expect(c.textContent).toContain("OPS/12");
  expect(c.textContent).toContain("Invited by Founder");
  async function fill(label: string, value: string) {
    const input = c.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    await act(async () => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await fill("Job title", "Site engineer");
  await fill("Weekly capacity (hours)", "169");
  expect([...c.querySelectorAll("button")].find((b) => b.textContent === "Send invitation")?.disabled).toBe(true);
  await fill("Weekly capacity (hours)", "48");
  await press("Send invitation");
  expect(env.request).toHaveBeenCalledWith(
    "/companies/c1/invitations",
    "POST",
    {
      email: "next@example.test",
      role: "manager",
      departmentId: "d1",
      title: "Site engineer",
      capacityHours: 48,
    },
  );
  expect(c.textContent).toContain("Invitation emailed to next@example.test.");
  await press("Withdraw");
  expect(env.request).not.toHaveBeenCalledWith(
    "/companies/c1/invitations/inv1/revoke",
    "POST",
    {},
  );
  await act(async () => env.confirm());
  expect(env.request).toHaveBeenCalledWith(
    "/companies/c1/invitations/inv1/revoke",
    "POST",
    {},
  );
});
