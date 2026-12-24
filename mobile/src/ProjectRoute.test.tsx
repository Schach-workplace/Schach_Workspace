// @vitest-environment happy-dom
// C-PROJ-05: the project route checks company and session. The sparkles icon is tested with the page, in
// features/projects/ProjectDetailScreen.test.tsx.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import ProjectRoute from "./app/project/[id]";
const s = vi.hoisted(() => ({ w: {} as any, params: {} as any }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => s.params,
  useFocusEffect: (fn: () => void) => useEffect(fn, [fn]),
  Redirect: ({ href }: { href: string }) =>
    createElement("span", {}, "Redirect " + href),
}));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => s.w }));
vi.mock("./features/shell/PageFrame", () => ({
  PageFrame: ({ children }: { children: ReactNode }) => createElement("main", {}, children),
}));
vi.mock("./ui/Loading", () => ({
  Loading: ({ label }: { label: string }) => createElement("span", {}, label),
}));
vi.mock("./ProjectScreen", () => ({
  ProjectTools: () => createElement("span", {}, "Old sheet"),
}));
vi.mock("./features/projects/ProjectDetailScreen", () => ({
  ProjectDetailScreen: ({ id, milestone, tools }: { id: string; milestone?: string; tools: (props: object) => ReactNode }) =>
    createElement("span", {}, "Independent current project " + id, milestone ? " milestone " + milestone : "", tools({})),
}));
let r: Root, c: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  c = document.createElement("div");
  r = createRoot(c);
  s.params = { id: "beyond-page", company: "co" };
  s.w = {
    company: "co",
    session: { user: { id: "actor" } },
    foreground: true,
    work: {},
    policyEpoch: 1,
  };
});
afterEach(async () => {
  await act(() => r.unmount());
});
it("opens a company-qualified project independently of bootstrap lists", async () => {
  await act(() => r.render(createElement(ProjectRoute)));
  expect(c.textContent).toContain("Independent current project beyond-page");
  expect(c.textContent).toContain("Old sheet");
  expect(c.textContent).not.toContain("milestone");
});
it("opens the milestone of a link", async () => {
  s.params.milestone = "m1";
  await act(() => r.render(createElement(ProjectRoute)));
  expect(c.textContent).toContain("Independent current project beyond-page milestone m1");
});
it("rejects a project route belonging to another company", async () => {
  s.params.company = "other";
  await act(() => r.render(createElement(ProjectRoute)));
  expect(c.textContent).toContain("Redirect /(tabs)/work");
  expect(c.textContent).not.toContain("Independent current project");
});
it("opens the sign-in without a session", async () => {
  s.w.session = null;
  await act(() => r.render(createElement(ProjectRoute)));
  expect(c.textContent).toBe("Redirect /login");
});
it("holds project details behind foreground authorization", async () => {
  s.w.foreground = false;
  await act(() => r.render(createElement(ProjectRoute)));
  expect(c.textContent).toContain("Checking your access");
  expect(c.textContent).not.toContain("Independent current project");
});
