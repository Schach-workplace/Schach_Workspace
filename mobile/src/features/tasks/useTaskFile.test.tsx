// @vitest-environment happy-dom
// C-TASK-18: sharing the shown tasks as a table file, and the import of tasks from a file.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import type { TaskCsvTask } from "../../taskCsvModel";
import { useShareTasks, useTaskFile, type ShareTasksResult } from "./useTaskFile";

const env = vi.hoisted(() => ({
  // Like NativeApiError of client.ts
  Refused: class extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
      public rows: { row: number; message: string }[] = [],
    ) {
      super(message);
    }
  },
  w: {} as Record<string, unknown>,
  refresh: vi.fn(async () => {}),
  projects: {} as Record<string, unknown>,
  projectPaths: [] as string[],
  pick: vi.fn(),
  deleted: [] as string[],
  client: { request: vi.fn(), generation: 1, endpoint: "https://s.example" },
  files: {} as Record<string, string>,
  sent: "",
  sentName: "",
  share: vi.fn(),
  shareAvailable: vi.fn(async () => true),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "uuid" }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: env.pick }));
vi.mock("expo-sharing", () => ({ shareAsync: env.share, isAvailableAsync: env.shareAvailable }));
vi.mock("expo-file-system", () => {
  type Part = string | { uri: string };
  const join = (parts: Part[]) => parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
  class Directory {
    uri: string;
    exists = true;
    constructor(...parts: Part[]) {
      this.uri = join(parts);
    }
    create() {}
    delete() {
      for (const name of Object.keys(env.files)) if (name.startsWith(this.uri + "/")) delete env.files[name];
    }
  }
  class File {
    uri: string;
    constructor(...parts: Part[]) {
      this.uri = join(parts);
    }
    create() {}
    write(text: string) {
      env.files[this.uri] = text;
    }
    get exists() {
      return this.uri in env.files;
    }
    async text() {
      return env.files[this.uri];
    }
    delete() {
      env.deleted.push(this.uri);
      delete env.files[this.uri];
    }
  }
  return { File, Directory, Paths: { cache: { uri: "cache:" } } };
});
vi.mock("../../client", () => ({ client: env.client, NativeApiError: env.Refused }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string, enabled: boolean) => {
    if (enabled) env.projectPaths.push(path);
    return env.projects;
  },
}));

const task = (id: string, title: string): TaskCsvTask => ({
  id,
  code: `T-${id}`,
  title,
  status: "todo",
  ownerId: "me",
  reviewerId: "",
  departmentId: "d1",
  projectId: `p${id}`,
  dueDate: "2026-12-26",
  deadlineMode: "all_day",
  dueAt: "",
  dueTimezone: "",
  originalDueAt: "",
  originalDueDate: "2026-12-26",
  description: "",
  version: 1,
  requiresApproval: false,
  attachments: [],
});

let root: Root;
let file: ReturnType<typeof useShareTasks>;
function Probe() {
  const state = useShareTasks();
  useLayoutEffect(() => {
    file = state;
  });
  return null;
}
const share = async (tasks: TaskCsvTask[]) => {
  let result: ShareTasksResult | undefined;
  await act(async () => {
    result = await file.share(tasks);
  });
  return result;
};

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllBusinessAttempts();
  const me = { id: "me", name: "Meera", email: "me@x.co", role: "viewer", active: true, departmentId: "d1" };
  const head = { id: "head", name: "Head", email: "head@x.co", role: "head", active: true, departmentId: "d1" };
  Object.assign(env, { files: {}, sent: "", sentName: "", deleted: [], projectPaths: [] });
  env.projects = { ready: true, data: { projects: [{ id: "p1", name: "Launch", departmentId: "d1" }] } };
  env.refresh.mockClear();
  env.pick.mockReset();
  env.w = {
    company: "c",
    session: { user: { id: "me" } },
    refresh: env.refresh,
    work: {
      me,
      company: { id: "c", timezone: "UTC" },
      people: [me, head],
      departments: [{ id: "d1", name: "Design", headId: "head" }],
    },
  };
  env.client.generation = 1;
  env.client.request.mockReset().mockResolvedValue({ projects: [{ id: "p1", name: "Launch" }] });
  env.shareAvailable.mockReset().mockResolvedValue(true);
  env.share.mockReset().mockImplementation(async (uri: string) => {
    env.sentName = uri;
    env.sent = env.files[uri];
  });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("shares exactly the given tasks, also for a viewer, and leaves no file behind", async () => {
  expect(await share([task("2", "Second"), task("1", "First")])).toEqual({ shared: true });
  expect(env.sentName).toMatch(/^cache:\/task-csv-uuid\/workspace-tasks-\d{4}-\d{2}-\d{2}\.csv$/);
  const lines = env.sent.trim().split(/\r?\n/);
  expect(lines).toHaveLength(3);
  expect(lines[1]).toContain("Second");
  expect(lines[2]).toContain("First");
  expect(lines[2]).toContain("Launch");
  expect(env.files).toEqual({});
  expect(file.busy).toBe(false);
});

// Found on the phone (25 December 2026): the menu stayed open after the share page
it("says that the file went out when the access was read again behind the share page", async () => {
  env.share.mockImplementationOnce(async () => {
    env.client.generation = 2;
  });
  expect(await share([task("1", "First")])).toEqual({ shared: true });
});

it("tells just before the share page opens, and not when nothing can be shared", async () => {
  const beforePage = vi.fn(() => expect(env.share).not.toHaveBeenCalled());
  await act(async () => void (await file.share([task("1", "First")], beforePage)));
  expect(beforePage).toHaveBeenCalledTimes(1);
  expect(env.share).toHaveBeenCalledTimes(1);
  env.client.request.mockRejectedValueOnce(new Error("No answer"));
  await act(async () => void (await file.share([task("1", "First")], beforePage)));
  expect(beforePage).toHaveBeenCalledTimes(1);
});

it("makes a formula in a title harmless", async () => {
  await share([task("1", "=HYPERLINK(1)")]);
  expect(env.sent).toContain("'=HYPERLINK(1)");
});

it("reads all pages of the projects, so that no name is missing", async () => {
  env.client.request
    .mockResolvedValueOnce({ projects: [{ id: "p1", name: "Launch" }], nextCursor: "a b" })
    .mockResolvedValueOnce({ projects: [{ id: "p2", name: "Harbour" }], nextCursor: "" });
  await share([task("2", "Second")]);
  expect(env.client.request.mock.calls).toEqual([
    ["/companies/c/projects"],
    ["/companies/c/projects?cursor=a%20b"],
  ]);
  expect(env.sent).toContain("Harbour");
});

it("gives the reason when the phone or the server refuses, and leaves no file behind", async () => {
  env.share.mockRejectedValueOnce(new Error("Share sheet failed"));
  expect(await share([task("1", "First")])).toEqual({ shared: false, error: new Error("Share sheet failed") });
  expect(env.files).toEqual({});
  env.shareAvailable.mockResolvedValueOnce(false);
  expect(await share([task("1", "First")])).toMatchObject({ shared: false, error: expect.any(Error) });
  env.client.request.mockRejectedValueOnce(new Error("No answer"));
  expect(await share([task("1", "First")])).toEqual({ shared: false, error: new Error("No answer") });
});

it("stops without a word when the company changes while the projects are read", async () => {
  env.client.request.mockImplementationOnce(async () => {
    env.client.generation = 2;
    return { projects: [] };
  });
  expect(await share([task("1", "First")])).toEqual({ shared: false });
  expect(env.share).not.toHaveBeenCalled();
});

it("makes one file for a double tap", async () => {
  await act(async () => {
    const first = file.share([task("1", "First")]);
    expect(await file.share([task("1", "First")])).toEqual({ shared: false });
    await first;
  });
  expect(env.share).toHaveBeenCalledOnce();
});

// The import
const HEADER = "Title,Owner email,Department,Due date";
const TWO = `${HEADER}\nFirst,,,2026-10-20\nSecond,head@x.co,Design,2026-10-21\n`;
const DONE = { ok: true, created: 2, ids: ["a", "b"] };
let tasks: ReturnType<typeof useTaskFile>;
function ImportProbe() {
  const state = useTaskFile([]);
  useLayoutEffect(() => {
    tasks = state;
  });
  return null;
}
async function openImport(role = "member") {
  (env.w.work as { me: { role: string } }).me.role = role;
  await act(async () => root.render(<ImportProbe />));
  env.client.request.mockReset();
}
async function choose(text: string, size = text.length) {
  env.files["cache:/picked.csv"] = text;
  env.pick.mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: "cache:/picked.csv", name: "tasks.csv", size }],
  });
  await act(async () => tasks.choose());
}
const confirmImport = () => act(async () => tasks.confirmImport());

it("lets a viewer neither choose a file nor share the sample", async () => {
  await openImport("viewer");
  expect(tasks.editable).toBe(false);
  await choose(TWO);
  await act(async () => tasks.shareTemplate());
  await confirmImport();
  expect(env.pick).not.toHaveBeenCalled();
  expect(env.share).not.toHaveBeenCalled();
  expect(env.client.request).not.toHaveBeenCalled();
});

it("waits for the projects that this person may read", async () => {
  env.projects = { ready: false, error: "Company access is unavailable.", denied: true };
  await openImport();
  expect(env.projectPaths).toContain("/projects");
  expect(tasks.ready).toBe(false);
  expect(tasks.projects.error).toBe("Company access is unavailable.");
  await choose(TWO);
  await act(async () => tasks.shareTemplate());
  expect(env.pick).not.toHaveBeenCalled();
  expect(env.share).not.toHaveBeenCalled();
});

it("shares the sample file and leaves no file behind", async () => {
  await openImport();
  await act(async () => tasks.shareTemplate());
  expect(env.sentName).toBe("cache:/task-csv-uuid/workspace-task-template.csv");
  expect(env.sent).toContain("Owner email");
  expect(env.files).toEqual({});
});

// Found on the emulator (26 December 2026): the file chooser is another app, so the access was read again, and the
// chosen file was dropped without a word
it("takes the chosen file although the access was read again meanwhile", async () => {
  await openImport();
  env.files["cache:/picked.csv"] = TWO;
  env.pick.mockImplementationOnce(async () => {
    env.client.generation += 1;
    return { canceled: false, assets: [{ uri: "cache:/picked.csv", name: "tasks.csv", size: TWO.length }] };
  });
  await act(async () => tasks.choose());
  expect(tasks.rows.map(({ title }) => title)).toEqual(["First", "Second"]);
});

it("drops the chosen file when another company is open meanwhile", async () => {
  await openImport();
  const company = env.w.company;
  env.files["cache:/picked.csv"] = TWO;
  let pick = (_: unknown) => {};
  env.pick.mockReturnValueOnce(new Promise((done) => (pick = done)));
  await act(async () => void tasks.choose());
  env.w.company = "other";
  await act(async () => root.render(<ImportProbe />));
  await act(async () => pick({ canceled: false, assets: [{ uri: "cache:/picked.csv", name: "tasks.csv", size: TWO.length }] }));
  expect(tasks.rows).toEqual([]);
  expect(env.deleted).toContain("cache:/picked.csv");
  env.w.company = company;
});

it("shows the tasks of a file first and sends them only after the confirmation", async () => {
  await openImport();
  await choose(TWO);
  expect(env.pick).toHaveBeenCalledWith(expect.objectContaining({ copyToCacheDirectory: true, multiple: false }));
  expect(env.deleted).toContain("cache:/picked.csv"); // the copy of the picker
  expect(tasks.rows.map(({ title }) => title)).toEqual(["First", "Second"]);
  expect(env.client.request).not.toHaveBeenCalled();
  env.client.request.mockResolvedValueOnce(DONE);
  await confirmImport();
  expect(env.client.request).toHaveBeenCalledOnce();
  const [path, method, body] = env.client.request.mock.calls[0];
  expect([path, method]).toEqual(["/companies/c/tasks/import", "POST"]);
  expect(Object.keys(body).sort()).toEqual(["retryKey", "rows"]);
  expect(body.retryKey).toBe("uuid");
  expect(body.rows).toMatchObject([
    { title: "First", ownerId: "me", reviewerId: "head", departmentId: "d1" },
    { title: "Second", ownerId: "head", reviewerId: "", departmentId: "d1" },
  ]);
  expect(env.refresh).toHaveBeenCalledWith("tasks");
  expect(tasks.notice).toBe("Imported 2 tasks.");
  expect([tasks.rows, tasks.canImport]).toEqual([[], false]);
});

it("names the row that is wrong and refuses a large file", async () => {
  await openImport();
  await choose(`${HEADER}\nFirst,nobody@x.co,,2026-10-20\n`);
  expect(tasks.error).toBe('Row 2: Owner email "nobody@x.co" is not an active person in this company.');
  expect(tasks.canImport).toBe(false);
  await choose(TWO, 2_000_001);
  expect(tasks.error).toBe("Choose a CSV smaller than 2 MB.");
  expect(tasks.canImport).toBe(false);
  expect(env.files).toEqual({});
});

it("does nothing when no file was chosen", async () => {
  await openImport();
  env.pick.mockResolvedValueOnce({ canceled: true, assets: null });
  await act(async () => tasks.choose());
  expect([tasks.rows, tasks.error, tasks.canImport]).toEqual([[], "", false]);
});

it("shows the rows that the server refused and sends the same body and key again", async () => {
  await openImport();
  await choose(TWO);
  env.client.request.mockRejectedValueOnce(
    new env.Refused(422, "invalid_import", "No rows were imported.", [
      { row: 2, message: "Reviewer is outside your scope." },
    ]),
  );
  await confirmImport();
  expect(tasks.error).toBe("No rows were imported.");
  expect(tasks.rowErrors).toEqual(["Row 3: Reviewer is outside your scope."]);
  expect(tasks.unanswered).toBe(true);
  // Another file cannot take the place of an import that may exist
  env.pick.mockClear();
  await choose(`${HEADER}\nOther,,,2026-10-20\n`);
  expect(env.pick).not.toHaveBeenCalled();
  env.client.request.mockResolvedValueOnce(DONE);
  await confirmImport();
  const [first, second] = env.client.request.mock.calls;
  expect(second).toEqual(first);
  expect(tasks.notice).toBe("Imported 2 tasks.");
  expect(tasks.unanswered).toBe(false);
});

it("forgets an import without an answer only when the person says so", async () => {
  await openImport();
  await choose(TWO);
  env.client.request.mockRejectedValueOnce(new Error("Network request failed"));
  await confirmImport();
  expect(tasks.error).toBe("Network request failed");
  expect(tasks.unanswered).toBe(true);
  await act(async () => tasks.abandon());
  expect([tasks.unanswered, tasks.rows, tasks.error]).toEqual([false, [], ""]);
  await choose(`${HEADER}\nOther,,,2026-10-20\n`);
  expect(tasks.rows.map(({ title }) => title)).toEqual(["Other"]);
});

it("keeps no import after a refusal of the rights", async () => {
  await openImport();
  await choose(TWO);
  env.client.request.mockRejectedValueOnce(new env.Refused(403, "forbidden", "You may not do this."));
  await confirmImport();
  expect(tasks.error).toBe("You may not do this.");
  expect(tasks.unanswered).toBe(false);
});

it("says nothing about an import that ends after the company changed", async () => {
  await openImport();
  await choose(TWO);
  env.client.request.mockImplementationOnce(async () => {
    env.client.generation++;
    return DONE;
  });
  await confirmImport();
  expect(tasks.notice).toBe("");
  expect(env.refresh).not.toHaveBeenCalled();
});
