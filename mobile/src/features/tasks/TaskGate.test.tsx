// @vitest-environment happy-dom
// Phone finding 100: the file chooser is another app, and the page of the import has to be there when it comes back.
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskGate, type TaskGateProps } from "./TaskGate";

const env = vi.hoisted(() => ({ w: {} as Record<string, unknown>, params: {} as Record<string, string> }));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return {
    Redirect: ({ href }: { href: string }) => <p>to {href}</p>,
    useFocusEffect: (effect: () => () => void) => useEffect(effect, [effect]),
    useLocalSearchParams: () => env.params,
  };
});
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({ PageFrame: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../../ui/Loading", () => ({ Loading: ({ label }: { label: string }) => <p>{label}</p> }));

const HERE = { company: "c1", session: { user: { id: "u1" } }, policyEpoch: 1, foreground: true, work: {} };
const AWAY = { ...HERE, foreground: false, work: null };
let made = 0;
function Page() {
  const [number] = useState(() => ++made);
  return <p>page {number}</p>;
}
const gate = (page: TaskGateProps["page"]) => (
  <TaskGate page={page} title="Page">
    {() => <Page />}
  </TaskGate>
);

let root: Root;
let place: HTMLElement;
const show = (w: Record<string, unknown>, page: TaskGateProps["page"]) => {
  env.w = w;
  act(() => root.render(gate(page)));
  return place.textContent;
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  place = document.createElement("div");
  root = createRoot(place);
});
afterEach(() => {
  act(() => root.unmount());
  made = 0;
  env.params = {};
});

describe("TaskGate, another app is on top", () => {
  it("keeps the page of the import, so that a chosen file finds it", () => {
    expect(show(HERE, "/task/import")).toBe("page 1");
    expect(show(AWAY, "/task/import")).toBe("page 1");
    expect(show(HERE, "/task/import")).toBe("page 1");
  });

  it("starts the import anew when the rights changed meanwhile", () => {
    show(HERE, "/task/import");
    expect(show({ ...AWAY, policyEpoch: 2 }, "/task/import")).toBe("Checking your access");
    expect(show({ ...HERE, policyEpoch: 2 }, "/task/import")).toBe("page 2");
  });

  it("shows nothing of the import before the access was checked once", () => {
    expect(show(AWAY, "/task/import")).toBe("Checking your access");
  });

  it("takes the page of a task away as before", () => {
    env.params = { id: "t1", company: "c1" };
    expect(show(HERE, "/task/[id]")).toBe("page 1");
    expect(show(AWAY, "/task/[id]")).toBe("Checking your access");
  });
});
