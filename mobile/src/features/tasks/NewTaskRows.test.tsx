// @vitest-environment happy-dom
// C-TASK-03: the four groups and their sheets. C-TASK-04: approval and repeating.
import { act, useEffect, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { keptForms } from "../shell/keepForm";
import type { WorkData } from "../shell/workspaceTypes";
import { NewTaskRows, type TaskErrors } from "./NewTaskRows";
import { OPEN_ROWS, type TaskGroupId } from "./taskFormGroups";
import { useCreateTask, type CreateTask } from "./useCreateTask";

const env = vi.hoisted(() => ({
  client: { endpoint: "https://work.example.test", generation: 1, request: vi.fn() },
  w: {} as Record<string, unknown>,
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../client", () => ({ client: env.client, NativeApiError: Error }));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, onClose, children, actions }: {
    open: boolean; title: string; onClose: () => void; children?: ReactNode; actions?: ReactNode;
  }) =>
    open ? (
      <section role="dialog" aria-label={`Sheet ${title}`}>
        <button aria-label="Close" onClick={onClose} />
        {children}
        {actions}
      </section>
    ) : null,
}));
vi.mock("../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));

const person = (id: string, name: string, role = "member") => ({
  id, name, title: "", role, departmentId: "", managerId: "", active: true,
});
const me = person("me", "Rohan Mehta", "founder");
const work = {
  me,
  company: { id: "c", timezone: "Asia/Kolkata" },
  people: [me, person("aditi", "Aditi Rao"), person("dev", "Dev Kulkarni"), person("look", "Joseph Mathew", "viewer")],
  departments: [{ id: "site", name: "Site operations" }],
  projects: [{ id: "p1", name: "Phoenix Tower" }],
  tasks: [
    { id: "t1", code: "SCH-1", title: "Release drawings", tags: ["Formwork"] },
    { id: "t2", code: "SCH-2", title: "Close queries", tags: ["Formwork", "Quality"] },
  ],
} as unknown as WorkData;

let form: CreateTask;
const capture = (value: CreateTask) => {
  form = value;
};
const nothing = () => {};
/** The groups as on the page: with all errors, also the missing ones. */
function Rows({ onForm }: { onForm: (value: CreateTask) => void }) {
  const value = useCreateTask({ work, prefilled: false, onPrefilled: nothing, onProjectFailed: nothing });
  const [open, setOpen] = useState<readonly TaskGroupId[]>([]);
  useEffect(() => onForm(value));
  const errors: TaskErrors = Object.fromEntries(value.problems.map(({ field, error }) => [field, error]));
  return (
    <NewTaskRows
      form={value}
      work={work}
      errors={errors}
      open={open}
      onToggle={(group) => setOpen((old) => (old.includes(group) ? old.filter((one) => one !== group) : [...old, group]))}
      onPlace={nothing}
    >
      {(rows) => <>{rows(["checklist"])}{rows(OPEN_ROWS.place)}{rows(OPEN_ROWS.start)}</>}
    </NewTaskRows>
  );
}

let root: Root;
let host: HTMLElement;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  env.client.request.mockReset().mockResolvedValue({ templates: [] });
  env.w = { company: "c", foreground: true, policyEpoch: 1, session: { user: { id: "me" } }, work };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<Rows onForm={capture} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  clearAllBusinessAttempts();
  keptForms.clear();
});

const find = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.findLast((one) => one.getAttribute("aria-label") === label) ??
    all.find((one) => one.getAttribute("aria-label")!.startsWith(`${label},`))
  );
};
const press = (label: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500); // two taps close together are one double tap
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const type = (label: string, value: string) =>
  act(async () => {
    const field = find(label) as HTMLInputElement | HTMLTextAreaElement;
    const kind = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const sheet = () => host.querySelector('[role="dialog"]');
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((one) => one.textContent);

it("shows what is set in the line of each closed group", async () => {
  expect(find("Collaborators, repeat and tags, Who helps, repeat, tags")).toBeTruthy();
  await act(async () => form.update({ tags: "Quality", estimatedHours: "3" }));
  expect(find("Collaborators, repeat and tags, Quality")).toBeTruthy();
  expect(find("Review & delivery, 3 hours")).toBeTruthy();
  expect(host.textContent).toContain("2 of 8 filled");
  expect(find("Tags")).toBeUndefined();
});

it("has the fields that the website shows open without a tap, under the same names", async () => {
  expect(["Checklist", "Status", "Department", "Project", "Start date"].filter((label) => !find(label))).toEqual([]);
  for (const group of ["Review & delivery", "Related tasks", "Collaborators, repeat and tags"]) await press(group);
  const names = ["Reviewer", "Estimated effort", "Require independent approval", "Depends on", "Parent task",
    "Collaborators", "Repeat this task", "Tags"];
  expect(names.filter((label) => !find(label))).toEqual([]);
});

describe("The work", () => {
  it("adds and removes checks, and Done takes the last one along", async () => {
    await press("Checklist, Add a checklist item");
    await type("Add a check", "Measure");
    await act(async () => host.querySelector<HTMLElement>('[data-testid="task-check-button"]')!.click());
    await type("Add a check", "Photo");
    await press("Done");
    expect(form.draft.checklist.map(({ text, done }) => [text, done])).toEqual([["Measure", false], ["Photo", false]]);
    await press("Checklist, 2 checks");
    await press("Remove Measure");
    expect(form.draft.checklist.map(({ text }) => text)).toEqual(["Photo"]);
    expect(find("Add a saved checklist")).toBeUndefined();
  });

  it("keeps a check that is too long, and says so", async () => {
    await press("Checklist, Add a checklist item");
    await type("Add a check", "क".repeat(167));
    await press("Done");
    expect(sheet()?.textContent).toContain("Make this check shorter.");
    expect(form.draft).toMatchObject({ checklist: [], criterion: "क".repeat(167) });
  });

  it("copies a saved checklist, without the checks that are there already", async () => {
    env.client.request.mockResolvedValue({
      templates: [{ id: "s", name: "Before a visit", archived: false, defaults: { checklist: ["Helmet", "Drawings"] } }],
    });
    await act(async () => form.update({ checklist: [{ id: "1", text: "Helmet", done: false }] }));
    await press("Checklist, 1 check");
    await press("Add a saved checklist");
    await press("Before a visit, 2 checks");
    expect(form.draft.checklist.map(({ text }) => text)).toEqual(["Helmet", "Drawings"]);
  });

  it("offers the tags of real tasks, most used first, and takes new ones once", async () => {
    await press("Collaborators, repeat and tags");
    await press("Tags, No tags");
    expect([...sheet()!.querySelectorAll('[role="checkbox"]')].map((one) => one.getAttribute("aria-label")))
      .toEqual(["Formwork", "Quality"]);
    await press("Quality");
    await type("Add a new tag", "Night, Quality");
    await press("Done");
    expect(form.draft.tags).toBe("Quality, Night");
  });
});

describe("Department, project and links", () => {
  beforeEach(() => press("Related tasks"));

  it("sets the four values", async () => {
    env.client.request.mockResolvedValue({ project: { id: "p1", taskOwnerPolicy: "fixed", defaultTaskOwnerId: "aditi" } });
    await press("Department, No department");
    await press("Site operations");
    await press("Project, No project");
    await press("Phoenix Tower");
    expect(host.textContent).toContain("The project also changed the owner.");
    await press("Parent task, No parent task");
    await press("Release drawings, SCH-1");
    await press("Depends on, No other task");
    expect(sheet()?.textContent).toContain("This task cannot be finished until these are finished.");
    await press("Release drawings, SCH-1");
    await type("Find a task", "SCH-2");
    expect(find("Release drawings, SCH-1")).toBeUndefined();
    await press("Close queries, SCH-2");
    await type("Find a task", "");
    await press("Release drawings, SCH-1");
    await press("Done");
    expect(form.draft).toMatchObject({ departmentId: "site", projectId: "p1", ownerId: "aditi", parentId: "t1", dependencies: ["t2"] });
  });
});

describe("Plan and effort", () => {
  beforeEach(async () => {
    await press("Review & delivery");
    await press("Collaborators, repeat and tags");
  });

  it("sets status, start date and half hours", async () => {
    await press("Status, To do");
    await press("Backlog");
    await press("Start date, Thu 24 Dec 2026");
    await press("Mon 28 Dec 2026");
    await press("Estimated effort, No estimate");
    await press("More time");
    expect(form.draft.estimatedHours).toBe("1");
    await type("Hours", "2,5");
    await press("Done");
    expect(form.draft).toMatchObject({ status: "backlog", startDate: "2026-12-28", estimatedHours: "2,5" });
    expect(find("Estimated effort, 2.5 hours")).toBeTruthy();
    await press("Start date, Mon 28 Dec 2026");
    await press("Remove the start date");
    expect(form.draft.startDate).toBe("");
  });

  it("shows the next date of a repeating task", async () => {
    await act(async () => form.update({ dueDate: "2027-01-31" }));
    await press("Repeat this task, Does not repeat");
    expect(sheet()?.textContent).toContain("When this task is done, the next one is made.");
    await press("Monthly, Next deadline: Sun 28 Feb 2027");
    expect(form.draft.recurrence).toBe("monthly");
    expect(host.textContent).toContain("Next deadlines: Sun 28 Feb 2027 \u00b7 Sun 28 Mar 2027 \u00b7 Wed 28 Apr 2027");
    expect(sheet()).toBeNull();
  });

  it("stays open when the deadline changes before a choice", async () => {
    await act(async () => form.update({ dueDate: "2026-12-30", deadlineMode: "timed", wallTime: "16:00" }));
    await press("Repeat this task, Does not repeat");
    await press("Change to all day");
    expect(form.draft).toMatchObject({ recurrence: "none", deadlineMode: "all_day" });
    expect(sheet()).not.toBeNull();
  });

  it("changes a specific time only after a clear yes", async () => {
    await act(async () => form.update({ dueDate: "2026-12-30", deadlineMode: "timed", wallTime: "16:00" }));
    await press("Repeat this task, Does not repeat");
    expect(sheet()?.textContent).toContain("A repeating task needs an all day deadline.");
    await press("Weekly");
    expect(form.draft).toMatchObject({ recurrence: "none", deadlineMode: "timed" });
    await press("Change to all day");
    expect(form.draft).toMatchObject({ recurrence: "weekly", deadlineMode: "all_day" });
    // The choice is made, so the sheet closes as after every other choice
    expect(sheet()).toBeNull();
  });
});

describe("Review and people", () => {
  beforeEach(async () => {
    await press("Review & delivery");
    await press("Collaborators, repeat and tags");
  });

  it("needs a reviewer for an approval", async () => {
    expect(alerts()).toEqual([]);
    await press("Require independent approval");
    expect(alerts()).toEqual(["Choose a reviewer."]);
    await press("Reviewer, No reviewer");
    // Not the owner, and not a viewer
    expect([...sheet()!.querySelectorAll('[role="radio"]')].map((one) => one.getAttribute("aria-label")))
      .toEqual(["No reviewer", "Aditi Rao", "Dev Kulkarni"]);
    await press("Aditi Rao");
    expect(form.draft).toMatchObject({ reviewerId: "aditi", requiresApproval: true });
    expect(alerts()).toEqual([]);
  });

  it("says it when the reviewer becomes the owner", async () => {
    await act(async () => form.assign({ reviewerId: "aditi", requiresApproval: true }));
    await act(async () => form.chooseOwner("aditi"));
    expect(alerts()).toEqual(["The owner cannot approve their own work. Choose another reviewer."]);
  });

  it("chooses helpers", async () => {
    await press("Collaborators, Nobody");
    expect(sheet()?.textContent).toContain("They can see and help. The owner stays responsible.");
    await type("Find a person", "dev");
    await press("Dev Kulkarni");
    await type("Find a person", "jos");
    await press("Joseph Mathew");
    await press("Done");
    expect(form.draft.collaborators).toEqual(["dev", "look"]);
    expect(find("Collaborators, 2 people")).toBeTruthy();
    await press("Remove collaborator Dev Kulkarni");
    expect(form.draft.collaborators).toEqual(["look"]);
  });
});
