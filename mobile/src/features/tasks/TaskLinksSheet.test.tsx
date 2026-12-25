// @vitest-environment happy-dom
// U-TASK-10: the sheet with the linked tasks: what it shows, a failure, and an answer that comes too late.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TaskLinksSheet, type TaskLinksSheetProps } from "./TaskLinksSheet";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn() }, push: vi.fn() }));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("../../client", () => ({ client: env.client, NativeApiError: class extends Error {} }));
vi.mock("../inbox/TaskBlockers", () => ({
  TaskBlockers: ({ taskId }: { taskId: string }) => createElement("p", {}, `Blockers of ${taskId}`),
}));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children }: { open: boolean; title: string; children?: ReactNode }) =>
    open ? createElement("section", { role: "dialog", "aria-label": `Sheet ${title}` }, children) : null,
}));
vi.mock("../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));

const day = (dueDate: string) => ({ deadlineMode: "all_day", dueDate, dueAt: "", dueTimezone: "" });
const node = (id: string, title: string) => ({
  id, title, status: "todo", ownerId: "o",
  currentCommitment: day("2026-12-24"), originalCommitment: day("2026-12-20"),
});
const answer = (id: string, title: string) => ({ nodes: [node(id, title)], edges: [{ from: id, to: "me" }], nextCursor: "" });

const onClose = vi.fn();
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.client.generation = 1;
  env.client.request.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (more: Partial<TaskLinksSheetProps> = {}) =>
  act(async () =>
    root.render(
      <TaskLinksSheet
        open
        company="c"
        task={{ id: "me", parentId: "" }}
        tasks={[]}
        nameOf={() => "Dev Kulkarni"}
        zone="Asia/Kolkata"
        now={new Date("2026-12-24T12:00:00Z")}
        onClose={onClose}
        {...more}
      />,
    ),
  );
const button = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].find((one) => one.getAttribute("aria-label")!.startsWith(label));

it("names the task, its owner and a moved deadline, and opens it", async () => {
  env.client.request.mockResolvedValue(answer("a", "Order the bolts"));
  await show();
  expect(host.textContent).toContain("Must be finished first");
  expect(host.textContent).toContain("Dev Kulkarni");
  expect(button("Order the bolts")?.getAttribute("aria-label")).toMatch(/, due .+, First .+/);
  await act(async () => button("Order the bolts")!.click());
  expect(onClose).toHaveBeenCalledOnce();
  expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "a", company: "c" } });
});

it("asks for nothing while it is closed, and keeps nothing after it was closed", async () => {
  await show({ open: false });
  expect(env.client.request).not.toHaveBeenCalled();
  env.client.request.mockResolvedValue(answer("a", "Order the bolts"));
  await show();
  expect(host.textContent).toContain("Order the bolts");
  await show({ open: false });
  expect(host.textContent).not.toContain("Order the bolts");
  env.client.request.mockRejectedValue(Object.assign(new Error("You cannot see this task."), { status: 403 }));
  await show();
  expect(host.textContent).toContain("The linked tasks did not load");
  expect(host.textContent).not.toContain("Order the bolts");
});

it("has the open blockers of the task, also without a linked task", async () => {
  env.client.request.mockResolvedValue({ nodes: [], edges: [], nextCursor: "" });
  await show();
  expect(host.textContent).toContain("No linked tasks");
  expect(host.textContent).toContain("Blockers of me");
  await show({ open: false });
  expect(host.textContent).not.toContain("Blockers of me");
});

it("loads again after a failure", async () => {
  env.client.request.mockRejectedValueOnce(new Error("x")).mockResolvedValue(answer("a", "Order the bolts"));
  await show();
  expect(host.textContent).toContain("The linked tasks did not load");
  await act(async () => button("Try again")!.click());
  expect(host.textContent).toContain("Order the bolts");
});

it("does not show the late answer of another company", async () => {
  let release = (_: unknown) => {};
  env.client.request.mockImplementation((path: string) =>
    path.startsWith("/companies/c/")
      ? new Promise((done) => {
          release = done;
        })
      : Promise.resolve(answer("b", "Task of the other company")),
  );
  await show();
  await show({ company: "other" });
  expect(host.textContent).toContain("Task of the other company");
  await act(async () => release(answer("a", "Late and private")));
  expect(host.textContent).not.toContain("Late and private");
});

it("does not show an answer that comes after the session changed", async () => {
  let release = (_: unknown) => {};
  env.client.request.mockReturnValue(
    new Promise((done) => {
      release = done;
    }),
  );
  await show();
  env.client.generation = 2;
  await act(async () => release(answer("a", "Late and private")));
  expect(host.textContent).not.toContain("Late and private");
});
