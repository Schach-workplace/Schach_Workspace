// @vitest-environment happy-dom
// C-KPI-03: the sheet Update result: red text at the fields, the message after saving, and the proof.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../businessAttempts";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import { FeedbackContext } from "../../feedback";
import { savedMessage, UpdateResultSheet } from "./UpdateResultSheet";

const env = vi.hoisted(() => ({
  w: {} as any,
  request: vi.fn(),
  save: (async () => ({ id: "g" })) as (body: any) => Promise<unknown>,
  lost: false, // the proof is refused
  hash: "h1",
}));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({ router: { push: vi.fn() } }));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../ui/Message", () => ({ useMessage: () => vi.fn(), MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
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
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const goal: any = {
  id: "g", version: 7, current: 5.1, baseline: 8, target: 3, unit: "%", departmentId: "d", currentMeasurementId: "m1",
  measurementCoverageFrom: null, legacyObservedCurrent: null,
};
let root: Root;
let host: HTMLElement;
const banner = vi.fn(() => true);
const onSaved = vi.fn();
const onReload = vi.fn();
const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const open = (more = {}) =>
  settle(() =>
    root.render(
      <FeedbackContext.Provider value={banner}>
        <UpdateResultSheet
          open goal={goal} zone="Asia/Kolkata" now={new Date()} ready offline={false}
          newest="2026-12-20T10:00:00Z" onSaved={onSaved} onReload={onReload} onClose={() => {}} {...more}
        />
      </FeedbackContext.Provider>,
    ),
  );
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const pressId = (id: string) => settle(() => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
const field = (label: string) =>
  all(label).filter((one) => /INPUT|TEXTAREA/.test(one.tagName)).at(-1) as HTMLInputElement;
const write = (label: string, words: string) =>
  settle(() => {
    const one = field(label);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(one), "value")!.set!.call(one, words);
    one.dispatchEvent(new Event("input", { bubbles: true }));
  });
const sent = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([, , body]) => body);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  env.save = async () => ({ id: "g" });
  env.lost = false;
  env.hash = "h1";
  env.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    if (method === "POST") return env.save(body);
    if (path.endsWith("evidence-options?kind=task")) return { options: [{ sourceId: "t", label: "Correct two panel types" }] };
    if (path.includes("evidence-options")) return { options: [{ sourceId: "x", label: "Both panels are done" }] };
    if (path.includes("evidence-preview")) {
      if (env.lost) throw new NativeApiError(404, "not_found", "No");
      return {
        kind: "task_comment", sourceId: "x", parentId: "t", revision: 0, contentHash: env.hash,
        label: "Comment on Correct two panel types", excerpt: "Both panels are done",
      };
    }
    return {};
  });
  env.w = {
    company: "c", foreground: true, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
    refresh: vi.fn(async () => {}), session: { user: { id: "me" } },
    work: {
      readBasis: "b", company: { id: "c", timezone: "Asia/Kolkata" },
      me: { id: "me", role: "head", departmentId: "d", memberAccessEpoch: 1, managerId: "" },
    },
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

describe("missing fields", () => {
  it("shows red text at the value and at the reason, and saves nothing", async () => {
    await open();
    expect(host.textContent).toContain("Last result: 5.1%. Target: 3%.");
    await press("Save result");
    expect([...host.querySelectorAll('[role="alert"]')].map((one) => one.textContent)).toEqual([
      "Write the new result.", "Write why it changed.",
    ]);
    await write("New result, percent", "4.2");
    expect(host.textContent).not.toContain("Write the new result.");
    await press("Save result");
    expect(host.textContent).toContain("Write why it changed.");
    expect(sent()).toEqual([]);
  });

  it("takes the unit of the goal, and no old number for a goal without a result", async () => {
    await open({ goal: { ...goal, unit: "partners", currentMeasurementId: "", measurementCoverageFrom: "2026-12-01T00:00:00Z" } });
    expect(field("New result, partners").value).toBe("");
    expect(host.textContent).toContain("No result yet. Target: 3 partners.");
  });
});

describe("the message after saving", () => {
  it("promises only what the server does: people who may open the goal see it", () => {
    expect(savedMessage).toEqual({
      kind: "done", title: "Result saved", detail: "Everyone who may open this goal can see it now.",
    });
  });

  it("is said by the page only after the server said yes", async () => {
    let answer!: (value: unknown) => void;
    env.save = () => new Promise((resolve) => (answer = resolve));
    await open();
    await write("New result, percent", "4.2");
    await write("Why did it change?", "Two panel types were corrected");
    await press("Save result");
    expect(all("Saving…")).toHaveLength(1);
    expect(onSaved).not.toHaveBeenCalled();
    await settle(() => answer({ id: "g" }));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});

describe("errors", () => {
  it("keeps the typed words in a conflict and says it once, in the sheet", async () => {
    env.save = async () => {
      throw new NativeApiError(409, "version_conflict", "Changed");
    };
    await open();
    await write("New result, percent", "4.2");
    await write("Why did it change?", "Two panel types were corrected");
    await press("Save result");
    expect(host.textContent).toContain("Someone changed this goal. Load it again.");
    expect(banner).not.toHaveBeenCalled();
    expect(onReload).toHaveBeenCalledTimes(1);
    await open({ goal: { ...goal, version: 8, current: 4.9 } });
    await press("Load it again");
    expect(host.textContent).toContain("Last result: 4.9%.");
    expect(field("New result, percent").value).toBe("4.2");
    expect(field("Why did it change?").value).toBe("Two panel types were corrected");
    env.save = async () => ({ id: "g" });
    await press("Save result");
    expect(sent()[1]).toMatchObject({ expectedVersion: 8, value: 4.2 });
  });

  it("offers to try again when no answer came", async () => {
    env.save = async () => {
      throw new NativeApiError(0, "network", "No answer");
    };
    await open();
    await write("New result, percent", "4.2");
    await write("Why did it change?", "Two panel types were corrected");
    await press("Save result");
    expect(host.textContent).toContain("Nothing is saved twice.");
    expect(all("Add proof")).toHaveLength(0);
    env.save = async () => ({ id: "g" });
    await press("Try again");
    expect(sent()[1]).toEqual(sent()[0]);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});

describe("proof", () => {
  const addComment = async () => {
    await press("Add proof");
    await pressId("proof-kind-task_comment");
    expect(host.textContent).toContain("Choose the task");
    await pressId("proof-option");
    expect(host.textContent).toContain("Choose a comment");
    await pressId("proof-option");
    expect(host.textContent).toContain("Only people with access can open the proof.");
    await press("Use as proof");
  };

  it("adds a comment on a task, and sends exactly what was read", async () => {
    await open();
    await write("New result, percent", "4.2");
    await write("Why did it change?", "Two panel types were corrected");
    await addComment();
    expect(all("Take out, Comment on Correct two panel types")).toHaveLength(1);
    await press("Save result");
    expect(sent()[0].evidence).toEqual([
      { kind: "task_comment", sourceId: "x", parentId: "t", revision: 0, contentHash: "h1" },
    ]);
  });

  it("names a proof that is lost, and keeps the typed words", async () => {
    await open();
    await write("Why did it change?", "Two panel types were corrected");
    await addComment();
    env.lost = true;
    env.w = { ...env.w, recordEpoch: 1 };
    await open();
    expect(host.textContent).toContain("A comment is not available any more. We took it out of the proof.");
    expect(all("Take out")).toHaveLength(0);
    expect(field("Why did it change?").value).toBe("Two panel types were corrected");
  });

  it("does not send a proof that changed meanwhile", async () => {
    await open();
    await write("New result, percent", "4.2");
    await write("Why did it change?", "Two panel types were corrected");
    await addComment();
    env.hash = "h2";
    env.w = { ...env.w, recordEpoch: 1 };
    await open();
    expect(host.textContent).toContain("Changed after you chose it");
    await press("Save result");
    expect(sent()).toEqual([]);
    await press("Take out");
    await press("Save result");
    expect(sent()[0].evidence).toEqual([]);
  });
});
