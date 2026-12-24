// @vitest-environment happy-dom
// C-AI-04: Start says what is missing, the button hides without any kind of help, and an old page opens this sheet.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import IntelligenceLauncher from "../../../IntelligenceLauncher";
import { LocalHelpSheet } from "./LocalHelpSheet";
import type { LocalHelpChoice } from "./useLocalHelp";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  strip: null as { state: string } | null,
  request: vi.fn(),
  push: vi.fn(),
  say: vi.fn(),
}));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../../ConnectUI", () => ({
  Action: ({ title, onPress }: any) => createElement("button", { onClick: onPress }, title),
}));
vi.mock("../../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: async () => {} }) }));
vi.mock("../../shell/PageFrame", () => ({ isOffline: (strip: { state: string } | null) => strip?.state === "off" }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("../../../ui/icons", () => {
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
    Modal: ({ visible = true, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
      announceForAccessibilityWithOptions: () => {},
    },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }), dismiss() {} },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  };
});

const choices: LocalHelpChoice[] = [
  { label: "Task details", source: { kind: "task_fields", id: "t", selectedFieldSet: "content" } },
];

let root: Root;
let host: HTMLElement;
let operations: Record<string, boolean>;
const onClose = vi.fn();
const settle = () => new Promise((done) => setTimeout(done, 20));
const show = (node: ReactNode = <LocalHelpSheet choices={choices} onClose={onClose} />) =>
  act(async () => {
    root.render(node);
    await settle();
  });
const press = (label: string) =>
  act(async () => {
    const found = [...host.querySelectorAll<HTMLElement>('button, [role="button"], [role="checkbox"], [role="radio"]')]
      .filter((one) => (one.getAttribute("aria-label") ?? one.textContent ?? "").startsWith(label))
      .at(-1);
    if (!found) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    found.click();
    await settle();
  });
const jobs = () => env.request.mock.calls.filter(([path]) => String(path).endsWith("/intelligence/jobs"));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  env.strip = null;
  operations = { summary: true, action_draft: true, transcript: false, report_explanation: true };
  env.w = {
    company: "co",
    session: { user: { id: "actor" } },
    foreground: true,
    policyEpoch: 0,
    work: { readBasis: "basis", me: { role: "founder", memberAccessEpoch: 1, departmentId: "", managerId: "" } },
    refresh: vi.fn(async () => {}),
  };
  env.request.mockReset().mockImplementation(async (path: string) => {
    if (path.endsWith("/capabilities")) return { operations };
    if (path.endsWith("/selection-preview"))
      return {
        selectionHash: "hash",
        policyVersion: "policy",
        sources: [],
        notice: "",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      };
    return { jobId: "job" };
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("says what is missing when Start is pressed, and sends nothing", async () => {
  await show();
  expect(host.textContent).toContain("Summary");
  expect(host.textContent).toContain("Suggested tasks");
  expect(host.textContent).not.toContain("Explain the numbers");
  expect(host.textContent).toContain("0 of 50");
  expect(host.textContent).toContain("Only these records are read. It can be wrong. Check the source.");
  await press("Start");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing", title: "A record is missing" }));
  await press("Task details");
  expect(host.textContent).toContain("1 of 50");
  expect(host.textContent).toContain("The tick is missing");
  expect(jobs()).toHaveLength(0);
});

it("starts, closes and opens the result", async () => {
  await show();
  await press("Task details");
  await press("I agree that these records are read");
  await press("Start");
  expect(jobs()).toHaveLength(1);
  expect(onClose).toHaveBeenCalledOnce();
  expect(env.push).toHaveBeenCalledWith({ pathname: "/intelligence/[id]", params: { company: "co", id: "job" } });
});

it("sends nothing without internet", async () => {
  await show();
  await press("Task details");
  await press("I agree that these records are read");
  env.strip = { state: "off" };
  await show();
  await press("Start");
  expect(jobs()).toHaveLength(0);
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "failed", title: "No internet" }));
});

it("opens from the button of an old page", async () => {
  await show(<IntelligenceLauncher choices={choices} label="Explain it" />);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await press("Explain it");
  await act(async () => {
    await vi.waitFor(() => expect(host.textContent).toContain("What it may read"));
  });
});

it("has no button and no Start on a server without AI help", async () => {
  operations = {};
  await show(<IntelligenceLauncher choices={choices} />);
  expect(host.querySelector("button")).toBeNull();
  await show();
  expect(host.textContent).toContain("AI help is not set up");
  expect(host.querySelector('[data-testid="local-help-start"]')).toBeNull();
});
