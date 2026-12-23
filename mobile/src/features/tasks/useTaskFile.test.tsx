// @vitest-environment happy-dom
// C-TASK-18: sharing the shown tasks as a table file. The import has its tests in TaskCsv.test.tsx,
// which runs the same hook through the old page.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TaskCsvTask } from "../../taskCsvModel";
import { useShareTasks, type ShareTasksResult } from "./useTaskFile";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  client: { request: vi.fn(), generation: 1, endpoint: "https://s.example" },
  files: {} as Record<string, string>,
  sent: "",
  sentName: "",
  share: vi.fn(),
  shareAvailable: vi.fn(async () => true),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "uuid" }));
vi.mock("expo-document-picker", () => ({}));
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
  }
  return { File, Directory, Paths: { cache: { uri: "cache:" } } };
});
vi.mock("../../client", () => ({ client: env.client, NativeApiError: class extends Error {} }));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../../execution", () => ({ useExecutionRead: vi.fn() }));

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
  const me = { id: "me", name: "Meera", email: "me@x.co", role: "viewer", active: true, departmentId: "d1" };
  Object.assign(env, { files: {}, sent: "", sentName: "" });
  env.w = {
    company: "c",
    session: { user: { id: "me" } },
    work: { me, company: { id: "c", timezone: "UTC" }, people: [me], departments: [{ id: "d1", name: "Design" }] },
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
