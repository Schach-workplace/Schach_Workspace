// @vitest-environment happy-dom
// C-INBOX-03: the open blockers of one task, or a text that there are none.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TaskBlockers } from "./TaskBlockers";

const env = vi.hoisted(() => ({
  w: { company: "c", policyEpoch: 1, attentionEpoch: 0, session: { user: { id: "me" } } },
  request: vi.fn(),
  sheet: vi.fn(),
  client: { generation: 1, request: (..._all: unknown[]): unknown => undefined },
}));
vi.mock("../../client", () => ({ client: env.client }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("./InboxItemSheet", () => ({
  InboxItemSheet: (props: object) => {
    env.sheet(props);
    return null;
  },
}));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return { icons: new Proxy({}, { get: (_target, name) => (made[String(name)] ??= () => createElement("i")) }) };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
  };
});

const blocker = { id: "a", title: "Pour the slab", ownerName: "Vikram Shah" };
const ROW = "Pour the slab, Blocked, still yours to solve, Vikram Shah";
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.request.mockReset();
  env.client.request = env.request;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));
const show = () => act(async () => root.render(<TaskBlockers taskId="t" />));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);

it("asks only for the open blockers of this task, in all pages", async () => {
  env.request
    .mockResolvedValueOnce({ items: [blocker], hasMore: true, cursor: "next" })
    .mockResolvedValueOnce({ items: [blocker, { ...blocker, id: "b", title: "Bring the crane" }], hasMore: false });
  await show();
  const asked = env.request.mock.calls.map(([path]) => Object.fromEntries(new URLSearchParams(path.split("?")[1])));
  expect(asked[0]).toEqual({ state: "open", decisionsOnly: "false", limit: "100", sourceKind: "task", sourceId: "t", kind: "blocker" });
  expect(asked[1].cursor).toBe("next");
  expect(host.querySelectorAll('[data-testid="task-blocker"]')).toHaveLength(2);
  expect(find(ROW)).not.toBeNull();
});

it("says when there are none", async () => {
  env.request.mockResolvedValue({ items: null });
  await show();
  expect(host.textContent).toBe("Task blockersNo open blockers");
});

it("opens the actions of a blocker, and reads the list again after them", async () => {
  env.request.mockResolvedValue({ items: [blocker] });
  await show();
  await act(async () => find("More for Pour the slab")!.click());
  const props = env.sheet.mock.lastCall![0] as { item: { id: string }; onChanged: () => void };
  expect(props.item.id).toBe("a");
  env.request.mockResolvedValue({ items: [] });
  await act(async () => props.onChanged());
  expect(host.textContent).toBe("Task blockersNo open blockers");
});

it("does not say that there are none when the server did not answer", async () => {
  env.request.mockRejectedValue(new Error("Broken"));
  await show();
  expect(host.textContent).toContain("Open blockers could not be loaded.");
  expect(host.textContent).not.toContain("No open blockers");
  env.request.mockResolvedValue({ items: [blocker] });
  await act(async () => find("Load open blockers again")!.click());
  expect(find(ROW)).not.toBeNull();
});
