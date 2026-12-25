// @vitest-environment happy-dom
// M11-T08.3: the form for the company. Only changes are sent, every error has its place, and typed text is never lost.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keptForms } from "../shell/keepForm";
import { CompanyEditScreen } from "./CompanyEditScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  strip: null as { state: string } | null,
  request: vi.fn(),
  upload: vi.fn(),
  pick: vi.fn(),
  say: vi.fn(),
  router: { back: vi.fn(), canGoBack: vi.fn(() => true), dismissTo: vi.fn(), push: vi.fn() },
  held: false,
  leave: (_options: { repeat: () => void }) => {},
}));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean, callback: typeof env.leave) => {
    env.held = held;
    env.leave = callback;
    return () => {};
  },
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: env.pick }));
vi.mock("expo-file-system", () => ({ File: class {}, Paths: { cache: { uri: "cache/" } } }));
vi.mock("../../capture", () => ({
  companyFileIntent: (_server: string, companyId: string) => ({ companyId }),
  authorizeCompanyLogoFile: async () => {},
}));
vi.mock("../../client", () => ({
  client: {
    endpoint: "https://work.example.test", token: "t", generation: 1, request: env.request, appendFile: env.upload,
  },
}));
vi.mock("../inbox/useInbox", () => ({ useInboxState: () => ({}) }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/SwitchCompanySheet", () => ({ SwitchCompanySheet: () => null }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, children, strip }: { title: string; children?: ReactNode; strip?: ReactNode }) =>
    createElement("main", {}, createElement("h1", {}, title), children, createElement("footer", {}, strip)),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions, error }: any) =>
    open
      ? createElement("section", { role: "dialog", "aria-label": `Sheet ${title}` }, children, error, actions)
      : null,
}));
vi.mock("../../ui/useMotion", () => ({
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
    Image: ({ accessibilityLabel, source }: any) => createElement("img", { alt: accessibilityLabel, src: source.uri }),
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const company = {
  id: "c", name: "North Works", slug: "north", industry: "Engineering", color: "#112233", // check-ui-ok: a colour of the test, not of a screen
  timezone: "Asia/Kolkata", currency: "INR", fiscalYearStartMonth: 4, version: 3,
};
const refusal = (message: string, more: object) => Object.assign(new Error(message), more);

let root: Root;
let host: HTMLElement;
const setWork = (change: object = {}, role = "founder", more: object = {}) => {
  env.w = {
    ...env.w,
    work: {
      company: { ...company, ...change }, me: { id: "me", role }, people: [], budgets: [], expenses: [], ...more,
    },
  };
};
const show = (adding = false) => act(async () => root.render(<CompanyEditScreen adding={adding} />));
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const byLabel = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.findLast((one) => one.getAttribute("aria-label") === label) ??
    all.findLast((one) => one.getAttribute("aria-label")!.startsWith(`${label},`))
  );
};
/** By its test ID, or by what a screen reader says. */
const press = (name: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500); // two taps close together are one double tap
    const button = byId(name) ?? byLabel(name);
    if (!button) throw new Error(`Nothing is called "${name}" in ${host.innerHTML}`);
    button.click();
    await new Promise((done) => setTimeout(done, 0));
  });
const field = (id: string) => byId(id) as HTMLInputElement;
const write = (id: string, words: string) =>
  act(async () => {
    const input = field(id);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, words);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const note = () => host.querySelector("footer")!.textContent;
const said = () => env.say.mock.calls.at(-1)?.[0];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  env.request.mockReset().mockResolvedValue({});
  env.upload.mockReset().mockResolvedValue({});
  env.pick.mockReset();
  keptForms.clear();
  env.strip = null;
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me", isPlatformAdmin: false }, companies: [{ id: "c", name: "North Works" }] },
    refresh: vi.fn(async () => {}),
    reloadSession: vi.fn(async () => {}),
  };
  setWork();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("loads the newest values, sends only what changed and goes back", async () => {
  await show();
  expect(env.w.refresh).toHaveBeenCalledOnce();
  expect(note()).toContain("Nothing changed");
  await press("company-save");
  expect(env.request).not.toHaveBeenCalled();
  expect(said()).toMatchObject({ kind: "info", title: "Nothing changed" });
  await write("company-industry", "Formwork");
  await press("Currency");
  await press("US dollar, $");
  await press("Year starts");
  await press("January");
  expect(note()).toContain("3 changes");
  expect(env.held).toBe(true);
  await press("company-save");
  expect(env.request).toHaveBeenCalledExactlyOnceWith("/companies/c", "PATCH", {
    industry: "Formwork", currency: "USD", fiscalYearStartMonth: 1, expectedVersion: 3,
  });
  expect(said()).toMatchObject({ kind: "done", title: "Company details saved" });
  expect(env.router.back).toHaveBeenCalledOnce();
  expect(env.held).toBe(false);
  expect(keptForms.unsaved).toBe(false);
});

it("says that the name is missing and sends nothing", async () => {
  await show();
  await write("company-name", " ");
  expect(host.textContent).toContain("Type the name of the company.");
  expect(note()).toContain("Name is missing");
  await press("company-save");
  expect(env.request).not.toHaveBeenCalled();
  expect(said()).toEqual({ kind: "missing", title: "Name is missing", detail: "Type the name of the company." });
});

it("puts a short name that is used already under its field, until it is changed", async () => {
  const words = "Another company has this short name already.";
  env.request.mockRejectedValueOnce(refusal("That company slug is already in use.", { status: 400 }));
  await show();
  await write("company-slug", "south");
  await press("company-save");
  expect(host.textContent).toContain(words);
  expect(note()).toContain("Check the red text");
  expect(field("company-slug").value).toBe("south");
  expect(env.router.back).not.toHaveBeenCalled();
  await write("company-slug", "south-works");
  expect(host.textContent).not.toContain(words);
});

it("shows the currency and the start of the year as text with the reason after the first budget", async () => {
  setWork({}, "founder", { budgets: [{ id: "b" }] });
  await show();
  const reason = "It cannot change after the first budget or expense.";
  expect(byLabel(`Currency, Indian rupee, ₹, ${reason}`)).toBeTruthy();
  expect(byLabel(`Year starts, April, ${reason}`)).toBeTruthy();
  expect(host.textContent).toContain(reason);
});

it("does not send a new currency when it was locked meanwhile", async () => {
  await show();
  await press("Currency");
  await press("Euro, €");
  await write("company-industry", "Formwork");
  setWork({}, "founder", { expenses: [{ id: "e" }] });
  await show();
  expect(note()).toContain("1 change");
  await press("company-save");
  expect(env.request).toHaveBeenCalledWith("/companies/c", "PATCH", { industry: "Formwork", expectedVersion: 3 });
});

it("keeps what was typed when somebody else changed the company, and saves again", async () => {
  env.request.mockRejectedValueOnce(refusal("This record changed.", { status: 409, code: "version_conflict" }));
  await show();
  await write("company-name", "My name");
  await press("company-save");
  expect(said()).toMatchObject({ kind: "info", title: "Somebody else changed the company" });
  setWork({ name: "Their name", industry: "Steel", version: 4 });
  await show();
  expect(field("company-name").value).toBe("My name");
  expect(field("company-industry").value).toBe("Steel");
  expect(host.textContent).toContain("Somebody else changed the company.");
  expect(host.textContent).toContain("Somebody else changed this to: Their name. Your change is still here.");
  await press("company-save");
  expect(env.request).toHaveBeenLastCalledWith("/companies/c", "PATCH", { name: "My name", expectedVersion: 4 });
  expect(env.router.back).toHaveBeenCalledOnce();
});

it("keeps the form without internet, and Try again sends it", async () => {
  env.request.mockRejectedValueOnce(refusal("Offline", { status: 0 }));
  await show();
  await write("company-industry", "Formwork");
  await press("company-save");
  const message = said();
  expect(message).toMatchObject({ kind: "failed", title: "No internet", action: { label: "Try again" } });
  expect(field("company-industry").value).toBe("Formwork");
  expect(keptForms.unsaved).toBe(true);
  env.strip = { state: "off" };
  await show();
  await press("company-save");
  expect(env.request).toHaveBeenCalledOnce();
  expect(said()).toMatchObject({ kind: "failed", title: "No internet" });
  env.strip = null;
  await show();
  await act(async () => {
    message.action.onPress();
    await new Promise((done) => setTimeout(done, 0));
  });
  expect(env.request).toHaveBeenCalledTimes(2);
  expect(env.router.back).toHaveBeenCalledOnce();
});

it("shows a member no form", async () => {
  setWork({}, "member");
  await show();
  expect(host.textContent).toContain("You cannot change the company");
  expect(host.querySelector("input")).toBeNull();
  expect(byId("company-save")).toBeNull();
  await show(true);
  expect(host.textContent).toContain("You cannot add a company");
});

it("says why a logo was not taken, and keeps what was typed", async () => {
  await show();
  await write("company-industry", "Formwork");
  env.pick.mockResolvedValueOnce({ canceled: true });
  await press("company-logo-choose");
  expect(env.say).not.toHaveBeenCalled();
  const picked = (size: number) =>
    env.pick.mockResolvedValueOnce({ canceled: false, assets: [{ name: "logo.png", uri: "x", file: { size } }] });
  picked(2 * 1024 * 1024 + 1);
  await press("company-logo-choose");
  expect(env.upload).not.toHaveBeenCalled();
  expect(host.textContent).toContain("of 2 MB or less");
  expect(said()).toMatchObject({ kind: "failed", title: "Logo not saved" });
  picked(10);
  env.upload.mockRejectedValueOnce(refusal("Choose a PNG or JPEG company logo.", { status: 400 }));
  await press("company-logo-choose");
  expect(host.textContent).toContain("Choose a PNG or JPEG company logo.");
  picked(10);
  await press("company-logo-choose");
  expect(said()).toEqual({ kind: "done", title: "Logo saved" });
  expect(host.textContent).not.toContain("Choose a PNG or JPEG company logo.");
  expect(field("company-industry").value).toBe("Formwork");
});

it("asks before it removes the logo, and says when that did not work", async () => {
  setWork({ logoId: "l1" });
  env.request.mockRejectedValueOnce(refusal("Offline", { status: 0 }));
  await show();
  expect(host.querySelector("img")!.alt).toBe("Logo of North Works");
  await press("company-logo-remove");
  expect(env.request).not.toHaveBeenCalled();
  await press("Remove logo");
  expect(byLabel("Sheet Remove the logo?")!.textContent).toContain("No internet");
  await press("Remove logo");
  expect(env.request).toHaveBeenLastCalledWith("/companies/c/logo", "DELETE");
  expect(byLabel("Sheet Remove the logo?")).toBeUndefined();
  expect(said()).toEqual({ kind: "done", title: "Logo removed" });
});

it("asks before it throws the changes away", async () => {
  await show();
  await write("company-name", "My name");
  const repeat = vi.fn();
  await act(async () => env.leave({ repeat }));
  expect(repeat).not.toHaveBeenCalled();
  await press("Keep writing");
  expect(field("company-name").value).toBe("My name");
  await act(async () => env.leave({ repeat }));
  await press("Leave");
  expect(repeat).toHaveBeenCalledOnce();
  expect(keptForms.unsaved).toBe(false);
});

it("has the typed text again after the access was checked, and forgets it when the right is gone", async () => {
  await show();
  await write("company-name", "My name");
  env.w = { ...env.w, foreground: false, work: null };
  await show();
  expect(field("company-name")).toBeNull();
  env.w = { ...env.w, foreground: true };
  setWork();
  await show();
  expect(field("company-name").value).toBe("My name");
  setWork({}, "member");
  await show();
  expect(keptForms.unsaved).toBe(false);
});

it("adds a company with all fields, without a logo", async () => {
  env.w.session.user.isPlatformAdmin = true;
  setWork({}, "member", { budgets: [{ id: "b" }] }); // the lock is only for the company that is open
  await show(true);
  expect(byId("company-logo-choose")).toBeNull();
  expect(note()).toContain("Name is missing");
  expect(host.textContent).not.toContain("Type the name of the company.");
  await press("company-save");
  expect(host.textContent).toContain("Type the name of the company.");
  expect(env.request).not.toHaveBeenCalled();
  await write("company-name", "South Works");
  await write("company-slug", "south");
  expect(note()).toContain("Ready to add");
  await press("company-save");
  expect(env.request).toHaveBeenCalledExactlyOnceWith("/companies", "POST", {
    name: "South Works", slug: "south", industry: "", color: "#F97316", timezone: "Asia/Kolkata", currency: "INR", // check-ui-ok: a colour of the test, not of a screen
    fiscalYearStartMonth: 4,
  });
  expect(said()).toEqual({ kind: "done", title: "Company added", detail: "Open it with Switch company." });
  expect(env.router.back).toHaveBeenCalledOnce();
});
