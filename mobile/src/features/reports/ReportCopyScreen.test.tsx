// @vitest-environment happy-dom
// U-KPI-06 on the page: the cases of src/HistoricalReports.test.tsx, with the real reading and sending of the app.
import { act, cloneElement, createElement, isValidElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { beginAttempt, clearAllBusinessAttempts, readAttempt } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import { KeepCopySheet } from "./KeepCopySheet";
import { ReportCopyScreen } from "./ReportCopyScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  request: vi.fn(),
  push: vi.fn(),
  say: vi.fn(),
  share: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("../../client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({ router: { push: env.push, dismissTo: vi.fn() } }));
vi.mock("../../reportClient", () => ({
  ReportTransfer: class {
    cancel = env.cancel;
    share = env.share;
  },
}));
vi.mock("../ai/localhelp/LocalHelp", () => ({ LocalHelp: () => null }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ actions = [], children }: any) =>
    createElement(
      "main",
      {},
      actions.map((one: any) =>
        createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress }),
      ),
      children,
    ),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return { icons: new Proxy({}, { get: (_target, name) => (made[String(name)] ??= () => createElement("i")) }) };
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
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const number = (code: string, value: number) => ({ code, value, unit: "count", rate: null, coverage: [] });
const snapshotOf = (value = 150, id = "snap") => ({
  id,
  generatedAt: "2026-12-23T12:00:00Z",
  rowCount: value,
  request: {
    from: "2026-12-01",
    to: "2026-12-22",
    reportZone: "Asia/Kolkata",
    basis: "task_history_v1",
    filters: { ownerId: "", departmentId: "", projectId: "" },
  },
  summary: { metrics: { "state.cohort": number("state.cohort", value) }, coverage: [] },
});

let answers: Record<string, () => unknown>;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T12:30:00Z") });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  env.cancel.mockResolvedValue(undefined);
  env.share.mockResolvedValue(undefined);
  answers = { "/snapshots/snap": () => ({ snapshot: snapshotOf() }) };
  env.request.mockImplementation(async (path: string) => {
    const found = Object.keys(answers).find((end) => path.endsWith(end));
    return found ? answers[found]() : { projects: [] };
  });
  env.w = {
    company: "co",
    session: { user: { id: "actor" } },
    foreground: true,
    policyEpoch: 0,
    recordEpoch: 0,
    attentionEpoch: 0,
    executionEpoch: 0,
    work: {
      readBasis: "basis",
      me: { id: "actor", role: "founder" },
      people: [],
      departments: [],
      company: { id: "co", timezone: "Asia/Kolkata" },
      tasks: [],
    },
    refresh: vi.fn().mockResolvedValue(undefined),
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

// A copy: React does not draw the very same element again, and the mocked workspace cannot ask for it as the real one does
const show = (node: ReactNode) =>
  act(async () => {
    root.render(isValidElement(node) ? cloneElement(node) : node);
    await vi.advanceTimersByTimeAsync(0);
  });
const press = (label: string) =>
  act(async () => {
    const button = [...host.querySelectorAll<HTMLElement>("[aria-label]")]
      .filter((one) => one.getAttribute("aria-label") === label)
      .at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

it("hides the numbers while the server checks the same rights again, and after a refusal", async () => {
  const page = <ReportCopyScreen id="snap" kind="snapshot" />;
  await show(page);
  expect(host.textContent).toContain("150");
  expect(host.textContent).toContain("The numbers do not change later.");
  let finish: (value: unknown) => void = () => {};
  answers["/snapshots/snap"] = () => new Promise((resolve) => (finish = resolve));
  env.w = { ...env.w, executionEpoch: 1 };
  await show(page);
  expect(host.textContent).not.toContain("150");
  await act(async () => {
    finish(Promise.reject(new NativeApiError(409, "access_changed", "Server words")));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(host.textContent).toContain("This is not available any more");
  expect(host.textContent).not.toContain("150");
  expect(host.textContent).not.toContain("Server words");
});

// Found on the emulator (25 December 2026): the list of older copies closed by itself after a few seconds
it("keeps the list of older copies open during such a check, without any number, and closes it after a refusal", async () => {
  answers["/snapshots/older"] = () => ({
    snapshot: { ...snapshotOf(77, "older"), generatedAt: "2020-01-01T00:00:00Z" },
  });
  await show(<ReportCopyScreen key="older" id="older" kind="snapshot" />);
  const page = <ReportCopyScreen key="snap" id="snap" kind="snapshot" />;
  await show(page);
  await press("Compare with an older copy, nothing chosen");
  const list = () => host.querySelector('[role="dialog"]')?.textContent;
  expect(list()).toContain("Made on");
  let finish: (value: unknown) => void = () => {};
  answers["/snapshots/snap"] = () => new Promise((resolve) => (finish = resolve));
  env.w = { ...env.w, executionEpoch: 1 };
  await show(page);
  expect(host.textContent).not.toContain("150");
  expect(list()).toContain("Made on");
  await act(async () => {
    finish(Promise.reject(new NativeApiError(409, "access_changed", "Server words")));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(list()).toBeUndefined();
});

it("drops the copy when the server says that it is not there", async () => {
  const page = <ReportCopyScreen id="snap" kind="snapshot" />;
  await show(page);
  answers["/snapshots/snap"] = () => {
    throw new NativeApiError(404, "not_found", "Server words");
  };
  env.w = { ...env.w, executionEpoch: 1 };
  await show(page);
  expect(host.textContent).toContain("This is not available any more");
  expect(host.textContent).not.toContain("150");
  expect(host.textContent).not.toContain("Server words");
});

it("drops a late answer of the company of before", async () => {
  let finish: (value: unknown) => void = () => {};
  answers["/companies/co/reports/history/snapshots/snap"] = () => new Promise((resolve) => (finish = resolve));
  answers["/companies/other/reports/history/snapshots/snap"] = () => ({ snapshot: snapshotOf(7) });
  delete answers["/snapshots/snap"];
  await show(<ReportCopyScreen key="co" id="snap" kind="snapshot" />);
  env.w = { ...env.w, company: "other" };
  await show(<ReportCopyScreen key="co" id="snap" kind="snapshot" />);
  await act(async () => {
    finish({ snapshot: snapshotOf(999) });
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(host.textContent).not.toContain("999");
});

it("forgets a file request without an answer when its copy is refused", async () => {
  const scope = {
    serverOrigin: "https://owned.test",
    companyId: "co",
    userId: "actor",
    formId: "$report-export:snap",
  };
  beginAttempt(scope, { snapshotId: "snap", csvSchemaVersion: 1 }, "fixed-export", {
    path: "/reports/exports",
    method: "POST",
    sources: ["/reports/history/snapshots/snap"],
  });
  answers["/snapshots/snap"] = () => {
    throw new NativeApiError(409, "access_changed", "Source revoked");
  };
  await show(<ReportCopyScreen id="snap" kind="snapshot" />);
  expect(readAttempt(scope)).toBeUndefined();
});

it("makes the file, waits for it, and shares it only after the last look", async () => {
  let state = "queued";
  answers["/reports/exports"] = () => ({ job: { id: "rj_1", snapshotId: "snap", state } });
  answers["/reports/exports/rj_1"] = () => ({
    job: { id: "rj_1", snapshotId: "snap", state },
    artifact: state === "ready" ? { id: "csv", expiresAt: "2026-12-24T00:00:00Z" } : null,
  });
  await show(<ReportCopyScreen id="snap" kind="snapshot" />);
  expect(host.textContent).toContain("No file yet");
  await press("Make the file");
  expect(env.request).toHaveBeenCalledWith(
    "/companies/co/reports/exports",
    "POST",
    expect.objectContaining({ snapshotId: "snap", csvSchemaVersion: 1, retryKey: expect.any(String) }),
  );
  expect(host.textContent).toContain("Waiting");
  state = "running";
  await later(4000);
  expect(host.textContent).toContain("We make your file");
  state = "ready";
  await later(4000);
  await press("Share file");
  expect(host.textContent).toContain("150 lines, 1 to 22 December 2026");
  expect(env.share).not.toHaveBeenCalled();
  await press("Share file");
  expect(env.share).toHaveBeenCalledWith("co", "rj_1", expect.any(Function));
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "done", title: "File is ready" }));
});

it("offers a new file when the one from the Inbox is too old", async () => {
  answers["/reports/exports/rj_1"] = () => ({
    job: { id: "rj_1", snapshotId: "snap", state: "expired" },
    artifact: null,
  });
  await show(<ReportCopyScreen id="rj_1" kind="job" />);
  expect(host.textContent).toContain("Too old, make a new one");
  expect(host.textContent).toContain("150");
  expect(host.textContent).not.toContain("rj_1");
});

it("sends the same copy again after a lost answer, also from a page that was opened again", async () => {
  const sent: any[] = [];
  env.request.mockImplementation(async (_path: string, _method: string, body: unknown) => {
    sent.push(body);
    if (sent.length === 1) throw new Error("Lost answer");
    return { snapshotId: "made" };
  });
  const made = vi.fn();
  const sheet = (from: string, departmentId = "") => (
    <KeepCopySheet
      open
      onClose={() => {}}
      filters={{ from, to: "2026-12-23", ownerId: "", departmentId, projectId: "" }}
      filterWords="All people"
      today="2026-12-23"
      zone="Asia/Kolkata"
      onMade={made}
    />
  );
  await show(sheet("2026-12-01"));
  await press("Keep a copy");
  expect(sent[0].request).toMatchObject({ from: "2026-12-01", to: "2026-12-22" });
  expect(host.textContent).toContain("We do not know yet if it worked.");
  await show(null);
  await show(sheet("2026-12-10", "finance"));
  await press("Try again");
  expect(sent[1]).toEqual(sent[0]);
  expect(made).toHaveBeenCalledExactlyOnceWith("made");
});
