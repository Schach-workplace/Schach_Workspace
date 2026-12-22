// @vitest-environment happy-dom
import AccountScreen from "./AccountScreen";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({
  go: false,
  platform: "android",
  enabled: false,
  request: vi.fn(),
  refresh: vi.fn(),
  reloadSession: vi.fn(),
  company: "company",
}));
vi.mock("expo", () => ({ isRunningInExpoGo: () => runtime.go }));
vi.mock("expo-router", () => ({ router: { push: vi.fn() } }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    foreground: true,
    company: runtime.company,
    reloadSession: runtime.reloadSession,
    refresh: runtime.refresh,
    session: { user: { id: "u" } },
    work: { company: { timezone: "Asia/Kolkata" } },
    policyEpoch: 1,
  }),
  Page: ({ children }: any) => createElement("div", {}, children),
  styles: {},
}));
vi.mock("./client", () => ({
  client: { generation: 1, request: runtime.request },
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, disabled, onPress }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
}));
const standardRead = async (path: string) =>
  path === "/auth/mfa" ? { configured: true, enabled: runtime.enabled } : { devices: [] };
runtime.request.mockImplementation(standardRead);
afterEach(() => {
  runtime.platform = "android";
  runtime.company = "company";
  runtime.request.mockReset().mockImplementation(standardRead);
  runtime.refresh.mockClear();
  runtime.reloadSession.mockClear();
});

it("shows enabled authenticator status and requires credentials before allowing disable", async () => {
  runtime.enabled = true;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const c = document.createElement("div");
  const r = createRoot(c);
  try {
    await act(async () => r.render(createElement(AccountScreen)));
    expect(c.textContent).toContain("Enabled");
    expect(c.textContent).not.toContain("Set up authenticator");
    expect(c.querySelector('[aria-label="Current authenticator code"]')).not.toBeNull();
    expect([...c.querySelectorAll("button")].find((b) => b.textContent === "Disable authenticator")?.disabled)
      .toBe(true);
  } finally {
    await act(async () => r.unmount());
    runtime.enabled = false;
  }
});
vi.mock("react-native", () => ({
  // T056 clientInfo reads Platform.OS through the API client.
  Platform: { get OS() { return runtime.platform; } },
  StyleSheet: { create: (value: unknown) => value },
  View: ({ children, accessibilityElementsHidden }: any) => createElement("div", { "aria-hidden": accessibilityElementsHidden }, children),
  Pressable: ({ accessibilityLabel, onPress, children }: any) =>
    createElement("button", { "aria-label": accessibilityLabel, onClick: onPress }, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", { "aria-label": accessibilityLabel, value, onInput: (event: any) => onChangeText(event.target.value) }),
}));
it("requests an email change, recovers the pending address and confirms a leading-zero code in the current scope", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const c = document.createElement("div");
  const root = createRoot(c);
  let pendingEmail = "";
  runtime.request.mockImplementation(async (path: string, method?: string, body?: any) => {
    if (path === "/auth/email") return { enabled: true, mailAvailable: true, pendingEmail };
    if (path === "/auth/email/request") {
      pendingEmail = body.email;
      return { pendingEmail };
    }
    if (path === "/auth/email/confirm") {
      if (body.code !== "001234") throw new Error("Incorrect or expired code");
      return { email: pendingEmail };
    }
    return standardRead(path);
  });
  const fill = async (label: string, value: string) => {
    const input = c.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    await act(async () => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const button = (title: string) => [...c.querySelectorAll("button")].find((b) => b.textContent === title)!;
  try {
    await act(async () => root.render(<AccountScreen />));
    await fill("New email address", "new@example.invalid");
    await fill("Current password for email change", "synthetic");
    await act(async () => button("Send verification code").click());
    expect(runtime.request).toHaveBeenCalledWith("/auth/email/request", "POST", {
      companyId: "company", expectedUserId: "u", email: "new@example.invalid", currentPassword: "synthetic",
    });
    await fill("Email verification code", "123456");
    await act(async () => button("Confirm email change").click());
    expect(c.textContent).toContain("Incorrect or expired code");
    await fill("Email verification code", "001234");
    runtime.company = "another";
    await act(async () => root.render(<AccountScreen />));
    expect(button("Confirm email change").disabled).toBe(true);
    await act(async () => root.render(null));
    await act(async () => root.render(<AccountScreen />));
    expect(c.textContent).toContain("new@example.invalid");
    await fill("Email verification code", "001234");
    await act(async () => button("Confirm email change").click());
    expect(runtime.request).toHaveBeenCalledWith("/auth/email/confirm", "POST", { expectedUserId: "u", code: "001234" });
    expect(runtime.reloadSession).toHaveBeenCalledOnce();
    expect(runtime.refresh).toHaveBeenCalledOnce();
    expect(c.textContent).toContain("Email changed.");
  } finally {
    await act(async () => root.unmount());
  }
});
it("hides email editing when disabled or the server refuses a pending confirmation", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const c = document.createElement("div");
  const root = createRoot(c);
  let enabled = false;
  runtime.request.mockImplementation(async (path: string) => {
    if (path === "/auth/email") return { enabled, pendingEmail: "pending@example.invalid" };
    if (path === "/auth/email/confirm")
      throw Object.assign(new Error("Email changes disabled"), { code: "email_change_disabled" });
    return standardRead(path);
  });
  try {
    await act(async () => root.render(<AccountScreen />));
    expect(c.textContent).not.toContain("Sign-in email");
    enabled = true;
    await act(async () => root.render(<AccountScreen key="enabled" />));
    const input = c.querySelector<HTMLInputElement>('[aria-label="Email verification code"]')!;
    await act(async () => {
      input.value = "000000";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => [...c.querySelectorAll("button")].find((b) => b.textContent === "Confirm email change")!.click());
    expect(c.textContent).toContain("Email changes disabled");
    expect(c.textContent).not.toContain("Confirm email change");
  } finally {
    await act(async () => root.unmount());
  }
});
it("preserves privacy, quiet-hours, devices, authenticator and sign-out controls", async () => {
  runtime.go = false;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const c = document.createElement("div");
  const r = createRoot(c);
  await act(async () => r.render(createElement(AccountScreen)));
  const visible = () => c.querySelector('[aria-hidden="false"]')?.textContent;
  expect(visible()).toContain("Profile");
  for (const [tab, heading] of [["Devices", "Privacy and devices"], ["Security", "Authenticator protection"], ["Notifications", "Quiet hours"]]) {
    await act(async () => c.querySelector<HTMLButtonElement>(`[aria-label="${tab}"]`)!.click());
    expect(visible()).toContain(heading);
  }
  const text = c.textContent;
  for (const expected of [
    "Enable private notification hints",
    "Mute this company",
    "Authenticator protection",
    "Set up authenticator",
    "Sign out",
  ])
    expect(text).toContain(expected);
  expect(c.querySelector('[aria-label="Quiet hours start"]')).not.toBeNull();
  expect(
    text.indexOf("Quiet hours save"),
  ).toBeLessThan(text.indexOf("Mute this company"));
  expect(
    c.querySelector('[aria-label="Current password for authenticator"]'),
  ).not.toBeNull();
  await act(async () => r.unmount());
});

it("shows an empty device result only after the user requests their devices", async () => {
  runtime.go = false;
  runtime.request.mockClear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const c = document.createElement("div");
  const root = createRoot(c);
  try {
    await act(async () => root.render(createElement(AccountScreen)));
    expect(c.textContent).not.toContain("No devices are registered");
    const action = [...c.querySelectorAll("button")].find(
      (button) => button.textContent === "List my registered devices",
    );
    await act(async () => action?.click());
    expect(runtime.request).toHaveBeenCalledWith("/devices", "GET", undefined);
    expect(c.textContent).toContain("No devices are registered to this account");
  } finally {
    await act(async () => root.unmount());
  }
});
it("Expo Go explains unavailable push while keeping account security and device controls", async () => {
  runtime.go = true;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const c = document.createElement("div");
  const r = createRoot(c);
  await act(async () => r.render(createElement(AccountScreen)));
  try {
    expect(c.textContent).toContain(
      "Push notifications are unavailable in Expo Go",
    );
    expect(c.textContent).not.toContain("Enable private notification hints");
    expect(c.textContent).toContain("List my registered devices");
    expect(c.textContent).toContain("Authenticator protection");
    expect(c.textContent).toContain("Sign out");
  } finally {
    await act(async () => r.unmount());
    runtime.go = false;
  }
});


it("keeps browser previews out of device push and quiet hours settings", async () => {
  runtime.platform = "web";
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(AccountScreen)));
    expect(container.textContent).toContain("Push notifications require the mobile app.");
    expect(container.textContent).not.toContain("Enable private notification hints");
    expect(container.textContent).not.toContain("Quiet hours");
  } finally {
    await act(async () => root.unmount());
  }
});
