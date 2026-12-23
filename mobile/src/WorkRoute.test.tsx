// @vitest-environment happy-dom
// M4-T04.4: the addresses of the task list. Home, a project and Ask AI ask for a new task with create=1.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MyWork from "./app/(tabs)/my-work";
import WorkRoute from "./app/(tabs)/work";
import NewTaskRoute from "./app/task/new";

const env = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  w: {} as Record<string, unknown>,
  router: { push: vi.fn(), setParams: vi.fn() },
}));
vi.mock("expo-router", () => ({
  Redirect: ({ href }: { href: string }) => createElement("p", {}, `to ${href}`),
  router: env.router,
  useLocalSearchParams: () => env.params,
  useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
}));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("./features/tasks/TaskListScreen", () => ({
  TaskListScreen: ({ start = "all", late = false }: { start?: string; late?: boolean }) =>
    createElement("p", {}, late ? `${start}, late only` : start),
}));

vi.mock("./features/tasks/NewTaskScreen", () => ({
  NewTaskScreen: ({ project = "none" }: { project?: string }) => createElement("p", {}, `form, project ${project}`),
}));

let root: Root;
let host: HTMLElement;
const workspace = (role = "member", foreground = true) => ({ company: "c", foreground, work: { me: { role } } });
const show = (page = WorkRoute) => act(async () => root.render(createElement(page)));
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.params = {};
  env.w = workspace();
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("opens All tasks, and My tasks at the other address", async () => {
  await show();
  expect(host.textContent).toBe("all");
  expect(env.router.push).not.toHaveBeenCalled();
  await show(MyWork);
  expect(host.textContent).toBe("mine");
});

it("opens the new task once the access is sure, and takes the request away first", async () => {
  env.params = { company: "c", create: "1", project: "p_1" };
  env.w = workspace("member", false);
  await show();
  expect(env.router.push).not.toHaveBeenCalled();
  env.w = workspace();
  await show();
  expect(env.router.push).toHaveBeenCalledExactlyOnceWith({ pathname: "/task/new", params: { company: "c", project: "p_1" } });
  expect(env.router.setParams).toHaveBeenCalledWith({ create: "", project: "" });
  expect(env.router.setParams.mock.invocationCallOrder[0]).toBeLessThan(env.router.push.mock.invocationCallOrder[0]);
});

it("opens the late tasks for Home, but not with the link of another company", async () => {
  env.params = { company: "other", view: "late" };
  await show();
  expect(host.textContent).toBe("all");
  env.params = { company: "c", view: "late" };
  await show();
  expect(host.textContent).toBe("all, late only");
  expect(env.router.setParams).toHaveBeenLastCalledWith({ view: "" });
});

it("does not open a new task for a viewer or for another company", async () => {
  env.params = { company: "c", create: "1" };
  env.w = workspace("viewer");
  await show();
  env.params = { company: "other", create: "1" };
  env.w = workspace();
  await show();
  expect(env.router.push).not.toHaveBeenCalled();
  expect(env.router.setParams).toHaveBeenCalledTimes(2);
});

it("opens the task form, also for a project, but not for another company or without a session", async () => {
  env.w = { ...workspace(), session: {} };
  env.params = { company: "c" };
  await show(NewTaskRoute);
  expect(host.textContent).toBe("form, project none");
  env.params = { company: "c", project: "p_1" };
  await show(NewTaskRoute);
  expect(host.textContent).toBe("form, project p_1");
  env.params = { company: "other", project: "p_1" };
  await show(NewTaskRoute);
  expect(host.textContent).toBe("to /(tabs)/work");
  env.w = { ...workspace(), session: null, restoring: false };
  await show(NewTaskRoute);
  expect(host.textContent).toBe("to /login");
});
