// @vitest-environment happy-dom
// C-ACCT-05: Account shows the right rows, each row opens its page, and Sign out asks first.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountScreen, accountRows } from "./AccountScreen";

const env = vi.hoisted(() => ({
  w: {} as {
    company: string;
    foreground: boolean;
    policyEpoch: number;
    session: { user: { id: string; name: string; email?: string } };
    work: { me: { name: string; role: string; email: string } } | null;
  },
  request: vi.fn(),
  push: vi.fn(),
  say: vi.fn(),
  openPage: vi.fn(async (_page: string) => true),
  answers: {} as Record<string, unknown>,
}));
vi.mock("expo-router", () => ({
  router: { push: env.push },
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
}));
vi.mock("../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ page, title, subtitle, children }: {
    page: string; title: string; subtitle?: string; children?: ReactNode;
  }) => createElement("main", { "data-frame": page }, createElement("header", {}, `${title}|${subtitle}`), children),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../safety/legalPages", () => ({ openLegalPage: env.openPage }));
vi.mock("../more/SignOutSheet", () => ({
  SignOutSheet: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? createElement("button", { "aria-label": "Stay signed in", onClick: onClose }) : null,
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
  return { ...web, Platform: { ...web.Platform, OS: "android" } };
});

let root: Root;
let host: HTMLElement;
let now = 0;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000)); // no press is a double tap
  env.answers = {
    "/auth/mfa": { enabled: false, configured: true },
    "/auth/email": { enabled: true, mailAvailable: true },
  };
  env.request.mockReset().mockImplementation(async (path: string) => {
    const answer = env.answers[path];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me", name: "Test Person", email: "person@example.test" } },
    work: { me: { name: "Test Person", role: "head", email: "person@example.test" } },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const show = () => act(async () => root.render(<AccountScreen />));
const row = (id: string) => host.querySelector<HTMLElement>(`[data-testid="account-${id}"]`);
const press = (id: string) =>
  act(async () => {
    const button = row(id);
    if (!button) throw new Error(`There is no "${id}"`);
    button.click();
  });

describe("the rules of the rows", () => {
  it.each([
    ["loading", "Checking…"],
    ["failed", "Not loaded"],
    [{ enabled: true, configured: true }, "On"],
    [{ enabled: false, configured: true }, "Off"],
    [{ enabled: false, configured: false }, null],
  ] as const)("two-step sign-in %j says %s", (twoStep, words) => {
    expect(accountRows({ twoStep, email: "loading" }).twoStep).toBe(words);
  });

  it.each([
    ["loading", false],
    ["failed", false],
    [{ enabled: false }, false],
    [{ enabled: true }, true],
  ] as const)("email %j can be changed: %s", (email, can) => {
    expect(accountRows({ twoStep: "loading", email }).changeEmail).toBe(can);
  });
});

it("shows the person and what the server allows", async () => {
  await show();
  expect(host.querySelector("header")?.textContent).toBe("My account|Test Person, Department head");
  expect(host.textContent).toContain("person@example.test");
  expect(row("two-step")?.textContent).toContain("Off");
  expect(row("change-email")?.getAttribute("aria-label")).toBe("Change email");
  expect(row("last-seen")?.textContent).toContain("Always on in your company");
  expect(host.textContent).not.toContain("Choose who can see it");
});

it("has no two-step row and no Change when the server does not allow them", async () => {
  env.answers = { "/auth/mfa": { enabled: false, configured: false }, "/auth/email": { enabled: false } };
  await show();
  expect(row("two-step")).toBeNull();
  expect(row("change-email")).toBeNull();
  expect(row("password")).not.toBeNull();
});

it.each([
  ["password", "/account/password"],
  ["change-email", "/account/email"],
  ["two-step", "/account/two-step"],
  ["devices", "/account/devices"],
  ["this-phone", "/call-setup"],
  ["last-seen", "/last-seen"],
  ["notifications", "/notification-settings"],
])("%s opens %s", async (id, pathname) => {
  await show();
  await press(id);
  expect(env.push).toHaveBeenCalledTimes(1);
  expect(env.push).toHaveBeenCalledWith({ pathname, params: { company: "c" } });
});

it("opens the privacy policy and the terms, and the page that deletes the account", async () => {
  await show();
  const tap = (id: string) => act(async () => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
  await tap("account-privacy-policy");
  expect(env.openPage).toHaveBeenLastCalledWith("privacy");
  expect(env.say).not.toHaveBeenCalled();
  env.openPage.mockResolvedValueOnce(false);
  await tap("account-terms");
  expect(env.openPage).toHaveBeenLastCalledWith("terms");
  expect(env.say).toHaveBeenCalledWith({ kind: "failed", title: "The page did not open" });
  await tap("account-delete");
  expect(env.push).toHaveBeenLastCalledWith({ pathname: "/account/delete", params: { company: "c" } });
});

it("says that settings did not load, keeps all rows and tries again", async () => {
  env.answers["/auth/mfa"] = new Error("No answer.");
  await show();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Some settings did not load.");
  expect(row("two-step")?.textContent).toContain("Not loaded");
  env.answers["/auth/mfa"] = { enabled: true, configured: true };
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Try again. Load the settings"]')!.click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(row("two-step")?.textContent).toContain("On");
});

it("asks nothing while the access is not checked, and reads after it", async () => {
  env.w.foreground = false;
  await show();
  expect(env.request).not.toHaveBeenCalled();
  expect(host.querySelector("header")?.textContent).toBe("My account|Test Person");
  env.w = { ...env.w, foreground: true };
  await show();
  expect(env.request.mock.calls.map(([path]) => path)).toEqual(["/auth/mfa", "/auth/email", "/companies/c/storage"]);
});

it("does not show an answer that belongs to the rights of before", async () => {
  let late = (_value: unknown) => {};
  env.request.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
  await show();
  env.w = { ...env.w, policyEpoch: 2 };
  await show();
  await act(async () => late({ enabled: true, configured: true }));
  expect(row("two-step")?.textContent).toContain("Off");
});

it("asks before it signs out", async () => {
  await show();
  const stay = () => host.querySelector<HTMLElement>('[aria-label="Stay signed in"]');
  expect(stay()).toBeNull();
  await press("sign-out");
  expect(stay()).not.toBeNull();
  await act(async () => stay()!.click());
  expect(stay()).toBeNull();
});

it("has no fixed height around words, for text of 200%", async () => {
  await show();
  for (const element of host.querySelectorAll<HTMLElement>("main *")) {
    // The circle of the picture stays round; its letters stop growing before the edge
    if (element.closest('[aria-hidden="true"]')) continue;
    if (![...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim())) continue;
    for (let box: HTMLElement | null = element; box && box !== host; box = box.parentElement) {
      expect(box.className).not.toMatch(/\br-(height|maxHeight)-/);
      expect(box.style.height).toBe("");
    }
  }
});
