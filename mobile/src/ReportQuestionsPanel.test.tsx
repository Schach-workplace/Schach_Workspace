// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ReportScreen from "./ReportScreen";
import { NativeApiError } from "./client";
import type {
  ReportQuestionCapabilities,
  ReportQuestionResult,
} from "./reportQuestions";

const fixture = vi.hoisted(() => ({
  request: vi.fn(),
  share: vi.fn(),
  print: vi.fn(),
  confirm: vi.fn(),
  push: vi.fn(),
  workspace: {
    company: "synthetic-company",
    session: { user: { id: "synthetic-user" } },
    foreground: true,
    policyEpoch: 1,
    recordEpoch: 0,
    work: {
      company: { timezone: "UTC" },
      me: { role: "viewer" },
      readBasis: "synthetic-read",
      departments: [
        { id: "alpha", name: "Delivery" },
        { id: "beta", name: "Delivery" },
      ],
      people: [],
    },
  },
}));

vi.mock("./Workspace", () => ({
  useWorkspace: () => fixture.workspace,
  Page: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("./execution", () => ({
  useExecutionRead: (path: string, enabled?: boolean) => ({
    ready: path === "/projects" && enabled !== false,
    data:
      path === "/projects"
        ? { projects: [{ id: "project", name: "Example project" }] }
        : undefined,
  }),
}));
vi.mock("./client", () => ({
  client: {
    generation: 1,
    endpoint: "http://example.invalid",
    requestReportQuestion: fixture.request,
  },
  NativeApiError: class extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));
vi.mock("./confirmAction", () => ({ confirmAction: fixture.confirm }));
vi.mock("expo-print", () => ({ printAsync: fixture.print }));
vi.mock("./shareDocument", () => ({ shareDocument: fixture.share }));
vi.mock("./ExecutionControls", () => ({ ExecutionStatus: () => null }));
vi.mock("./HistoricalReports", () => ({ default: () => null }));
vi.mock("./SavedReports", () => ({ default: () => null }));
vi.mock("./IntelligenceLauncher", () => ({ default: () => null }));
vi.mock("expo-router", () => ({ router: { push: fixture.push } }));
vi.mock("./ReportControls", () => ({
  ReportChoice: ({
    label,
    value,
    options,
    onChange,
  }: {
    label: string;
    value: string;
    options: { id: string; name: string }[];
    onChange: (value: string) => void;
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.name}
        </option>
      ))}
    </select>
  ),
  ReportField: ({ label }: { label: string }) => <input aria-label={label} />,
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({
    title,
    disabled,
    onPress,
  }: {
    title: string;
    disabled: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  TextInput: ({
    value,
    accessibilityLabel,
    onChangeText,
  }: {
    value: string;
    accessibilityLabel: string;
    onChangeText: (text: string) => void;
  }) => (
    <textarea
      value={value}
      aria-label={accessibilityLabel}
      onInput={(event) => onChangeText(event.currentTarget.value)}
    />
  ),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children: ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
  FlatList: () => null,
}));

const capabilities: ReportQuestionCapabilities = {
  enabled: true,
  wordingRouting: true,
  intents: [
    {
      intent: "task_list",
      modes: ["pending", "overdue"],
      filters: ["departmentId", "projectId"],
    },
    { intent: "task_detail" },
    { intent: "project_status" },
    { intent: "period_report", filters: ["departmentId"] },
  ],
};

function report(
  title = "Authorized task",
  nextCursor: string | null = null,
): ReportQuestionResult {
  return {
    intent: "task_list",
    basis: "live",
    asOf: "2026-06-13T13:00:00Z",
    timezone: "UTC",
    metricVersion: 1,
    metrics: { total: 2 },
    tasks: [
      {
        id: "authorized-task",
        code: "TASK-1",
        title,
        status: "blocked",
        priority: "normal",
        owner: { name: "Task owner", state: "active" },
        due: null,
        dueState: "undated",
      },
    ],
    sources: [
      {
        kind: "task",
        id: "authorized-task",
        apiPath: "https://example.invalid/untrusted-source",
      },
    ],
    coverage: {
      scope: "page",
      undatedTasks: 1,
      invalidDeadlines: 0,
      unknownOwners: 0,
      inactiveOwners: 0,
    },
    pagination: { hasMore: !!nextCursor, nextCursor },
  };
}

let node: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  fixture.request
    .mockReset()
    .mockImplementation(async (_company, endpoint) =>
      endpoint.endsWith("/capabilities") ? capabilities : report(),
    );
  fixture.confirm.mockReset().mockResolvedValue(true);
  fixture.workspace.foreground = true;
  fixture.workspace.policyEpoch = 1;
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});

afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
});

function button(label: string) {
  return [...node.querySelectorAll("button")].find(
    (item) =>
      item.getAttribute("aria-label") === label || item.textContent === label,
  );
}

async function press(label: string) {
  const target = button(label);
  expect(target, label).toBeDefined();
  await act(async () => target!.click());
}

async function question(value: string) {
  const input = node.querySelector("textarea")!;
  await act(async () => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function select(label: string, value: string) {
  const control = node.querySelector<HTMLSelectElement>(
    `select[aria-label="${label}"]`,
  )!;
  await act(async () => {
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function render() {
  await act(async () => root.render(<ReportScreen />));
}

function reportReads() {
  return fixture.request.mock.calls.filter(
    ([, endpoint]) => endpoint === "/reports/questions",
  );
}

it("gates the Reports tab and the available filters by the authorized capabilities response", async () => {
  fixture.request.mockResolvedValueOnce({ enabled: false, intents: [] });
  await render();
  expect(button("Ask about tasks")).toBeUndefined();
  fixture.workspace.policyEpoch++;
  await render();
  await press("Ask about tasks");
  expect(node.textContent).toContain("Pending tasks");
  expect(node.textContent).not.toContain("My next actions today");
  expect(node.querySelector('select[aria-label="Owner"]')).toBeNull();
});

it("keeps wording proposals separate from typed report reads and qualifies task links by company", async () => {
  fixture.request.mockImplementation(async (_company, endpoint) => {
    if (endpoint.endsWith("/capabilities")) return capabilities;
    if (endpoint.endsWith("/route"))
      return { selection: "overdue", filters: { ownerId: "injected" } };
    return report();
  });
  await render();
  await press("Ask about tasks");
  await question("Could you pull the late work queue?");
  await press("Suggest report");
  expect(reportReads()).toHaveLength(0);
  await press("Run report");
  expect(reportReads()[0].slice(1, 4)).toEqual([
    "/reports/questions",
    "POST",
    { intent: "task_list", filters: { mode: "overdue" } },
  ]);
  expect(node.textContent).toContain("2 matching tasks");
  await press("Open task TASK-1 · Authorized task");
  expect(fixture.push).toHaveBeenCalledWith({
    pathname: "/task/[id]",
    params: { id: "authorized-task", company: "synthetic-company" },
  });
});

it("requires an explicit department choice when a scoped question matches multiple authorized departments", async () => {
  await render();
  await press("Ask about tasks");
  await question("Which tasks are overdue for Delivery?");
  await press("Suggest report");
  expect(node.textContent).toContain(
    "Choose the department to confirm the scope.",
  );
  expect(button("Run report")?.disabled).toBe(true);
  expect(reportReads()).toHaveLength(0);
  await select("Department", "beta");
  await press("Run report");
  expect(reportReads()[0][3]).toEqual({
    intent: "task_list",
    filters: { mode: "overdue", departmentId: "beta" },
  });
});

it("rechecks the exact page and shares only a reviewed, formula-safe CSV", async () => {
  const title = ' =1+2, "field"';
  fixture.request.mockImplementation(
    async (_company, endpoint, _method, query) => {
      if (endpoint.endsWith("/capabilities")) return capabilities;
      return query.filters.cursor
        ? report(title)
        : report("First page", "synthetic-cursor");
    },
  );
  await render();
  await press("Ask about tasks");
  await press("Run report");
  await press("Next page");
  const query = {
    intent: "task_list",
    filters: { mode: "pending", cursor: "synthetic-cursor" },
  };
  expect(reportReads()[1][3]).toEqual(query);
  fixture.confirm.mockResolvedValueOnce(false);
  await press("Share page CSV");
  expect(reportReads()).toHaveLength(2);
  expect(fixture.share).not.toHaveBeenCalled();
  await press("Share page CSV");
  expect(reportReads()[2][3]).toEqual(query);
  expect(fixture.share).toHaveBeenCalledExactlyOnceWith(
    "report-task-page.csv",
    expect.stringContaining(`"' =1+2, ""field"""`),
    expect.any(Function),
    expect.objectContaining({ mimeType: "text/csv" }),
  );
  expect(fixture.share.mock.calls[0][1]).not.toContain("First page");

  fixture.request.mockResolvedValueOnce(report("Rows changed"));
  await press("Share page CSV");
  expect(node.textContent).toContain("Review the current rows before sharing.");
  expect(fixture.share).toHaveBeenCalledTimes(1);

  fixture.request.mockRejectedValueOnce(
    new NativeApiError(403, "forbidden", "Hidden record"),
  );
  await press("Share page CSV");
  expect(node.textContent).toContain("unavailable in your workspace");
  expect(node.textContent).not.toContain("Rows changed");
  expect(fixture.share).toHaveBeenCalledTimes(1);
});

it("discards an in-flight report when Workspace leaves the foreground", async () => {
  let resolve: (result: ReportQuestionResult) => void = () => {};
  fixture.request.mockImplementation(async (_company, endpoint) => {
    if (endpoint.endsWith("/capabilities")) return capabilities;
    return new Promise<ReportQuestionResult>((done) => {
      resolve = done;
    });
  });
  await render();
  await press("Ask about tasks");
  await press("Run report");
  const signal: AbortSignal = reportReads()[0][4];
  fixture.workspace.foreground = false;
  await render();
  expect(signal.aborted).toBe(true);
  expect(button("Ask about tasks")).toBeUndefined();
  fixture.workspace.foreground = true;
  await render();
  await act(async () => resolve(report("Old scope data")));
  expect(node.textContent).not.toContain("Old scope data");
  expect(button("Share page CSV")).toBeUndefined();
});


it("prints only the reviewed, escaped report page after rechecking access", async () => {
  const result = report("Review <script> & notes");
  fixture.request.mockImplementation(async (_company, endpoint) =>
    endpoint.endsWith("/capabilities") ? capabilities : result,
  );
  await render();
  await press("Ask about tasks");
  await press("Run report");
  fixture.confirm.mockResolvedValueOnce(false);
  await press("Print report page");
  expect(fixture.print).not.toHaveBeenCalled();
  fixture.request.mockResolvedValueOnce({ ...result, asOf: "2026-06-13T13:03:00Z" });
  await act(async () => { await press("Print report page"); await vi.dynamicImportSettled(); });
  expect(fixture.print).toHaveBeenCalledTimes(1);
  const { html } = fixture.print.mock.calls[0][0];
  expect(html).toContain("Review &lt;script&gt; &amp; notes");
  expect(html).not.toContain("untrusted-source");
  fixture.request.mockResolvedValueOnce(report("Changed"));
  await press("Print report page");
  expect(fixture.print).toHaveBeenCalledTimes(1);
  expect(node.textContent).toContain("before printing");
});
