import { clearAllBusinessAttempts } from "../../shared/business/attempts";
// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WorkScreen from "./WorkScreen";
import TaskDetailScreen from "./TaskDetailScreen";
import { clearAllDrafts } from "./conversationDrafts";
const confirmRemove = vi.hoisted(() => vi.fn());
vi.mock("./confirmAction", () => ({ confirmAction: confirmRemove }));
const unsaved = vi.hoisted(() => ({ typed: vi.fn(), sent: vi.fn() }));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    unsaved.typed(typed);
    return unsaved.sent;
  },
}));
vi.mock("./ExecutionControls", () => ({
  NativeTemplates: () => null,
  NativeImpact: () => null,
  NativeSchedule: () => null,
}));
vi.mock("./TaskCsv", () => ({
  default: ({
    tasks,
    onClose,
  }: {
    tasks: { title: string }[];
    onClose: () => void;
  }) =>
    createElement(
      "section",
      { "aria-label": "Tasks CSV" },
      `CSV for ${tasks.map((t) => t.title).join("|")}`,
      createElement("button", { onClick: onClose }, "Close CSV"),
    ),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({
  router: { push: vi.fn(), back: vi.fn(), canGoBack: vi.fn(), replace: vi.fn() },
}));
vi.mock("@react-native-community/datetimepicker", () => ({
  default: () => null,
}));
const state = vi.hoisted(() => ({ w: {} as any, request: vi.fn() }));
vi.mock("./client", () => ({ client: { request: state.request } }));
vi.mock("./CaptureControl", () => ({ default: () => null }));
vi.mock("./Media", () => ({ default: { downloadPath: vi.fn() } }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => state.w,
  styles: {},
  Page: ({ children, showsHorizontalScrollIndicator, showsVerticalScrollIndicator }: any) =>
    createElement("div", { "data-indicators": `${showsHorizontalScrollIndicator},${showsVerticalScrollIndicator}` }, children),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({
    title,
    onPress,
    disabled,
    accessibilityLabel,
    expanded,
  }: {
    title: string;
    onPress: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    expanded?: boolean;
  }) => createElement("button", {
    onClick: onPress, disabled, "aria-label": accessibilityLabel, "aria-expanded": expanded,
  }, title),
  Sheet: ({
    title,
    children,
    footer,
    onClose,
  }: {
    title: string;
    children: ReactNode;
    footer?: ReactNode;
    onClose: () => void;
  }) =>
    createElement(
      "section",
      { "aria-label": title },
      createElement("button", { onClick: onClose }, "Close"),
      children,
      footer,
    ),
}));
vi.mock("react-native", () => ({
  ScrollView: ({ children }: any) => createElement("div", {}, children),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityState,
    accessibilityValue,
    accessibilityRole,
    disabled,
  }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        role: accessibilityRole,
        disabled,
        "aria-label": accessibilityLabel,
        "aria-pressed": accessibilityState?.selected,
        "aria-checked": accessibilityState?.checked,
        "aria-expanded": accessibilityState?.expanded,
        "data-count": accessibilityValue?.text,
      },
      children,
    ),
  FlatList: ({
    data,
    renderItem,
    refreshControl,
    ListHeaderComponent,
    ListEmptyComponent,
    showsHorizontalScrollIndicator,
    showsVerticalScrollIndicator,
  }: any) =>
    createElement(
      "div",
      { "data-indicators": `${showsHorizontalScrollIndicator},${showsVerticalScrollIndicator}` },
      refreshControl,
      ListHeaderComponent,
      !data.length && ListEmptyComponent,
      ...data.map((item: any, index: number) => renderItem({ item, index })),
    ),
  RefreshControl: ({ onRefresh, refreshing }: any) =>
    createElement(
      "button",
      { onClick: onRefresh, "data-refreshing": String(refreshing) },
      "Pull to refresh",
    ),
  Platform: { OS: "android" },
  useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
  StyleSheet: { create: (x: unknown) => x },
  View: ({ children, testID, accessibilityLabel }: any) =>
    createElement("div", { "data-testid": testID, "aria-label": accessibilityLabel }, children),
  Text: ({
    children,
    accessibilityRole,
  }: {
    children: ReactNode;
    accessibilityRole?: string;
  }) => createElement("span", { role: accessibilityRole }, children),
  TextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
    editable,
  }: {
    value: string;
    onChangeText: (text: string) => void;
    accessibilityLabel: string;
    editable?: boolean;
  }) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      readOnly: editable === false,
      onChange: (e: any) => onChangeText(e.target.value),
    }),
}));
let root: Root, container: HTMLDivElement;
const click = async (title: string) =>
  act(async () =>
    Array.from(container.querySelectorAll("button"))
      .find(
        (b) =>
          b.textContent === title || b.getAttribute("aria-label") === title,
      )!
      .click(),
  );
const fill = async (label: string, value: string) =>
  act(async () => {
    const input = container.querySelector(`input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-10T20:00:00Z"));
  state.request.mockReset();
  state.request.mockImplementation(async (path: string) =>
    path.includes("/tasks/")
      ? { task: state.w.work.tasks[0] }
      : { id: "new-task" },
  );
  state.w = {
    company: "company",
    foreground: true,
    policyEpoch: 0,
    session: { user: { id: "me" } },
    setError: vi.fn(),
    refresh: vi.fn(async () => {}),
    work: {
      me: { id: "me", role: "member", departmentId: "d" },
      company: { id: "company", timezone: "Asia/Kolkata" },
      people: [
        { id: "me", name: "Current member", role: "member", active: true },
        { id: "reviewer", name: "Reviewer", role: "head", active: true },
      ],
      tasks: [
        {
          id: "open",
          title: "Prepare handover",
          status: "todo",
          version: 1,
          attachments: [],
          description: "",
          ownerId: "me",
          createdBy: "me",
          requiresApproval: false,
          dueDate: "2026-10-12",
        },
        {
          id: "done",
          title: "Finished work",
          status: "done",
          version: 1,
          attachments: [],
          dueDate: "2026-10-10",
        },
      ],
    },
  };
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  clearAllDrafts();
  clearAllBusinessAttempts();
});
const chooseTimedDeadline = async () => {
  await click("Deadline type: All day");
  await click("At a specific time");
};

it.each([403, 404])("drops an open task and the text typed about it when the next read is refused (%i)", async (status) => {
  const title = () => container.querySelector<HTMLInputElement>('input[aria-label="Task title"]');
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  await fill("Task title", "Typed about the task");
  state.request.mockRejectedValue(Object.assign(new Error("Server answer"), { status }));
  state.w = { ...state.w, recordEpoch: 1 };
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  expect(container.textContent).not.toContain("Prepare handover");
  expect(title()).toBeNull();
  expect(container.textContent).toContain("This is not available any more.");
  state.request.mockResolvedValue({ task: state.w.work.tasks[0] });
  await click("Check task access again");
  expect(container.textContent).not.toContain("This is not available any more.");
  expect(title()?.value).toBe("Prepare handover");
});
it("says when a task change is typed and when it was saved", async () => {
  unsaved.typed.mockClear();
  unsaved.sent.mockClear();
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  expect(unsaved.typed).not.toHaveBeenCalledWith(true);
  await fill("Task title", "Prepare the handover");
  expect(unsaved.typed).toHaveBeenCalledWith(true);
  expect(unsaved.sent).not.toHaveBeenCalled();
  await click("Save changes");
  expect(unsaved.sent).toHaveBeenCalledOnce();
});
it("says when a new task is typed, not when its form only opened, and when it was created", async () => {
  unsaved.typed.mockClear();
  unsaved.sent.mockClear();
  await act(async () => root.render(<WorkScreen />));
  await click("New task");
  expect(unsaved.typed).not.toHaveBeenCalledWith(true);
  await fill("Task title · Required", "Phone commitment");
  expect(unsaved.typed).toHaveBeenLastCalledWith(true);
  await click("Today");
  await click("Create task");
  expect(unsaved.sent).toHaveBeenCalledOnce();
  expect(unsaved.typed).toHaveBeenLastCalledWith(false);
});
it("closes the move sheet of a task that left the list", async () => {
  await act(async () => root.render(<WorkScreen />));
  await click("Work tools");
  await click("Board");
  await click("Move Prepare handover");
  expect(container.querySelector('section[aria-label="Move task"]')).not.toBeNull();
  state.w = { ...state.w, work: { ...state.w.work, tasks: state.w.work.tasks.slice(1) } };
  await act(async () => root.render(<WorkScreen />));
  expect(container.querySelector('section[aria-label="Move task"]')).toBeNull();
  expect(container.textContent).not.toContain("Prepare handover");
});

it("leaves task navigation to the native stack", async () => {
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  expect(container.textContent).toContain("Prepare handover");
  expect([...container.querySelectorAll("button")].some((button) => /^(?:‹ )?Back\b/i.test(button.textContent ?? ""))).toBe(false);
});
it("shows assigned task details read-only and lets the assignee save progress", async () => {
  state.w.work.tasks[0].createdBy = "reviewer";
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  for (const label of ["Task title", "Outcome and context"]) {
    expect(container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)?.readOnly).toBe(true);
  }
  await click("Edit progress and priority");
  await fill("Progress estimate", "45");
  await click("Save changes");
  expect(state.request).toHaveBeenCalledWith("/companies/company/tasks/open", "PATCH", {
    version: 1, progress: 45,
  });
});
it("shows 50% progress after checking two of four items and saves the checklist", async () => {
  const task = state.w.work.tasks[0];
  task.checklist = [1, 2, 3, 4].map((index) => ({
    id: `check-${index}`, text: `Check ${index}`, done: false,
  }));
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  await click("Edit status and priority");
  expect(container.querySelector('input[aria-label="Progress estimate"]')).toBeNull();
  await click("Check 1");
  await click("Check 2");
  expect(container.querySelector('[aria-label="Checklist progress, 50 percent"]')).not.toBeNull();
  expect(container.textContent).toContain("2/4 complete · 50%");
  await click("Save changes");
  expect(state.request).toHaveBeenCalledWith("/companies/company/tasks/open", "PATCH", {
    version: 1,
    checklist: task.checklist.map((item: { id: string }, index: number) => ({
      ...item, done: index < 2,
    })),
  });
});
it("renames a checked item and asks before removing it, preserving identity and byte limits", async () => {
  const task = state.w.work.tasks[0];
  task.checklist = [{ id: "kept", text: "Done", done: true }, { id: "removed", text: "Remove me", done: false }];
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  await click("Edit checklist items");
  confirmRemove.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await click("Remove Done");
  await click("Remove Remove me");
  expect(confirmRemove).toHaveBeenCalledTimes(2);
  await fill("Acceptance criterion 1", "क".repeat(167));
  await click("Save changes");
  expect(container.textContent).toContain("500 UTF-8 bytes");
  await fill("Acceptance criterion 1", "Renamed");
  await fill("New acceptance criterion", "क".repeat(167));
  await click("Add criterion");
  await click("Save changes");
  expect(state.request.mock.calls.some(([, method]) => method === "PATCH")).toBe(false);
  await fill("New acceptance criterion", "");
  await click("Save changes");
  expect(state.request).toHaveBeenCalledWith("/companies/company/tasks/open", "PATCH", {
    version: 1, checklist: [{ id: "kept", text: "Renamed", done: true }],
  });
});

it("validates Unicode and pending checks before creation and announces the same progress as details", async () => {
  await act(async () => root.render(<WorkScreen />));
  await click("New task");
  await click("Today");
  await fill("Task title · Required", "क".repeat(241));
  expect(container.textContent).toContain("240 characters");
  const title = "क".repeat(81) + "😀".repeat(159);
  await fill("Task title · Required", title);
  await click("Outcome & checklist");
  await fill("Outcome & context", "a".repeat(20001));
  expect(container.textContent).toContain("exceeds the 20,000 UTF-8 byte limit");
  const description = "a".repeat(20000);
  await fill("Outcome & context", description);
  await fill("Estimated effort", "");
  for (const index of [1, 2, 3, 4]) {
    await fill("New checklist item", "Check " + index);
    await click("Create task");
    expect(state.request).not.toHaveBeenCalled();
    await click("Add");
  }
  await click("Check 1");
  await click("Check 2");
  expect(container.textContent).toContain("2/4 complete · 50%");
  await click("Create task");
  expect(state.request).toHaveBeenCalledWith("/companies/company/tasks", "POST",
    expect.objectContaining({ title, description, estimatedHours: 0, checklist: expect.any(Array) }));
});

it("accepts decimal commas on edit, deduplicates tags and enforces byte and count limits", async () => {
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  await click("Edit progress and priority");
  await fill("Estimated effort", "2,5");
  await click("Edit ownership and repeat settings");
  await fill("Task tags", "क".repeat(21));
  expect(container.textContent).toContain("60 UTF-8 bytes");
  const tags = ["क".repeat(20), ...Array.from({ length: 29 }, (_, i) => "qa" + i)];
  await fill("Task tags", [...tags, "extra"].join(", "));
  await click("Save changes");
  expect(state.request.mock.calls.some(([, method]) => method === "PATCH")).toBe(false);
  await fill("Task tags", [...tags, "qa0"].join(", "));
  await click("Save changes");
  expect(state.request).toHaveBeenCalledWith("/companies/company/tasks/open", "PATCH", {
    version: 1, estimatedHours: 2.5, tags,
  });
});

it("only opens the requested task form in the current writable company", async () => {
  const handled = vi.fn();
  const request = (company: string) => (
    <WorkScreen taskComposerRequest={{ company, onHandled: handled }} />
  );
  await act(async () => root.render(request("another-company")));
  expect(container.querySelector('input[aria-label="Task title · Required"]')).toBeNull();
  expect(handled).toHaveBeenCalledOnce();
  await act(async () => root.render(<WorkScreen />));
  await act(async () => root.render(request("company")));
  expect(container.querySelector('input[aria-label="Task title · Required"]')).toBeTruthy();
  expect(state.request).not.toHaveBeenCalledWith(
    expect.anything(),
    "POST",
    expect.anything(),
  );
  state.w.work.me.role = "viewer";
  await act(async () => root.render(request("company")));
  expect(container.querySelector('input[aria-label="Task title · Required"]')).toBeNull();
});
it("keeps creation out of the list and supports search/status filters", async () => {
  await act(async () => root.render(createElement(WorkScreen)));
  expect(container.querySelector('input[aria-label="Task title · Required"]')).toBeNull();
  await click("Open");
  expect(container.textContent).not.toContain("Finished work");
  await fill("Search tasks", "unrelated");
  expect(container.textContent).not.toContain("Prepare handover");
});

it("sorts matching tasks by the same priority order as the website", async () => {
  state.w.work.tasks[0].priority = "high";
  state.w.work.tasks[1].priority = "low";
  await act(async () => root.render(<WorkScreen />));
  expect(container.textContent!.indexOf("Finished work"))
    .toBeLessThan(container.textContent!.indexOf("Prepare handover"));
  await click("Filters");
  await click("Priority");
  expect(container.textContent!.indexOf("Prepare handover"))
    .toBeLessThan(container.textContent!.indexOf("Finished work"));
});

it("shows the selected board lane and moves a writable task with its version", async () => {
  await act(async () => root.render(<WorkScreen />));
  await click("Work tools");
  await click("Board");
  expect(container.textContent).toContain("Prepare handover");
  expect(container.textContent).not.toContain("Finished work");
  await click("Move Prepare handover");
  await click("In progress");
  expect(state.request).toHaveBeenCalledWith("/companies/company/tasks/open", "PATCH", {
    status: "in_progress", version: 1,
  });
  expect(state.w.refresh).toHaveBeenCalledWith("tasks");
});

it("patches reviewed ownership, recurrence and tags using the task's existing version", async () => {
  state.w.work.me.role = "founder";
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  await click("Edit ownership and repeat settings");
  await click("Accountable owner: Current member");
  await click("Reviewer");
  await click("Repeat: Does not repeat");
  await click("Weekly");
  await fill("Task tags", "planning, follow-up");
  await click("Save changes");
  expect(state.request).toHaveBeenCalledWith("/companies/company/tasks/open", "PATCH", {
    ownerId: "reviewer", recurrence: "weekly", tags: ["planning", "follow-up"], version: 1,
  });
});

it("loads and prefills the current company's project before opening the task composer", async () => {
  state.w.work.projects = [{ id: "p1", name: "Project one" }];
  state.request.mockResolvedValue({
    project: { id: "p1", taskOwnerPolicy: "actor", defaultRequiresApproval: false },
  });
  const handled = vi.fn();
  await act(async () => root.render(
    <WorkScreen taskComposerRequest={{ company: "company", project: "p1", onHandled: handled }} />,
  ));
  expect(handled).toHaveBeenCalledOnce();
  expect(state.request).toHaveBeenCalledWith("/companies/company/projects/p1");
  expect(container.querySelector('input[aria-label="Task title · Required"]')).toBeTruthy();
  expect(container.textContent).toContain("Project one");
});

it("shows owned and reviewed tasks in My work and other visible tasks in All tasks", async () => {
  state.w.work.tasks.push({
    ...state.w.work.tasks[0],
    id: "review",
    title: "Review another member's handover",
    ownerId: "reviewer",
    reviewerId: "me",
    status: "in_review",
  });
  await act(async () => root.render(<WorkScreen personal />));
  expect(container.textContent).toContain("Prepare handover");
  expect(container.textContent).toContain("Review another member's handover");
  expect(container.textContent).not.toContain("Finished work");
  await act(async () => root.render(<WorkScreen />));
  expect(container.textContent).toContain("Finished work");
});

it("keeps the task draft when switching between Details and Activity", async () => {
  const task = state.w.work.tasks[0];
  task.comments = [{ id: "note", body: "Reviewed by another member" }];
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  await fill("Task title", "Draft title");
  await click("Activity · 1");
  expect(container.textContent).toContain("Reviewed by another member");
  expect(container.querySelector('[aria-label="Task title"]')).toBeNull();
  await click("Details");
  expect((container.querySelector('[aria-label="Task title"]') as HTMLInputElement).value)
    .toBe("Draft title");
  expect(state.request.mock.calls.every(([, method]) => !method || method === "GET")).toBe(true);
});
it("opens Tasks CSV with the currently shown tasks for every role", async () => {
  state.w.work.me.role = "viewer";
  await act(async () => root.render(createElement(WorkScreen)));
  expect(container.textContent).not.toContain("New task");
  await click("Open");
  await click("Work tools");
  await click("Tasks CSV");
  expect(
    container.querySelector('section[aria-label="Tasks CSV"]')!.textContent,
  ).toContain("CSV for Prepare handover");
  expect(container.textContent).not.toContain("Finished work");
  await click("Close CSV");
  expect(container.querySelector('section[aria-label="Tasks CSV"]')).toBeNull();
});
it("creates with a company-time shortcut and human local time", async () => {
  await act(async () => root.render(createElement(WorkScreen)));
  await click("New task");
  await fill("Task title · Required", "Phone commitment");
  await click("Outcome & checklist");
  await fill("Outcome & context", "Verify the supplier totals and record the checks.");
  await click("Tomorrow");
  expect(container.querySelector('input[aria-label="Commitment time · Required"]')).toBeNull();
  await chooseTimedDeadline();
  await click("Enter commitment time manually");
  await fill("Commitment time · Required", "16:00");
  await click("Create task");
  expect(state.request.mock.calls[0][1]).toBe("POST");
  expect(state.request.mock.calls[0][2]).toMatchObject({
    title: "Phone commitment",
    description: "Verify the supplier totals and record the checks.",
    dueDate: "2026-10-12",
    dueAt: "2026-10-12T10:30:00.000Z",
    dueTimezone: "Asia/Kolkata",
    ownerId: "me",
  });
});
it("marks mandatory time, offset and reviewer fields and preserves the chosen repeated hour", async () => {
  state.w.work.company.timezone = "America/New_York";
  await act(async () => root.render(<WorkScreen />));
  await click("New task");
  await fill("Task title · Required", "Check repeated time");
  await click("Enter deadline manually");
  await fill("Deadline · Required", "2026-11-01");
  await chooseTimedDeadline();
  await click("Enter commitment time manually");
  await fill("Commitment time · Required", "01:30");
  expect(container.textContent).toContain("Commitment timezone · Required");
  await click("Create task");
  expect(state.request).not.toHaveBeenCalled();
  await click("Repeated time · Choose offset · Required: Choose an option");
  const options = [...container.querySelectorAll("button")]
    .filter((button) => /1:30.*GMT/.test(button.getAttribute("aria-label") ?? ""));
  expect(options).toHaveLength(2);
  await act(async () => options[1].click());
  expect(container.textContent).toContain("GMT-5");
  await click("Require independent approval before completion");
  expect(container.querySelector('[aria-label="Reviewer · Required: No reviewer"]')).toBeTruthy();
  await click("Require independent approval before completion");
  expect(container.querySelector('[aria-label="Reviewer: No reviewer"]')).toBeTruthy();
  await click("Create task");
  expect(state.request).toHaveBeenCalledWith("/companies/company/tasks", "POST",
    expect.objectContaining({ dueAt: "2026-11-01T06:30:00.000Z" }));
});
it("shows why creation is blocked and applies project review defaults", async () => {
  state.w.work.me.role = "founder";
  state.w.work.projects = [{ id: "qa-project", name: "Fixture project" }];
  state.request.mockResolvedValueOnce({
    project: {
      id: "qa-project",
      taskOwnerPolicy: "fixed",
      defaultTaskOwnerId: "reviewer",
      defaultReviewerId: "me",
      defaultRequiresApproval: true,
    },
  });
  await act(async () => root.render(<WorkScreen />));
  await click("New task");
  await click("Create task");
  expect(state.request).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Enter a task title to continue.");
  await fill("Task title · Required", "Review the test invoice");
  await click("Today");
  await click("Require independent approval before completion");
  await click("Create task");
  expect(state.request).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Choose a reviewer other than the owner.");
  await click("Project: No project");
  const form = container.querySelector('section[aria-label="New task"]');
  expect(form?.querySelector('[aria-label="Project: No project"][aria-expanded="true"]')).toBeTruthy();
  expect(form?.querySelector('[data-testid="task-dropdown-project"] [aria-label="Fixture project"]')).toBeTruthy();
  expect(container.querySelector('section[aria-label="Project"]')).toBeNull();
  await click("Fixture project");
  expect(form?.querySelector('[data-testid="task-dropdown-project"]')).toBeNull();
  expect(container.querySelector('[aria-label="Accountable owner · Required: Reviewer"]')).toBeTruthy();
  expect(container.querySelector('[aria-label="Reviewer · Required: Current member"]')).toBeTruthy();
  await click("Create task");
  expect(state.request.mock.calls.find(([, method]) => method === "POST")?.[2]).toMatchObject({
    projectId: "qa-project",
    ownerId: "reviewer",
    reviewerId: "me",
    requiresApproval: true,
  });
});
it("restores assignments when clearing projects and keeps the explicitly selected department", async () => {
  const work = state.w.work;
  work.me.role = "founder";
  work.people[0].departmentId = "d";
  work.people[1].departmentId = "qa";
  work.departments = [{ id: "d", name: "Design" }, { id: "qa", name: "Quality" }, { id: "ops", name: "Operations" }];
  work.projects = [{ id: "p1", name: "Delivery" }, { id: "p2", name: "Research" }];
  const fixed = {
    id: "p1", taskOwnerPolicy: "fixed", defaultTaskOwnerId: "reviewer",
    defaultReviewerId: "me", defaultRequiresApproval: true,
  };
  state.request.mockResolvedValueOnce({ project: fixed })
    .mockResolvedValueOnce({ project: { id: "p2", taskOwnerPolicy: "actor" } })
    .mockResolvedValueOnce({ project: fixed });
  await act(async () => root.render(<WorkScreen />));
  await click("New task");
  await fill("Task title · Required", "Cross-team check");
  await click("Today");
  await click("Project: No project");
  await click("Delivery");
  expect(container.querySelector('[aria-label="Department: Quality"]')).toBeTruthy();
  expect(container.textContent).toContain("Assign to Reviewer");
  await click("Project: Delivery");
  await click("Research");
  expect(container.querySelector('[aria-label="Department: Design"]')).toBeTruthy();
  await click("Project: Research");
  await click("Delivery");
  await click("Department: Quality");
  await click("Operations");
  await click("Project: Delivery");
  await click("No project");
  expect(container.querySelector('[aria-label="Reviewer: No reviewer"]')).toBeTruthy();
  expect(container.textContent).toContain("Assign to Current member");
  await click("Create task");
  expect(state.request).toHaveBeenCalledWith("/companies/company/tasks", "POST", expect.objectContaining({
    ownerId: "me", reviewerId: "", departmentId: "ops", projectId: "", requiresApproval: false,
  }));
});

it("retains input after a network failure and guards overlapping submissions", async () => {
  let reject!: (e: Error) => void;
  state.request.mockImplementation(
    () =>
      new Promise((_resolve, r) => {
        reject = r;
      }),
  );
  await act(async () => root.render(createElement(WorkScreen)));
  await click("New task");
  await fill("Task title · Required", "Keep my input");
  await click("Today");
  await act(async () => {
    const button = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Create task",
    )!;
    button.click();
    button.click();
  });
  expect(state.request).toHaveBeenCalledTimes(1);
  await act(async () => reject(Error("Network unavailable")));
  expect(
    (
      container.querySelector(
        'input[aria-label="Task title · Required"]',
      ) as HTMLInputElement
    ).value,
  ).toBe("Keep my input");
  expect(container.textContent).toContain(
    "Retry this same submission when connected.",
  );
});
it("saves the website's review, schedule, checklist and advanced options from mobile", async () => {
  state.w.work.departments = [{ id: "d", name: "Engineering" }];
  await act(async () => root.render(<WorkScreen />));
  await click("New task");
  await fill("Task title · Required", "Check the handoff");
  expect(container.textContent).toContain("Choose a valid deadline.");
  await click("In a week");
  await click("Status: To do");
  expect(container.querySelector('[data-testid="task-dropdown-status"]')).toBeTruthy();
  await click("Priority: Medium");
  expect(container.querySelector('[data-testid="task-dropdown-status"]')).toBeNull();
  await click("Status: To do");
  await click("Backlog");
  await click("Priority: Medium");
  await click("High");
  await click("Enter start date manually");
  await fill("Start date", "2026-10-13");
  await fill("Estimated effort", "2.5");
  await click("Reviewer: No reviewer");
  await click("Reviewer");
  await click("Outcome & checklist");
  await fill("New checklist item", "Confirm the checks passed");
  await click("Add");
  await click("Dependencies, collaborators & recurring work");
  await click("Depends on: None selected");
  await click("Prepare handover");
  await click("Done · 1 selected");
  await click("Parent task: No parent task");
  await click("Finished work");
  await click("Collaborators: None selected");
  await click("Reviewer");
  await click("Done · 1 selected");
  await click("Repeat: Does not repeat");
  await click("Weekly");
  await fill("Tags", "handoff, qa, handoff");
  await click("Create task");
  expect(state.request.mock.calls[0][2]).toMatchObject({
    title: "Check the handoff",
    status: "backlog",
    departmentId: "d",
    priority: "high",
    startDate: "2026-10-13",
    dueDate: "2026-10-18",
    reviewerId: "reviewer",
    requiresApproval: true,
    estimatedHours: 2.5,
    checklist: [{ id: expect.any(String), text: "Confirm the checks passed", done: false }],
    dependencies: ["open"],
    parentId: "done",
    collaborators: ["reviewer"],
    recurrence: "weekly",
    tags: ["handoff", "qa"],
  });
});
it("clears a company-specific form and denies viewer creation", async () => {
  await act(async () => root.render(createElement(WorkScreen)));
  await click("New task");
  await fill("Task title · Required", "Old company draft");
  state.w = {
    ...state.w,
    company: "another",
    work: { ...state.w.work, me: { ...state.w.work.me, role: "viewer" } },
  };
  await act(async () => root.render(createElement(WorkScreen)));
  expect(container.querySelector('input[aria-label="Task title · Required"]')).toBeNull();
  expect(container.textContent).not.toContain("New task");
});

it("matches the website task code, priority and accountable owner or reviewer filters", async () => {
  state.w.work.tasks[0] = { ...state.w.work.tasks[0], code: "QA-31", priority: "high" };
  state.w.work.tasks[1] = { ...state.w.work.tasks[1], code: "QA-32", priority: "low", ownerId: "reviewer", reviewerId: "me" };
  await act(async () => root.render(createElement(WorkScreen)));
  await fill("Search tasks", "qa-32");
  expect(container.textContent).toContain("Finished work");
  expect(container.textContent).not.toContain("Prepare handover");
  await fill("Search tasks", "");
  await click("My work");
  expect(container.textContent).toContain("Finished work");
  await click("Filters");
  await click("High");
  await click("Show tasks");
  expect(container.textContent).toContain("Prepare handover");
  expect(container.textContent).not.toContain("Finished work");
});
it("requires reviewing changed task details before a versioned write", async () => {
  state.request
    .mockResolvedValueOnce({ task: state.w.work.tasks[0] })
    .mockResolvedValue({ task: { ...state.w.work.tasks[0], version: 2 } });
  await act(async () => root.render(createElement(WorkScreen)));
  const open = container.querySelector<HTMLButtonElement>('[aria-label^="Open: Prepare handover."]')!;
  await act(async () => open.click());
  await act(async () =>
    root.render(createElement(TaskDetailScreen, { id: "open" })),
  );
  await click("Complete task");
  expect(state.request.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(state.request.mock.calls.every(([path, method]) => path.includes("/tasks/") && method === undefined)).toBe(true);
  expect(state.w.refresh).toHaveBeenCalled();
  expect(container.textContent).toContain("Task changed or access changed");
});
it("saves checklist completion, requests changes, then accepts the resubmitted task", async () => {
  let task = {
    ...state.w.work.tasks[0],
    requiresApproval: true,
    reviewerId: "reviewer",
    checklist: [{ id: "check", text: "Inspect the signed handover", done: false }],
  };
  const writes: Record<string, unknown>[] = [];
  state.request.mockImplementation(async (path: string, method?: string, payload?: any) => {
    if (method === "PATCH" || method === "POST") {
      expect(payload.version).toBe(task.version);
      writes.push(payload);
      if (method === "PATCH") task = { ...task, ...payload, version: task.version + 1 };
      else {
        expect(path).toBe("/companies/company/tasks/open/review");
        task = {
          ...task,
          status: payload.decision === "approve" ? "done" : "in_progress",
          version: task.version + 1,
        };
      }
    }
    return { task };
  });
  const open = async (role: string, actor: string, key: string) => {
    state.w = {
      ...state.w,
      session: { user: { id: actor } },
      work: { ...state.w.work, me: { ...state.w.work.me, id: actor, role } },
    };
    await act(async () => root.render(createElement(TaskDetailScreen, { id: "open", key })));
  };
  await open("member", "me", "member");
  await click("Inspect the signed handover");
  expect(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
  expect(writes).toHaveLength(0);
  expect(container.textContent).not.toContain("Complete task");
  await click("Submit for review");
  expect(writes[0]).toMatchObject({
    version: 1,
    status: "in_review",
    checklist: [{ id: "check", done: true }],
  });
  expect(container.textContent).not.toContain("Accept work");

  await open("head", "reviewer", "reviewer");
  const request = () => Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "Request changes",
  );
  expect(request()?.disabled).toBe(true);
  await fill("Review feedback", "Record the handover results.");
  await click("Request changes");
  expect(writes[1]).toEqual({
    version: 2,
    decision: "request_changes",
    comment: "Record the handover results.",
  });

  await open("member", "me", "resubmission");
  expect(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
  await click("Submit for review");
  await open("ceo", "leader", "leader");
  await click("Accept work");
  expect(writes[3]).toMatchObject({ version: 4, decision: "approve" });
  expect(task.status).toBe("done");
});
it("keeps an already submitted A write separate from B after a fast route jump", async () => {
  let finish!: (v: unknown) => void;
  const taskA = state.w.work.tasks[0];
  const taskB = { ...taskA, id: "second", title: "Independent B work" };
  state.request.mockImplementation(async (path: string, method: string) => {
    if (method === "PATCH")
      return new Promise((r) => {
        finish = r;
      });
    return { task: path.endsWith("/second") ? taskB : taskA };
  });
  await act(async () =>
    root.render(
      createElement(TaskDetailScreen, { key: "company:me:A", id: "open" }),
    ),
  );
  await click("Complete task");
  expect(finish).toBeTypeOf("function");
  await act(async () =>
    root.render(
      createElement(TaskDetailScreen, { key: "company:me:B", id: "second" }),
    ),
  );
  const before = state.request.mock.calls.length;
  await act(async () => finish({ ok: true }));
  expect(
    state.request.mock.calls.find((call) => call[1] === "PATCH")?.[0],
  ).toBe("/companies/company/tasks/open");
  expect(state.w.refresh).not.toHaveBeenCalled();
  expect(state.request).toHaveBeenCalledTimes(before);
  expect(container.textContent).toContain("Independent B work");
});
it("retains the draft across temporary workspace absence and recovery", async () => {
  await act(async () => root.render(createElement(WorkScreen)));
  await click("New task");
  await fill("Task title · Required", "Recover after outage");
  await click("Tomorrow");
  await chooseTimedDeadline();
  await click("Enter commitment time manually");
  await fill("Commitment time · Required", "16:00");
  const work = state.w.work;
  state.w = { ...state.w, work: null };
  await act(async () => root.render(createElement(WorkScreen)));
  state.w = { ...state.w, work };
  await act(async () => root.render(createElement(WorkScreen)));
  await click("Enter commitment time manually");
  expect(
    (
      container.querySelector(
        'input[aria-label="Task title · Required"]',
      ) as HTMLInputElement
    )?.value,
  ).toBe("Recover after outage");
  await click("Enter deadline manually");
  expect(
    (
      container.querySelector(
        'input[aria-label="Deadline · Required"]',
      ) as HTMLInputElement
    )?.value,
  ).toBe("2026-10-12");
  expect(
    (
      container.querySelector(
        'input[aria-label="Commitment time · Required"]',
      ) as HTMLInputElement
    )?.value,
  ).toBe("16:00");
});
it("clears retained draft after a confirmed authorization epoch change", async () => {
  await act(async () => root.render(createElement(WorkScreen)));
  await click("New task");
  await fill("Task title · Required", "Clear on confirmed access change");
  clearAllDrafts();
  clearAllBusinessAttempts();
  state.w = { ...state.w, policyEpoch: state.w.policyEpoch + 1 };
  await act(async () => root.render(createElement(WorkScreen)));
  expect(container.querySelector('input[aria-label="Task title · Required"]')).toBeNull();
});

it("restores authored input after the OS picker remounts the route, without a cached task body", async () => {
  await act(async () => root.render(createElement(WorkScreen)));
  await click("New task");
  await fill("Task title · Required", "Camera return input");
  await chooseTimedDeadline();
  await click("Enter commitment time manually");
  await fill("Commitment time · Required", "16:00");
  await act(async () => root.render(null));
  state.w = { ...state.w, work: null, foreground: false };
  await act(async () => root.render(createElement(WorkScreen)));
  state.w = {
    ...state.w,
    foreground: true,
    work: {
      me: { role: "member", id: "me" },
      company: { timezone: "Asia/Kolkata" },
      tasks: [],
      people: [],
    },
  };
  await act(async () => root.render(createElement(WorkScreen)));
  await click("New task");
  await click("Enter commitment time manually");
  expect(
    (
      container.querySelector(
        'input[aria-label="Task title · Required"]',
      ) as HTMLInputElement
    ).value,
  ).toBe("Camera return input");
  expect(
    (
      container.querySelector(
        'input[aria-label="Commitment time · Required"]',
      ) as HTMLInputElement
    ).value,
  ).toBe("16:00");
  expect(container.textContent).not.toContain("Prepare handover");
});
it("routes to a task outside the loaded list and inspects all bounded evidence pages", async () => {
  state.w.work.tasks = [];
  state.request.mockImplementation(async (path: string) =>
    path.includes("/attachments?")
      ? {
          attachments: [{ id: "more", fileName: "Later evidence.pdf" }],
          hasMore: false,
          cursor: "",
        }
      : {
          task: {
            id: "target",
            title: "Outside list",
            status: "todo",
            version: 1,
            attachments: [{ id: "first", fileName: "First evidence.pdf" }],
            description: "",
            ownerId: "other",
            requiresApproval: false,
          },
          evidence: { attachments: { hasMore: true, cursor: "next" } },
        },
  );
  await act(async () => root.render(<TaskDetailScreen id="target" />));
  expect(container.textContent).toContain("Outside list");
  expect(container.querySelector('[aria-label="Open attachment Later evidence.pdf"]')).toBeNull();
  await click("Evidence & time");
  expect(container.querySelector('[aria-label="Open attachment Later evidence.pdf"]')).toBeTruthy();
  expect(state.request.mock.calls[1][0]).toContain(
    "/tasks/target/attachments?limit=100&cursor=next",
  );
});

it("retires confirmed create input before reopening a new task", async () => {
  await act(async () => root.render(<WorkScreen />));
  await click("New task");
  await fill("Task title · Required", "Completed attempt");
  await click("Today");
  await click("Create task");
  await click("New task");
  expect(
    (
      container.querySelector(
        'input[aria-label="Task title · Required"]',
      ) as HTMLInputElement
    ).value,
  ).toBe("");
});

it.each([
  { name: "today all-day", shortcut: false, timed: false, steps: 4 },
  { name: "tomorrow all-day", shortcut: true, timed: false, steps: 4 },
  { name: "tomorrow timed", shortcut: true, timed: true, steps: 8 },
])("records controlled native create interaction: $name", async (scenario) => {
  let steps = 0;
  const step = async (action: () => Promise<unknown>) => {
    steps++;
    await action();
  };
  await act(async () => root.render(<WorkScreen />));
  await step(() => click("New task"));
  await step(() => fill("Task title · Required", "Controlled " + scenario.name));
  await step(() => click(scenario.shortcut ? "Tomorrow" : "Today"));
  if (scenario.timed) {
    await step(() => click("Deadline type: All day"));
    await step(() => click("At a specific time"));
    await step(() => click("Enter commitment time manually"));
    await step(() => fill("Commitment time · Required", "16:00"));
  }
  await step(() => click("Create task"));
  const creates = state.request.mock.calls.filter(
    (c) => c[0] === "/companies/company/tasks" && c[1] === "POST",
  );
  const completed =
    creates.length === 1 &&
    container.querySelector('input[aria-label="Task title · Required"]') === null;
  expect(completed).toBe(true);
  expect(steps).toBe(scenario.steps);
  console.info(
    "CONTROLLED_TASK_CREATE_JSON " +
      JSON.stringify({
        platform: "native-component",
        scenario: scenario.name,
        attempted: 1,
        completed: completed ? 1 : 0,
        steps,
        measurement:
          "Happy-dom controlled interaction, field edit counts one action; not physical usability",
      }),
  );
});

it("does not retire a newer Work form when an older unmounted create confirms", async () => {
  let release: (v: any) => void = () => {};
  state.request.mockImplementation(() => new Promise((r) => (release = r)));
  await act(async () => root.render(<WorkScreen />));
  await click("New task");
  await fill("Task title · Required", "Older submitted task");
  await click("Today");
  await click("Create task");
  await act(async () => root.render(null));
  await act(async () => root.render(<WorkScreen />));
  await fill("Task title · Required", "New authored task");
  await act(async () => release({ id: "confirmed-old" }));
  expect(
    container.querySelector<HTMLInputElement>('input[aria-label="Task title · Required"]')
      ?.value,
  ).toBe("New authored task");
});

it("retries a lost create response with the same frozen key after dismissal and remount", async () => {
  state.request.mockRejectedValueOnce(new Error("Lost response"));
  await act(async () => root.render(<WorkScreen />));
  await click("New task");
  await fill("Task title · Required", "Canonical mobile task");
  await click("Outcome & checklist");
  await fill("Outcome & context", "Keep these details when retrying.");
  await click("Today");
  await click("Create task");
  const submitted = state.request.mock.calls[0][2];
  expect(submitted.retryKey).toEqual(expect.any(String));
  await click("Close");
  await act(async () => root.render(null));
  await act(async () => root.render(<WorkScreen />));
  await click("New task");
  await click("Retry same submission");
  expect(state.request.mock.calls[1][2]).toEqual(submitted);
});
it("clears only the current create-owned global recovery error", async () => {
  state.request.mockRejectedValueOnce(Error("transport"));
  await act(() => root.render(<WorkScreen />));
  await click("New task");
  await fill("Task title · Required", "Recover once");
  await click("Today");
  await click("Create task");
  expect(container.textContent).not.toContain("transport");
  await click("Retry same submission");
  const update = state.w.setError.mock.calls.at(-1)?.[0];
  expect(typeof update).toBe("function");
  expect(
    update("The result is unknown. Retry this same submission when connected."),
  ).toBe("");
  expect(update("Newer unrelated error")).toBe("Newer unrelated error");
});

it("pulls the task list to refresh through the workspace task reload", async () => {
  await act(async () => root.render(<WorkScreen />));
  await click("Pull to refresh");
  expect(state.w.refresh).toHaveBeenCalledWith("tasks");
  const pull = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === "Pull to refresh",
  )!;
  expect(pull.dataset.refreshing).toBe("false");
});
it("opens the read-only deadline agenda for the current company", async () => {
  const { router } = await import("expo-router");
  await act(async () => root.render(<WorkScreen />));
  await click("Work tools");
  await click("Deadline agenda");
  expect(router.push).toHaveBeenCalledWith({
    pathname: "/calendar",
    params: { company: "company" },
  });
});

it("keeps task content and filters in the virtualized scroll, with tools behind an explicit action", async () => {
  await act(async () => root.render(createElement(WorkScreen)));
  expect(container.textContent).toContain("2 tasks");
  expect(container.textContent).not.toContain("Planning");
  await click("Work tools");
  expect(container.textContent).toContain("Planning");
  await click("Close");
  const open = container.querySelector(
    '[aria-label^="Open: Prepare handover. To do."]',
  ) as HTMLButtonElement;
  expect(open).toBeTruthy();
  await act(async () => open.click());
  const { router } = await import("expo-router");
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: "/task/[id]",
    params: { id: "open", company: "company" },
  });
});
it("explains Focus from recorded facts without granting a review or exposing completed work", async () => {
  await act(async () => root.render(<WorkScreen />));
  await click("Work tools");
  await click("Focus");
  expect(container.textContent).toContain("Your open work");
  expect(container.textContent).toContain("blocked, awaiting review, due today or overdue");
  expect(container.textContent).not.toContain("Finished work");
});

it("uses actionable task counts from the current search and hides scroll indicators", async () => {
  state.w.work.tasks.push({ ...state.w.work.tasks[0], id: "review", title: "Review handover", status: "in_review" });
  await act(async () => root.render(<WorkScreen />));
  const card = (name: string) => container.querySelector(`button[aria-label="${name}"]`)!;
  expect(card("All tasks").getAttribute("data-count")).toBe("3 tasks");
  expect(card("Open").getAttribute("data-count")).toBe("2 tasks");
  expect(card("Awaiting review").getAttribute("data-count")).toBe("1 task");
  await click("Awaiting review");
  expect(card("Awaiting review").getAttribute("aria-pressed")).toBe("true");
  expect(container.textContent).toContain("Review handover");
  expect(container.textContent).not.toContain("Prepare handover");
  await fill("Search tasks", "finished");
  expect(card("All tasks").getAttribute("data-count")).toBe("1 task");
  expect(card("Open").getAttribute("data-count")).toBe("0 tasks");
  expect(container.querySelector('[data-indicators="false,false"]')).not.toBeNull();
});

it("shows saved task facts and prioritizes readable, newest-first audit entries", async () => {
  Object.assign(state.w.work.tasks[0], { code: "QAR-0001", priority: "high", progress: 37 });
  state.w.work.activities = [
    { id: "old", taskId: "open", userId: "me", action: "comment_added", detail: "Added a comment.", createdAt: "2026-10-10T19:00:00Z" },
    { id: "new", taskId: "open", userId: "me", action: "task_updated", detail: "Changed status. Status: todo → in_review.", createdAt: "2026-10-11T19:00:00Z" },
  ];
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  const summary = container.querySelector('[data-testid="task-overview"]');
  expect(summary?.textContent).toContain("High priority");
  expect(summary?.querySelector('[aria-label="Progress estimate, 37 percent"]')).not.toBeNull();
  expect(container.querySelector('[data-indicators="false,false"]')).not.toBeNull();
  await click("Activity");
  const contents = container.textContent!;
  expect(contents).toContain("Status changed from To do to In review.");
  expect(contents).toContain("12 Oct 2026");
  expect(contents).not.toContain("Added a comment.");
  expect(contents.indexOf("Current member updated the task")).toBeLessThan(contents.indexOf("Current member added a comment"));
});

it("opens the time form from details without posting and keeps the draft through a section change", async () => {
  await act(async () => root.render(<TaskDetailScreen id="open" />));
  await click("Log time");
  await fill("Hours", "2.5");
  await click("Details");
  await click("Log time");
  expect(container.querySelector<HTMLInputElement>('[aria-label="Hours"]')?.value).toBe("2.5");
  expect(state.request.mock.calls.some(([, method]) => method === "POST")).toBe(false);
});
