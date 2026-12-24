// @vitest-environment happy-dom
// C-KPI-02: the page of a goal. Every kind of goal on one page, and only the buttons that this person may use.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../businessAttempts";
import { clearAllDrafts } from "../../conversationDrafts";
import { GoalScreen } from "./GoalScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  strip: null as any,
  detail: {} as any,
  measurements: [] as any[],
  explain: false,
  read: (() => {}) as (path: string) => void, // throws: the server refuses this path
  save: (async () => ({ id: "g" })) as (body: any) => Promise<unknown>,
  request: vi.fn(),
  say: vi.fn(),
  router: { push: vi.fn(), dismissTo: vi.fn() },
}));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", token: "t", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: async () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: any) => strip?.state === "off",
  PageFrame: ({ title, subtitle, actions = [], floating, children }: any) =>
    createElement(
      "main", {},
      createElement("h1", {}, title),
      createElement("h2", {}, subtitle),
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
      floating,
    ),
}));
vi.mock("../../IntelligenceLauncher", () => ({
  IntelligenceSheet: ({ choices, operation }: any) =>
    createElement("p", {}, `${operation} ${choices.map((one: any) => one.source.kind).join(" ")}`),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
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

const goal = {
  id: "g", companyId: "c", version: 7, name: "Reduce manufacturing rework", description: "Share of all parts.",
  ownerId: "vikram", departmentId: "d", unit: "%", baseline: 8, target: 3, current: 4.8, dueDate: "2027-01-09",
  taskIds: ["t"], currentMeasurementId: "m2", measurementCoverageFrom: "2026-10-01T00:00:00Z",
  legacyObservedCurrent: null, legacyObservedUnit: "",
};
const result = (id: string, value: number, effectiveAt: string, more = {}) => ({
  id, goalId: "g", actorId: "vikram", actorName: "Vikram Shah", value, effectiveAt, createdAt: effectiveAt,
  reason: `Reason of ${id}`, goalVersionAfter: 2, unit: "%", baseline: 8, target: 3, evidence: [], ...more,
});
const refusal = (status: number, code: string) => Object.assign(new Error("No"), { status, code });

let root: Root;
let host: HTMLElement;
let NativeApiError: new (status: number, code: string, message: string) => Error;
const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const open = () => settle(() => root.render(<GoalScreen id="g" />));
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).filter((one) => one.closest('[role="dialog"]')).at(-1) ?? all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const write = (label: string, words: string) =>
  settle(() => {
    const field = all(label).filter((one) => /INPUT|TEXTAREA/.test(one.tagName)).at(-1) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const dialog = () => host.querySelector('[role="dialog"]')?.textContent ?? "";
/** The app reads everything again. */
const readAgain = () => {
  env.w = { ...env.w, recordEpoch: env.w.recordEpoch + 1 };
  return open();
};

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  ({ NativeApiError } = (await import("../../client")) as any);
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  env.strip = null;
  env.explain = false;
  env.read = () => {};
  env.save = async () => ({ id: "g" });
  env.detail = { goal: { ...goal }, canMeasure: true, canEdit: true, attainment: 64, readBasis: "b" };
  env.measurements = [
    result("m2", 4.8, "2026-12-22T10:00:00Z"),
    result("m1", 5.1, "2026-12-01T10:00:00Z"),
  ];
  env.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    if (method !== "GET") return env.save(body);
    env.read(path);
    if (path.endsWith("/reminder-preference"))
      return {
        preference: {
          goalId: "g", userId: "vikram", version: 3, enabled: false, cadence: "weekly", weekday: 1, monthDay: 1,
          localTime: "09:00",
        },
      };
    if (path.endsWith("/capabilities")) return { operations: { report_explanation: env.explain } };
    if (path.endsWith("/measurements")) return { measurements: structuredClone(env.measurements) };
    return structuredClone(env.detail);
  });
  env.w = {
    company: "c", foreground: true, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
    refresh: vi.fn(async () => {}), session: { user: { id: "vikram" } },
    work: {
      readBasis: "b", company: { id: "c", timezone: "Asia/Kolkata" },
      me: { id: "vikram", role: "head", departmentId: "d", memberAccessEpoch: 1, managerId: "" },
      people: [{ id: "vikram", name: "Vikram Shah" }], departments: [{ id: "d", name: "Manufacturing" }],
      tasks: [{ id: "t", title: "Correct two panel types", status: "in_progress", dueDate: "2026-12-26", ownerId: "vikram" }],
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

describe("one page for every goal", () => {
  it("lower is better: the line, the sentence and the facts", async () => {
    await open();
    for (const words of [
      "Reduce manufacturing rework", "Goal, lower is better", "4.8%", "1.8 points above target",
      "64% of the way. It fell 3.2 points. It must fall 1.8 more.", "Share of all parts.",
      "Vikram Shah", "Manufacturing", "Sat 9 Jan 2027", "Correct two panel types",
    ])
      expect(host.textContent).toContain(words);
    expect(all("Started at 8%, now 4.8%, target 3%")).toHaveLength(1);
  });

  it("higher is better: the bar", async () => {
    Object.assign(env.detail.goal, { baseline: 70, target: 95, current: 84, departmentId: "" });
    await open();
    for (const words of ["Goal, higher is better", "84%", "56% of the way", "11 points below target", "Company"])
      expect(host.textContent).toContain(words);
    expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("56");
  });

  it("says that there is no result, and draws no bar", async () => {
    Object.assign(env.detail.goal, { current: 8, currentMeasurementId: "" });
    env.measurements = [];
    await open();
    expect(host.textContent).toContain("No result yet.");
    expect(host.textContent).not.toContain("of the way");
    expect(host.querySelector('[role="progressbar"], [role="img"]')).toBeNull();
    expect(host.textContent).toContain("Each new result is listed here with its date and reason");
  });

  it("says why the way cannot be calculated", async () => {
    Object.assign(env.detail.goal, { baseline: 3, target: 3 });
    await open();
    expect(host.textContent).toContain("We cannot calculate the way, because start and target are the same.");
    expect(host.querySelector('[role="progressbar"], [role="img"]')).toBeNull();
  });

  it("opens a task of the goal, also one that this phone does not know yet", async () => {
    env.detail.goal.taskIds = ["t", "other"];
    await open();
    await settle(() => host.querySelector<HTMLElement>('[data-testid="task-row"]')!.click());
    expect(env.router.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { id: "t", company: "c" } });
    expect(host.textContent).toContain("One more task");
  });
});

describe("only allowed buttons", () => {
  const shown = () => ["Update result", "Remind me", "More"].filter((label) => all(label).length > 0);

  it.each([
    ["the owner who leads", "vikram", { canMeasure: true, canEdit: true }, ["Update result", "Remind me", "More"]],
    ["the owner who is a member", "vikram", { canMeasure: true, canEdit: false }, ["Update result", "Remind me"]],
    ["another leader", "rohan", { canMeasure: true, canEdit: true }, ["Update result", "More"]],
    ["a viewer", "dev", { canMeasure: false, canEdit: false }, []],
    ["an owner without the right", "vikram", { canMeasure: false, canEdit: false }, []],
  ])("%s", async (_who, me, rights, buttons) => {
    env.w = { ...env.w, session: { user: { id: me } } };
    Object.assign(env.detail, rights);
    await open();
    expect(shown()).toEqual(buttons);
    await press("4.8%, Vikram Shah");
    expect(all("Correct this result")).toHaveLength(rights.canMeasure ? 1 : 0);
  });

  it("sets the reminder with only the fields that the server takes", async () => {
    const sent: any[] = [];
    env.save = async (body) => {
      sent.push(body);
      return { id: "g" };
    };
    await open();
    await press("Remind me");
    expect(all("Monday")).toHaveLength(0);
    await press("Remind me to update the result");
    await press("Wednesday");
    await settle(() => host.querySelector<HTMLElement>('[data-testid="reminder-save"]')!.click());
    expect(sent).toEqual([
      {
        expectedVersion: 3, enabled: true, cadence: "weekly", weekday: 3, monthDay: 1, localTime: "09:00",
        reason: "Changed in the app", retryKey: expect.any(String),
      },
    ]);
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Reminder is on", detail: "Every Wednesday at 9:00 am." });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("opens the form for Edit goal", async () => {
    await open();
    await press("More");
    expect(all("Explain this")).toHaveLength(0);
    await settle(() => host.querySelector<HTMLElement>('[data-testid="goal-edit"]')!.click());
    expect(env.router.push).toHaveBeenLastCalledWith({ pathname: "/goals/form", params: { company: "c", id: "g" } });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("explains the numbers only when this server can", async () => {
    env.explain = true;
    Object.assign(env.detail, { canMeasure: false, canEdit: false });
    await open();
    await press("More");
    await settle(() => host.querySelector<HTMLElement>('[data-testid="goal-explain"]')!.click());
    expect(host.textContent).toContain("report_explanation goal_fields goal_measurement");
  });
});

describe("past results", () => {
  it("keeps a corrected result, and compares only results that count", async () => {
    env.measurements = [
      result("m3", 4.8, "2026-12-22T10:00:00Z", { correctsId: "m2", createdAt: "2026-12-23T10:00:00Z" }),
      result("m2", 9, "2026-12-22T10:00:00Z"),
      result("m1", 5.1, "2026-12-01T10:00:00Z"),
    ];
    env.detail.goal.currentMeasurementId = "m3";
    await open();
    expect(host.textContent).toContain("Corrected. Reason of m2");
    await press("4.8%, Vikram Shah");
    expect(dialog()).toContain("Down 0.3 points from 5.1%");
    expect(dialog()).toContain("22 Dec, 3:30 pm");
    await press("Close");
    await press("9%, Vikram Shah");
    expect(dialog()).toContain("A newer entry replaced it.");
    expect(all("Correct this result")).toHaveLength(0);
  });

  it("shows the proof, and says when it changed or is not for this person", async () => {
    env.measurements[0].evidence = [
      { status: "matching", kind: "task_comment", sourceId: "x", parentId: "t9", label: "Comment on Panels" },
      { status: "changed_since_measurement", kind: "report_snapshot", sourceId: "r", parentId: "", label: "Report June" },
      { status: "evidence_unavailable" },
    ];
    await open();
    await press("4.8%, Vikram Shah");
    expect(dialog()).toContain("Report June. Changed later");
    expect(dialog()).toContain("Not available for you");
    await settle(() => all("Open, Proof")[0].click());
    expect(env.router.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { id: "t9", company: "c" } });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows the value from before the results were kept, and older results on demand", async () => {
    Object.assign(env.detail.goal, { legacyObservedCurrent: 7.5, legacyObservedUnit: "%" });
    env.measurements = Array.from({ length: 23 }, (_, at) =>
      result(`r${at}`, 5 + at / 10, new Date(Date.UTC(2026, 11, 22 - at)).toISOString()));
    await open();
    expect(host.textContent).not.toContain("Reason of r22");
    await press("Show older results");
    expect(host.textContent).toContain("Reason of r22");
    expect(host.textContent).toContain("From before we kept results.");
  });
});

describe("states", () => {
  it("shows nothing of a goal that is refused, and closes its open sheet", async () => {
    await open();
    await press("Update result");
    expect(dialog()).toContain("Why did it change?");
    env.read = (path) => {
      if (/goals\/g$/.test(path)) throw new NativeApiError(404, "not_found", "No");
    };
    await readAgain();
    expect(host.textContent).toContain("You cannot open this goal");
    expect(host.textContent).not.toContain("Reduce manufacturing rework");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    env.read = () => {};
    await readAgain();
    expect(host.textContent).toContain("Reduce manufacturing rework");
  });

  it("keeps the page and the typed words while the server is away", async () => {
    await open();
    await press("Update result");
    await write("Why did it change?", "Two panel types were corrected");
    env.read = () => {
      throw new NativeApiError(503, "unavailable", "Later");
    };
    await readAgain();
    expect(host.textContent).toContain("The goal did not load again.");
    expect((all("Why did it change?").at(-1) as HTMLTextAreaElement).value).toBe("Two panel types were corrected");
  });

  it("offers Try again when nothing loaded", async () => {
    env.read = () => {
      throw refusal(0, "network");
    };
    await open();
    expect(host.textContent).toContain("The goal did not load");
    env.read = () => {};
    await press("Try again");
    expect(host.textContent).toContain("Reduce manufacturing rework");
  });

  it("keeps the goal when only the past results are refused", async () => {
    env.read = (path) => {
      if (path.endsWith("/measurements")) throw new NativeApiError(403, "forbidden", "No");
    };
    await open();
    expect(host.textContent).toContain("64% of the way.");
    expect(host.textContent).toContain("The past results are not available for you.");
  });
});

describe("a new result", () => {
  it("shows the new number after saving, and says who can see it", async () => {
    env.save = async (body) => {
      Object.assign(env.detail.goal, { current: body.value, version: 8, currentMeasurementId: "m3" });
      env.measurements = [result("m3", body.value, body.effectiveAt), ...env.measurements];
      return { id: "g" };
    };
    await open();
    await press("Update result");
    await write("New result, percent", "4.2");
    await write("Why did it change?", "Two panel types were corrected");
    await press("Save result");
    expect(env.say).toHaveBeenCalledWith({
      kind: "done", title: "Result saved", detail: "Everyone who may open this goal can see it now.",
    });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).toContain("76% of the way.");
  });

  it("corrects an old result with its exact moment", async () => {
    env.measurements[1].effectiveAt = "2026-12-01T10:00:00.123456Z";
    const sent: any[] = [];
    env.save = async (body) => {
      sent.push(body);
      return { id: "g" };
    };
    await open();
    await press("5.1%, Vikram Shah");
    await press("Correct this result");
    expect((all("New result, percent").at(-1) as HTMLInputElement).value).toBe("5.1");
    await write("New result, percent", "5.4");
    await write("Why did it change?", "One panel was missing");
    await press("Save result");
    expect(sent).toEqual([
      expect.objectContaining({
        expectedVersion: 7, value: 5.4, effectiveAt: "2026-12-01T10:00:00.123456Z", correctsId: "m1", evidence: [],
      }),
    ]);
  });
});
