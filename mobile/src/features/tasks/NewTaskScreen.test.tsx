// @vitest-environment happy-dom
// C-TASK-01: errors, strip, lost answer and leaving. C-TASK-02: a time that exists twice, and Critical.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import { keptForms } from "../shell/keepForm";
import type { AppMessage } from "../shell/messages";
import { NewTaskScreen } from "./NewTaskScreen";

const env = vi.hoisted(() => ({
  client: { endpoint: "https://work.example.test", generation: 1, request: vi.fn() },
  w: {} as any,
  say: vi.fn(),
  strip: null as { state: string; server?: true } | null,
  large: false,
  router: { back: vi.fn(), canGoBack: vi.fn(() => true), dismissTo: vi.fn() },
  held: false,
  leave: (_options: { repeat: () => void }) => {},
  free: vi.fn(),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean, callback: typeof env.leave) => {
    env.held = held;
    env.leave = callback;
    return env.free;
  },
}));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, children, strip }: { title: string; children?: ReactNode; strip?: ReactNode }) => (
    <main aria-label={title}>
      {children}
      <footer>{strip}</footer>
    </main>
  ),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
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
  useTextSize: () => ({ scale: env.large ? 2 : 1, large: env.large }),
  useReduceMotion: () => true,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const person = (id: string, name: string, more = {}) => ({
  id, name, title: "", role: "member", departmentId: "d1", managerId: "", active: true, ...more,
});
const workspace = (role = "founder") => {
  const me = person("me", "Rohan Mehta", { role, managerId: "aditi" });
  return {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    work: {
      readBasis: "one",
      me,
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [me, person("ananya", "Ananya Nair"), person("aditi", "Aditi Rao", { role: "head" })],
      departments: [{ id: "d1", name: "Site operations" }],
      projects: [{ id: "p1", name: "Phoenix Tower" }],
      tasks: [],
    },
  };
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  env.router.canGoBack.mockReturnValue(true);
  env.client.generation = 1;
  env.client.request.mockReset().mockResolvedValue({ id: "new" });
  env.strip = null;
  env.large = false;
  env.w = workspace();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  clearAllBusinessAttempts();
  keptForms.clear();
});

const show = (project?: string) => act(async () => root.render(<NewTaskScreen project={project} />));
/** The part with exactly this spoken label, or the first that begins with it. The last sheet lies on top. */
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
const title = () => (find("Task title") as HTMLInputElement | undefined)?.value;
const note = () => host.querySelector("footer")!.textContent;
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((one) => one.textContent);
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;
const posts = () => env.client.request.mock.calls.filter(([, method]) => method === "POST").map(([, , body]) => body);
const fillIn = async () => {
  await type("Task title", "Check formwork before the pour");
  await press("In a week");
};

describe("creating", () => {
  it("needs three fields, one of them filled already", async () => {
    await show();
    expect(note()).toContain("Title is missing");
    await type("Task title", "Check formwork before the pour");
    expect(note()).toContain("Deadline is missing");
    await press("In a week");
    expect(note()).toContain("Ready");
    expect(host.textContent).toContain("Thu 31 Dec 2026, end of the day");
    await press("Create task");
    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toMatchObject({
      title: "Check formwork before the pour", ownerId: "me", dueDate: "2026-12-31", deadlineMode: "all_day",
      priority: "medium", status: "todo", startDate: "2026-12-24", estimatedHours: 0, reviewerId: "aditi", requiresApproval: false,
    });
    expect(said()).toEqual({ kind: "done", title: "Task created", detail: "The owner can see it now." });
    expect(env.free).toHaveBeenCalledOnce();
    expect(env.router.back).toHaveBeenCalledOnce();
    expect(env.w.refresh).toHaveBeenCalledWith("tasks");
  });

  it("stands in the order of the website, so that nobody has to search", async () => {
    await show();
    const words = host.textContent!;
    const order = ["Start from a template", "Task title", "Outcome & context", "Checklist", "Accountable owner", "Status",
      "Department", "Project", "Priority", "Start date", "Deadline", "Deadline type", "More details", "Review & delivery",
      "Related tasks", "Collaborators, repeat and tags"];
    let at = -1;
    for (const label of order) {
      const next = words.indexOf(label, at + 1);
      expect([label, next > at]).toEqual([label, true]);
      at = next;
    }
  });

  it("takes the outcome on the page, without a second page", async () => {
    await show();
    await fillIn();
    await type("Outcome & context", "The podium is measured.");
    await press("Create task");
    expect(posts()[0]).toMatchObject({ description: "The podium is measured." });
  });

  it("goes to Tasks when no page is under it", async () => {
    env.router.canGoBack.mockReturnValue(false);
    await show();
    await fillIn();
    await press("Create task");
    expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/(tabs)/work", params: { company: "c" } });
  });

  it("still says that the task is there when the list did not load again", async () => {
    env.w.refresh.mockRejectedValueOnce(new Error("x"));
    await show();
    await fillIn();
    await press("Create task");
    expect(said()).toMatchObject({ kind: "info", title: "Task created" });
    expect(posts()).toHaveLength(1);
  });

  it("assigns across departments as a member and filters owners when a department is selected", async () => {
    env.w = workspace("member");
    env.w.work.taskAssignments = {
      departments: [
        ...env.w.work.departments,
        { id: "sales", name: "Sales" },
        { id: "empty", name: "Planning" },
      ],
      owners: [
        { id: "me", name: "Rohan Mehta", departmentId: "d1", reviewerId: "aditi" },
        { id: "ananya", name: "Ananya Nair", departmentId: "d1", reviewerId: "aditi" },
        { id: "new-sales", name: "Sales Specialist", departmentId: "sales", reviewerId: "sales-head" },
        { id: "sales-head", name: "Sales Manager", departmentId: "sales", reviewerId: "" },
      ],
    };
    await show();
    await press("Collaborators, repeat and tags");
    await press("Collaborators, Nobody");
    await type("Find a person", "sales man");
    await press("Sales Manager");
    await press("Done");
    expect(find("Remove collaborator Sales Manager")).toBeTruthy();
    await press("Accountable owner");
    await type("Find a person", "special");
    expect(find("Sales Manager")).toBeUndefined();
    await press("Sales Specialist");
    expect(find("Department, Sales")).toBeTruthy();

    await press("Department, Sales");
    await press("Site operations");
    expect(find("Accountable owner, required, nothing chosen")).toBeTruthy();
    await press("Accountable owner");
    expect(find("Ananya Nair")).toBeTruthy();
    expect(find("Sales Specialist")).toBeUndefined();
    await press("Close");

    await press("Department, Site operations");
    await press("Planning");
    await press("Accountable owner");
    expect(host.textContent).toContain("There is nobody to choose yet.");
    await press("Close");

    await press("Department, Planning");
    await type("Find a department", "nobody matches");
    expect(host.textContent).toContain("Nothing found. Try a shorter word.");
    await type("Find a department", "sal");
    expect(find("Site operations")).toBeUndefined();
    await press("Sales");
    await press("Accountable owner");
    expect(find("Ananya Nair")).toBeUndefined();
    await press("Sales Specialist");
    await press("Department, Sales");
    await type("Find a department", "all dep");
    await press("All departments");
    await press("Accountable owner");
    expect(find("Ananya Nair")).toBeTruthy();
    await press("Sales Specialist");
    await fillIn();
    await press("Create task");
    expect(posts()[0]).toMatchObject({
      ownerId: "new-sales", departmentId: "sales", reviewerId: "sales-head", requiresApproval: false, collaborators: ["sales-head"],
    });
  });

  it("still requires approval when the user enables it and chooses another owner", async () => {
    env.w.work.people.find(({ id }: { id: string }) => id === "ananya").managerId = "aditi";
    await show();
    await press("Review & delivery");
    expect(find("Require independent approval")?.getAttribute("aria-checked")).toBe("false");
    await press("Require independent approval");
    await press("Accountable owner");
    await press("Ananya Nair");
    await fillIn();
    await press("Create task");
    expect(posts()[0]).toMatchObject({ ownerId: "ananya", departmentId: "d1", requiresApproval: true });
  });

  it("offers Critical to everyone (D-TASK-01)", async () => {
    env.w = workspace("member");
    await show();
    await fillIn();
    await press("Critical");
    await press("Create task");
    expect(posts()[0]).toMatchObject({ priority: "critical" });
  });

  it("opens for a project", async () => {
    env.client.request.mockImplementation(async (_path: string, method?: string) =>
      method === "POST" ? { id: "new" } : { project: { id: "p1", taskOwnerPolicy: "fixed", defaultTaskOwnerId: "ananya" } },
    );
    await show("p1");
    expect(find("Accountable owner, required, Ananya Nair")).toBeTruthy();
    expect(env.held).toBe(false);
    await fillIn();
    await press("Create task");
    expect(posts()[0]).toMatchObject({ projectId: "p1", ownerId: "ananya" });
  });
});

describe("something is missing", () => {
  it("names the first thing, goes there, counts the rest, and sends nothing", async () => {
    await show();
    expect(alerts()).toEqual([]);
    await press("Create task");
    expect(alerts()).toEqual(["Give the task a title.", "Choose a deadline."]);
    expect(document.activeElement).toBe(find("Task title"));
    expect(said()).toEqual({ kind: "missing", title: "2 things are missing", detail: "Give the task a title." });
    expect(posts()).toEqual([]);
    await type("Task title", "A title");
    expect(alerts()).toEqual(["Choose a deadline."]);
  });

  it("says at once when a title is too long", async () => {
    await show();
    await type("Task title", "a".repeat(230));
    expect(host.textContent).toContain("230 of 240 characters");
    await type("Task title", "a".repeat(241));
    expect(alerts()).toEqual(["Use at most 240 characters."]);
    expect(note()).toContain("Check the red text");
  });

  it("needs the time of a specific time", async () => {
    await show();
    await fillIn();
    await press("At a specific time");
    expect(note()).toContain("Time is missing");
    await press("Create task");
    expect(alerts()).toEqual(["Choose the time, or set the deadline to all day."]);
    await press("Finish by");
    await press("Done, 4:00 pm");
    expect(alerts()).toEqual([]);
    expect(host.textContent).toContain("Thu 31 Dec 2026, 4:00 pm");
    await press("Create task");
    expect(posts()[0]).toMatchObject({ deadlineMode: "timed", dueAt: "2026-12-31T10:30:00.000Z", dueTimezone: "Asia/Kolkata" });
  });

  it("asks which one when a time exists twice", async () => {
    env.w.work.company.timezone = "America/New_York";
    vi.setSystemTime(new Date("2026-10-31T12:00:00Z"));
    await show();
    await type("Task title", "Night work");
    await press("Tomorrow");
    await press("At a specific time");
    await press("Finish by");
    await press("Hour 1");
    await press("Minutes 30");
    await press("am");
    await press("Done, 1:30 am");
    expect(host.textContent).toContain("This time happens twice. Which one?");
    await press("Create task");
    expect(posts()).toEqual([]);
    expect(alerts()).toEqual(["Choose one of the two times."]);
    await press("The second one");
    await press("Create task");
    expect(posts()[0]).toMatchObject({ dueAt: "2026-11-01T06:30:00.000Z", dueTimezone: "America/New_York" });
  });

  it("puts the time zone of the company first", async () => {
    await show();
    await press("At a specific time");
    await press("Time zone, India, IST");
    const rows = [...host.querySelectorAll('[role="dialog"] [role="radio"]')].map((row) => row.getAttribute("aria-label"));
    expect(rows.slice(0, 2)).toEqual(["India, IST, Time zone of your company", "UTC"]);
  });
});

describe("the task was not sent", () => {
  it("keeps the text when the server says no", async () => {
    env.client.request.mockRejectedValueOnce(new NativeApiError(422, "validation", "Choose an active reviewer."));
    await show();
    await fillIn();
    await press("Create task");
    expect(said()).toMatchObject({ kind: "failed", title: "Task not created", detail: "Choose an active reviewer." });
    expect(title()).toBe("Check formwork before the pour");
    expect(env.router.back).not.toHaveBeenCalled();
  });

  it("sends nothing without internet", async () => {
    env.strip = { state: "off" };
    await show();
    await fillIn();
    await press("Create task");
    expect(said()).toMatchObject({ kind: "failed", title: "No internet" });
    expect(posts()).toEqual([]);
    expect(title()).toBe("Check formwork before the pour");
  });

  it("locks the form after a lost answer, and Try again makes no second task", async () => {
    env.client.request.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer."));
    await show();
    await fillIn();
    await press("Create task");
    expect(said()).toMatchObject({
      kind: "failed", title: "We do not know if the task was created", action: { label: "Try again" },
    });
    expect(host.textContent).toContain("The form is locked.");
    expect(find("Create task")).toBeUndefined();
    await press("High");
    expect(env.held).toBe(false);
    await act(async () => said().action!.onPress());
    expect(posts()).toHaveLength(2);
    expect(posts()[1]).toEqual(posts()[0]);
    expect(said()).toMatchObject({ kind: "done", title: "Task created" });
    // The card can still be there. A late tap sends nothing
    await act(async () => env.say.mock.calls[0][0].action.onPress());
    expect(posts()).toHaveLength(2);
  });

  it("sends Try again when only the server gave no answer", async () => {
    env.client.request.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer."));
    await show();
    await fillIn();
    await press("Create task");
    // Three seconds later the strip says "We cannot reach Workspace". The phone itself is online
    env.strip = { state: "off", server: true };
    await show();
    await press("Try again");
    expect(posts()).toHaveLength(2);
    expect(posts()[1]).toEqual(posts()[0]);
    expect(said()).toMatchObject({ kind: "done", title: "Task created" });
  });

  it("asks before a new start, and keeps the words for it", async () => {
    env.client.request.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer."));
    await show();
    await fillIn();
    await press("Create task");
    await press("Start a new task instead");
    expect(host.textContent).toContain("The task you sent may already be there.");
    await press("Start a new task");
    expect(host.textContent).not.toContain("The form is locked.");
    expect(title()).toBe("Check formwork before the pour");
  });
});

describe("leaving", () => {
  it("asks only when something was typed", async () => {
    await show();
    expect(env.held).toBe(false);
    await type("Task title", "Half a title");
    expect(env.held).toBe(true);
    const repeat = vi.fn();
    await act(async () => env.leave({ repeat }));
    expect(host.querySelector('[aria-label="Sheet Leave this form?"]')).not.toBeNull();
    await press("Keep writing");
    expect(repeat).not.toHaveBeenCalled();
    expect(title()).toBe("Half a title");
    await act(async () => env.leave({ repeat }));
    await press("Leave");
    expect(repeat).toHaveBeenCalledOnce();
    expect(keptForms.unsaved).toBe(false);
  });

  it("does not ask when the access ended and the text is gone", async () => {
    await show();
    await type("Task title", "Half a title");
    keptForms.clear();
    const repeat = vi.fn();
    await act(async () => env.leave({ repeat }));
    expect(repeat).toHaveBeenCalledOnce();
  });
});

describe("who", () => {
  it("fixes the owner for a member", async () => {
    env.w = workspace("member");
    await show();
    expect(host.textContent).toContain("You can create tasks for yourself.");
    expect(host.textContent).toContain("Rohan Mehta (you)");
    expect(find("Accountable owner")).toBeUndefined();
  });

  it("shows no form to a viewer", async () => {
    env.w = workspace("viewer");
    await show("p1");
    expect(host.textContent).toContain("You cannot create tasks");
    expect(find("Task title")).toBeUndefined();
    expect(env.client.request).not.toHaveBeenCalled();
  });

  it("keeps the text while the data is away for a moment, and when the rights are read again", async () => {
    await show();
    await type("Task title", "Recover after an outage");
    const { work } = env.w;
    env.w = { ...env.w, work: null, foreground: false };
    await show();
    expect(title()).toBe("Recover after an outage");
    env.w = { ...env.w, foreground: true, work: { ...work, readBasis: "two" } };
    await show();
    expect(title()).toBe("Recover after an outage");
  });

  it("starts empty after the kept forms were cleared with the rights", async () => {
    await show();
    await type("Task title", "Clear me");
    keptForms.clear();
    env.w = { ...env.w, policyEpoch: 2 };
    await show();
    expect(title()).toBe("");
  });

  it("shows nothing of another company", async () => {
    await show();
    await type("Task title", "Old company");
    env.w = { ...env.w, company: "other", work: null };
    await show();
    expect(find("Task title")).toBeUndefined();
  });
});

it("names what a template could not decide", async () => {
  env.client.request.mockImplementation(async (path: string) =>
    path.endsWith("/preview")
      ? { fields: { title: "Inspect machine", ownerId: "me", reviewerId: "", requiresApproval: true }, unresolved: ["reviewerId"] }
      : path.includes("?kind=")
        ? { templates: [{ id: "t", name: "Machine inspection", archived: false, defaults: { checklist: ["Oil"] } }] }
        : { template: { id: "t", name: "Machine inspection", version: 1, defaults: { checklist: ["Oil"] } } },
  );
  await show();
  await press("In a week");
  await press("Start from a template");
  await press("Machine inspection");
  expect(find("Machine inspection, Template used. Tap to change")).toBeTruthy();
  expect(title()).toBe("Inspect machine");
  expect(note()).toContain("Reviewer is missing");
  expect(alerts()).toEqual(["Choose a reviewer."]);
  expect(find("Checklist, 1 check")).toBeTruthy();
});

it("has room for text of 200%", async () => {
  env.large = true;
  await show();
  await press("At a specific time");
  for (const element of host.querySelectorAll<HTMLElement>("*")) {
    const hasWords = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim());
    if (!hasWords) continue;
    for (let box: HTMLElement | null = element; box && box !== host; box = box.parentElement) {
      expect(box.className).not.toMatch(/\br-(height|maxHeight)-/);
      expect(box.style.height).toBe("");
    }
  }
});
