// @vitest-environment happy-dom
// U-KPI-05: simple words for the 12 questions and every error; print and share use what is on the screen. Holds the
// cases of src/ReportQuestionsPanel.test.tsx.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import {
  questionOptions,
  type ReportQuestionCapabilities,
  type ReportQuestionResult,
} from "../../reportQuestions";
import { answerSentence, findQuestion, QUESTION_WORDS, questionErrorText } from "./questionWords";
import { ReportQuestionsScreen } from "./ReportQuestionsScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  ask: {} as any,
  seen: [] as any[],
  request: vi.fn(),
  push: vi.fn(),
  dismissTo: vi.fn(),
  say: vi.fn(),
  share: vi.fn(),
  print: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: { push: env.push, dismissTo: env.dismissTo } }));
vi.mock("../../client", () => ({
  client: { generation: 1, requestReportQuestion: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../execution", () => ({
  useExecutionRead: () => ({ ready: true, data: { projects: [{ id: "p1", name: "Phoenix" }] } }),
}));
vi.mock("../../ramInput", () => ({ useRamInput: () => [env.seen, () => {}] }));
vi.mock("../../shareDocument", () => ({ shareDocument: env.share }));
vi.mock("../../reportPrinter", () => ({ printPage: env.print }));
vi.mock("../../useReportQuestionCapabilities", () => ({ useReportQuestionCapabilities: () => env.ask }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ actions = [], onBack, children }: any) =>
    createElement(
      "main",
      {},
      onBack ? createElement("button", { "aria-label": "Back", onClick: onBack }) : null,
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

const capabilities: ReportQuestionCapabilities = {
  enabled: true,
  wordingRouting: true,
  intents: [
    { intent: "task_list", modes: ["pending", "overdue"], filters: ["departmentId", "projectId"] },
    { intent: "task_detail" },
    { intent: "project_status" },
    { intent: "period_report", filters: ["departmentId"] },
  ],
};
function report(title = "Pour the slab", nextCursor: string | null = null, id = "t1"): ReportQuestionResult {
  return {
    intent: "task_list",
    basis: "live",
    asOf: "2026-12-23T12:00:00Z",
    timezone: "Asia/Kolkata",
    metricVersion: 1,
    metrics: { total: 2 },
    tasks: [
      {
        id,
        code: "TASK-1",
        title,
        status: "todo",
        priority: "normal",
        owner: { name: "Aditi Rao", state: "active" },
        due: null,
        dueState: "undated",
      },
    ],
    sources: [{ kind: "task", id, apiPath: "https://example.invalid/untrusted-source" }],
    coverage: { scope: "page", undatedTasks: 1, invalidDeadlines: 0, unknownOwners: 0, inactiveOwners: 0 },
    pagination: { hasMore: !!nextCursor, nextCursor },
  };
}

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  vi.resetAllMocks();
  env.request.mockImplementation(async () => report());
  env.seen = [];
  env.ask = { capabilities, scope: "s1", loading: false, error: "", retry: vi.fn() };
  env.w = {
    company: "c",
    foreground: true,
    recordEpoch: 1,
    session: { user: { id: "me" } },
    work: {
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [{ id: "me", name: "Rohan Mehta" }],
      departments: [
        { id: "alpha", name: "Delivery" },
        { id: "beta", name: "Delivery" },
      ],
    },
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

const show = () =>
  act(async () => {
    root.render(<ReportQuestionsScreen />);
    await vi.advanceTimersByTimeAsync(0);
  });
const labelled = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label],button,[role=button]")].filter(
    (one) => (one.getAttribute("aria-label") ?? one.textContent) === label,
  );
const press = (label: string, at = -1) =>
  act(async () => {
    const button = labelled(label).at(at);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(0);
  });
const write = (id: string, value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const reads = () => env.request.mock.calls.filter(([, path]) => path === "/reports/questions");

describe("words", () => {
  it("has one simple question for each of the 12, and understands it when it is written", () => {
    expect(Object.keys(QUESTION_WORDS)).toHaveLength(12);
    for (const { value, label } of questionOptions) {
      expect(QUESTION_WORDS[value]).toMatch(/^[A-Z][^_]+\?$/);
      expect(QUESTION_WORDS[value]).not.toBe(label);
      expect(findQuestion(` ${QUESTION_WORDS[value].toUpperCase()} `)).toEqual({ selection: value });
    }
  });

  it.each([
    [{ status: 0, code: "network" }, "No internet, or the server did not answer. Try again."],
    [new Error("Server words"), "We could not get the answer. Try again."],
    [{ status: 401 }, "This is not available any more."],
    [{ status: 403 }, "This is not available any more."],
    [{ status: 404 }, "This is not available any more."],
    [{ status: 409, code: "access_changed" }, "This is not available any more."],
    [{ status: 409, code: "cursor" }, "The list has changed. Ask again to see it from the start."],
    [{ status: 400, code: "range_too_large" }, "This takes too long. Choose a person, a project or a shorter time."],
    [{ status: 429 }, "You asked a lot in a short time. Try again later."],
    [{ status: 400, message: "Server words" }, "We did not understand this. Check what you chose, then try again."],
    [{ status: 503, message: "Server words" }, "We could not get the answer. Try again in a moment."],
  ])("%o", (error, words) => expect(questionErrorText(error)).toBe(words));

  it("says that there is nothing, instead of a zero", () => {
    const none = { ...report(), tasks: [], metrics: { total: 0 } };
    expect(answerSentence("overdue", none)).toBe("Nothing is late.");
    expect(answerSentence("overdue", { ...none, metrics: { total: 1 } })).toBe("1 task is late.");
  });
});

describe("asking", () => {
  it("shows only the questions of the server, and says when they are switched off", async () => {
    await show();
    expect(host.textContent).toContain("What is late?");
    expect(host.textContent).not.toContain("What should I do today?");
    env.ask = { ...env.ask, capabilities: { enabled: false, intents: [] } };
    await show();
    expect(host.textContent).toContain("This is switched off");
    await press("See reports");
    expect(env.dismissTo).toHaveBeenCalledWith({ pathname: "/reports", params: { company: "c" } });
  });

  it("finds the question behind own words, but asks only after Show answer, and opens the task", async () => {
    env.request.mockImplementation(async (_company, path) =>
      path.endsWith("/route") ? { selection: "overdue", filters: { ownerId: "injected" } } : report(),
    );
    await show();
    await write("report-question-words", "Could you pull the late work queue?");
    await press("Find a question");
    expect(reads()).toHaveLength(0);
    await press("Show answer");
    expect(reads()[0].slice(0, 4)).toEqual([
      "c",
      "/reports/questions",
      "POST",
      { intent: "task_list", filters: { mode: "overdue" } },
    ]);
    expect(host.textContent).toContain("2 tasks are late.");
    await press("Pour the slab, To do, No date, Aditi Rao");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "t1", company: "c" } });
  });

  it("wants a department when two have the same name", async () => {
    await show();
    await write("report-question-words", "Which tasks are overdue for Delivery?");
    await press("Find a question");
    expect(host.textContent).toContain("Choose the department.");
    await press("Show answer");
    expect(reads()).toHaveLength(0);
    await press(labelledStart("Department"));
    await press("Delivery");
    await press("Show answer");
    expect(reads()[0][3]).toEqual({ intent: "task_list", filters: { mode: "overdue", departmentId: "beta" } });
  });

  it("says what is missing, and that it did not understand", async () => {
    env.request.mockResolvedValue({});
    await show();
    await press("Find a question");
    expect(host.textContent).toContain("Write a question first.");
    await write("report-question-words", "Hello");
    await press("Find a question");
    expect(host.textContent).toContain("We did not understand.");
    await press(QUESTION_WORDS.task_detail);
    await press("Show answer");
    expect(host.textContent).toContain("Write the code or the name of the task.");
    await press("Other question");
    expect(host.textContent).toContain("What is late?");
    expect(reads()).toHaveLength(0);
  });

  it("offers only copies that were opened on this phone", async () => {
    await show();
    await press(QUESTION_WORDS.historical);
    expect(host.textContent).toContain("Open a fixed copy of a report first.");
    expect(labelled("Show answer")).toHaveLength(0);
  });

  it("drops an answer that comes after the app was left", async () => {
    let finish: (result: ReportQuestionResult) => void = () => {};
    env.request.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    await show();
    await press(QUESTION_WORDS.overdue);
    await press("Show answer");
    const signal = reads()[0][4] as AbortSignal;
    env.w = { ...env.w, foreground: false };
    env.ask = { ...env.ask, capabilities: undefined, scope: "s2" };
    await show();
    expect(signal.aborted).toBe(true);
    env.w = { ...env.w, foreground: true };
    env.ask = { ...env.ask, capabilities, scope: "s1" };
    await show();
    await act(async () => finish(report("Old scope data")));
    expect(host.textContent).not.toContain("Old scope data");
    expect(labelled("Share the answer")).toHaveLength(0);
    expect(labelled("Show answer")).toHaveLength(1); // the question is still there
  });

  it("shows one sentence for a refusal, not the words of the server", async () => {
    env.request.mockRejectedValue(new NativeApiError(403, "forbidden", "Hidden record"));
    await show();
    await press(QUESTION_WORDS.overdue);
    await press("Show answer");
    expect(host.textContent).toContain("This is not available any more.");
    expect(host.textContent).not.toContain("Hidden record");
  });
});

describe("print and share", () => {
  const TABLE = "Share as table, A CSV file with one line for each task";
  const PRINT = "Print, The answer on paper";
  async function askLate() {
    await show();
    await press(QUESTION_WORDS.overdue);
    await press("Show answer");
  }

  it("shares all rows of the screen after reading them again, and no formulas", async () => {
    const title = ' =1+2, "field"';
    env.request.mockImplementation(async (_company, _path, _method, query) =>
      query.filters.cursor ? report(title, null, "t2") : report("First page", "next"),
    );
    await askLate();
    await press("Show more tasks");
    expect(reads()[1][3]).toEqual({ intent: "task_list", filters: { mode: "overdue", cursor: "next" } });
    await press("Share the answer");
    await press(TABLE);
    expect(env.share).not.toHaveBeenCalled();
    await press("Share");
    expect(reads()).toHaveLength(4);
    expect(env.share).toHaveBeenCalledExactlyOnceWith(
      "workspace-tasks.csv",
      expect.stringContaining(`"' =1+2, ""field"""`),
      expect.any(Function),
      expect.objectContaining({ mimeType: "text/csv" }),
    );
    expect(env.share.mock.calls[0][1]).toContain("First page");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shares nothing when the rows changed or the access is gone", async () => {
    await askLate();
    env.request.mockResolvedValueOnce(report("Rows changed"));
    await press("Share the answer");
    await press(TABLE);
    await press("Share");
    expect(host.textContent).toContain("The answer has changed.");
    expect(host.textContent).toContain("Rows changed");
    env.request.mockRejectedValueOnce(new NativeApiError(403, "forbidden", "Hidden record"));
    await press("Share the answer");
    await press(TABLE);
    await press("Share");
    expect(host.textContent).toContain("This is not available any more.");
    expect(host.textContent).not.toContain("Rows changed");
    expect(env.share).not.toHaveBeenCalled();
  });

  it("prints what is on the screen after a new check, also with a later time of the answer", async () => {
    env.request.mockResolvedValue(report("Review <script> & notes"));
    await askLate();
    env.request.mockResolvedValueOnce({ ...report("Review <script> & notes"), asOf: "2026-12-23T12:03:00Z" });
    await press("Share the answer");
    await press(PRINT);
    expect(env.print).not.toHaveBeenCalled();
    await press("Print");
    expect(env.print).toHaveBeenCalledTimes(1);
    const [html] = env.print.mock.calls[0];
    expect(html).toContain("Review &lt;script&gt; &amp; notes");
    expect(html).not.toContain("untrusted-source");
    env.request.mockResolvedValueOnce(report("Changed"));
    await press("Share the answer");
    await press(PRINT);
    await press("Print");
    expect(env.print).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("The answer has changed.");
  });
});

/** The whole spoken text of the field that starts with this word. */
function labelledStart(start: string): string {
  const found = [...host.querySelectorAll("[aria-label]")]
    .map((one) => one.getAttribute("aria-label")!)
    .find((label) => label.startsWith(`${start},`) || label.startsWith(`${start} `));
  if (!found) throw new Error(`No field ${start} in ${host.innerHTML}`);
  return found;
}
