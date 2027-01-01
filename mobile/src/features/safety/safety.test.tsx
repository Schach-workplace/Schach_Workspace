// @vitest-environment happy-dom
// The terms of use stand before the app until they are accepted, and the page of the reports decides once.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportedScreen, reportTitle, type ContentReport } from "./ReportedScreen";
import { ReportSheet } from "./ReportSheet";
import { TermsScreen } from "./TermsScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  request: vi.fn(),
  say: vi.fn(),
  push: vi.fn(),
  openURL: vi.fn(async (_url: string) => {}),
  read: {} as { data?: unknown; denied?: boolean; error?: string; retry: () => void },
  paths: [] as string[],
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("../../client", () => ({ client: { generation: 1, endpoint: "https://fixture.test", request: env.request } }));
vi.mock("../../execution", () => ({ useExecutionRead: (path: string) => (env.paths.push(path), env.read) }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({ PageFrame: ({ children }: { children?: ReactNode }) => createElement("main", {}, children) }));
vi.mock("../more/SignOutSheet", () => ({ SignOutSheet: ({ open }: { open: boolean }) => (open ? createElement("aside") : null) }));
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions, error }: Record<string, ReactNode>) =>
    open ? createElement("section", {}, createElement("h2", {}, title), children, error, actions) : null,
}));
vi.mock("../../ui/ConfirmSheet", () => ({
  ConfirmSheet: ({ open, confirmLabel, error, onConfirm }: { open: boolean; confirmLabel: string; error?: string; onConfirm: () => void }) =>
    open ? createElement("aside", {}, error, createElement("button", { "aria-label": confirmLabel, onClick: onConfirm })) : null,
}));
vi.mock("../../ui/icons", () => ({ icons: new Proxy({}, { get: () => () => null }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Linking: { openURL: env.openURL },
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

let root: Root;
let host: HTMLElement;
let now = Date.parse("2027-01-01T09:00:00Z");
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
  env.request.mockReset().mockResolvedValue({ ok: true });
  env.paths = [];
  env.w = { company: "c", foreground: true, policyEpoch: 1, session: { user: { id: "me" } }, work: { company: { timezone: "UTC" } } };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const show = (page: ReactNode) => act(async () => root.render(page));
const press = (label: string) =>
  act(async () => {
    const found = host.querySelector<HTMLElement>(`[aria-label^="${label}"]`);
    if (!found) throw new Error(`Nothing says "${label}" in ${host.textContent}`);
    found.click();
  });

const tap = (id: string) => act(async () => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());

describe("the terms of use", () => {
  const onAccepted = vi.fn(async () => {});
  it("are accepted once with their version, and the pages open on the website", async () => {
    await show(<TermsScreen version="2027-01" onAccepted={onAccepted} />);
    await tap("terms-read");
    await tap("terms-privacy");
    expect(env.openURL.mock.calls.flat()).toEqual(["https://fixture.test/terms.html", "https://fixture.test/privacy.html"]);
    await press("Accept the terms of use");
    expect(env.request).toHaveBeenCalledExactlyOnceWith("/auth/terms", "POST", { version: "2027-01" });
    expect(onAccepted).toHaveBeenCalledOnce();
  });

  it("stay in front when the server did not save it", async () => {
    env.request.mockRejectedValueOnce(Object.assign(new Error("Try later."), { status: 500 }));
    await show(<TermsScreen version="2027-01" onAccepted={onAccepted} />);
    await press("Accept the terms of use");
    expect(host.textContent).toContain("It was not saved. Try later.");
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("can be refused with Sign out", async () => {
    await show(<TermsScreen version="2027-01" onAccepted={onAccepted} />);
    await press("Sign out");
    expect(host.querySelector("aside")).not.toBeNull();
  });
});

const report = (more: Partial<ContentReport> = {}): ContentReport => ({
  id: "r1", kind: "message", reason: "harassment", details: "", excerpt: "An insult.", state: "open", version: 3,
  reporterName: "Gopal", targetUserId: "u2", targetName: "Meera Joshi", messageRemoved: false, decidedByName: "",
  decidedAt: null, createdAt: "2027-01-01T08:00:00Z", ...more,
});

describe("reported content", () => {
  const retry = vi.fn();
  const open = async (one = report(), next = "") => {
    env.read = { data: { reports: [one], next }, retry };
    await show(<ReportedScreen />);
  };

  it("removes the message only after a question", async () => {
    await open();
    await tap("reported-row");
    expect(host.textContent).toContain("An insult.");
    await press("Remove the message");
    expect(env.request).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLElement>("aside button")!.click());
    expect(env.request).toHaveBeenCalledExactlyOnceWith("/companies/c/reports/r1/decide", "POST", {
      expectedVersion: 3, action: "remove_message",
    });
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Message removed" });
  });

  it("closes a report with its version and reads the list again", async () => {
    await open(report({ kind: "person", excerpt: "" }));
    await tap("reported-row");
    await press("Close, nothing is wrong");
    expect(env.request).toHaveBeenCalledExactlyOnceWith("/companies/c/reports/r1/decide", "POST", {
      expectedVersion: 3, action: "dismiss",
    });
    expect(retry).toHaveBeenCalledOnce();
  });

  it("keeps the sheet and says why when somebody else decided before", async () => {
    env.request.mockRejectedValueOnce(Object.assign(new Error("It changed."), { status: 409 }));
    await open();
    await tap("reported-row");
    await press("Close, it is solved");
    expect(host.textContent).toContain("It was not saved. It changed.");
    expect(retry).toHaveBeenCalledOnce();
  });

  it("offers no decision for a closed report", async () => {
    await open(report({ state: "acted", excerpt: "", messageRemoved: true, decidedByName: "Kiran" }));
    await press("Closed");
    expect(env.paths.at(-1)).toBe("/reports?state=closed");
    await tap("reported-row");
    expect(host.textContent).toContain("Message removed, Kiran");
    expect(host.querySelector('[aria-label^="Close, "]')).toBeNull();
  });

  it("loads the older reports once with the place of the last one", async () => {
    env.request.mockResolvedValue({ reports: [report({ id: "r2", targetName: "Dev" })], next: "" });
    await open(report(), "r1");
    await press("Show older reports");
    expect(env.request).toHaveBeenCalledWith("/companies/c/reports?state=open&after=r1");
    expect(host.textContent).toContain("Message of Dev");
  });

  it("says that it is only for administrators", async () => {
    env.read = { denied: true, retry };
    await show(<ReportedScreen />);
    expect(host.textContent).toContain("Only the founder, the CEO and the administrators");
  });

  it("names what was reported", () => {
    expect(reportTitle({ kind: "ai_answer", targetName: "" })).toBe("AI answer");
    expect(reportTitle({ kind: "message", targetName: "" })).toBe("Message");
  });
});

it("sends a report about a person with the words, and asks for them with Something else", async () => {
  const onClose = vi.fn();
  await show(
    <ReportSheet open company="c" target={{ kind: "person", userId: "u2" }} title="Report Meera" intro="Seen by admins." onClose={onClose} />,
  );
  await press("Something else");
  await press("Send report");
  expect(host.textContent).toContain("Describe what is wrong.");
  const field = host.querySelector<HTMLTextAreaElement>('[data-testid="report-details"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, " Calls at night ");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Send report");
  expect(env.request).toHaveBeenCalledExactlyOnceWith("/companies/c/reports", "POST", {
    kind: "person", userId: "u2", reason: "other", details: "Calls at night",
  });
  expect(onClose).toHaveBeenCalledOnce();
});
