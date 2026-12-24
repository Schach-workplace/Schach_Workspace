// @vitest-environment happy-dom
// M6-T04.2: the list of goals: the rows, the search, New goal only for people who may make one, and every state.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { GoalsScreen } from "./GoalsScreen";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), router: { push: vi.fn() } }));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: null, retry: async () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ title, subtitle, floating, children }: any) =>
    createElement("main", {}, createElement("h1", {}, title), createElement("h2", {}, subtitle), children, floating),
}));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => await vi.importActual("react-native-web"));

const goal = (id: string, more = {}) => ({
  id, companyId: "c", version: 1, name: "Reduce manufacturing rework", description: "", ownerId: "vikram",
  departmentId: "d", unit: "%", baseline: 8, target: 3, current: 4.8, dueDate: "2027-01-09", taskIds: [],
  currentMeasurementId: "m", measurementCoverageFrom: "2026-10-01T00:00:00Z", legacyObservedCurrent: null,
  legacyObservedUnit: "", ...more,
});
let root: Root;
let host: HTMLElement;
const open = async () => {
  await act(async () => root.render(<GoalsScreen />));
  await act(async () => {});
};
const rows = () => [...host.querySelectorAll('[data-testid="goals-row"]')].map((one) => one.getAttribute("aria-label"));
const search = (words: string) =>
  act(async () => {
    const field = host.querySelector<HTMLInputElement>('[aria-label="Find a goal"]')!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.request.mockResolvedValue({
    goals: [
      goal("a"),
      goal("b", { name: "More partners", unit: "partners", baseline: 0, target: 12, current: 7, departmentId: "", attainment: 58.4 }),
      goal("n", { name: "Fewer accidents", currentMeasurementId: "" }),
    ],
  });
  env.w = {
    company: "c", foreground: true, session: { user: { id: "vikram" } }, refresh: vi.fn(async () => {}),
    work: {
      me: { id: "vikram", role: "head", departmentId: "d" }, departments: [{ id: "d", name: "Manufacturing" }],
      people: [{ id: "vikram", name: "Vikram Shah" }],
    },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("shows every goal with its value, its way and for whom it is", async () => {
  await open();
  expect(host.querySelector("h2")?.textContent).toBe("3 goals");
  expect(rows()).toEqual([
    "Reduce manufacturing rework, 4.8%, 64% of the way, Started at 8%, Target 3%, For Manufacturing",
    "More partners, 7 partners, 58% of the way, Started at 0 partners, Target 12 partners, For Company",
    "Fewer accidents, No result yet, Started at 8%, Target 3%, For Manufacturing",
  ]);
  await act(async () => host.querySelector<HTMLElement>('[data-testid="goals-row"]')!.click());
  expect(env.router.push).toHaveBeenCalledWith({ pathname: "/goals/[id]", params: { company: "c", id: "a" } });
});

it("finds a goal by its name, and says when nothing is found", async () => {
  await open();
  await search("PARTNERS more");
  expect(rows()).toHaveLength(1);
  expect(host.querySelector("h2")?.textContent).toBe("1 of 3 goals");
  await search("nothing like this");
  expect(host.textContent).toContain("Nothing found.");
});

it.each([
  ["founder", true], ["ceo", true], ["admin", true], ["head", true], ["manager", true],
  ["member", false], ["finance", false], ["viewer", false],
])("offers New goal to the right people: %s", async (role, may) => {
  env.w.work.me.role = role;
  env.request.mockResolvedValue({ goals: null });
  await open();
  expect(host.textContent).toContain("No goals yet");
  const button = host.querySelector<HTMLElement>('[data-testid="goals-new"]');
  expect(!!button).toBe(may);
  if (!button) return;
  await act(async () => button.click());
  expect(env.router.push).toHaveBeenCalledWith({ pathname: "/goals/form", params: { company: "c" } });
});

it("offers Try again when the goals did not load", async () => {
  env.request.mockRejectedValueOnce(new NativeApiError(503, "unavailable", "Later"));
  await open();
  expect(host.textContent).toContain("The goals did not load");
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Try again"]')!.click());
  await act(async () => {});
  expect(rows()).toHaveLength(3);
});
