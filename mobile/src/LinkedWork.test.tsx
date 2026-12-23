// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import LinkedWork from "./LinkedWork";
const env = vi.hoisted(() => ({
  request: vi.fn(),
  push: vi.fn(),
  source: vi.fn(),
  recordEpoch: 1,
  user: "requester",
  scope: "personal",
}));
vi.mock("./client", () => ({ client: { request: env.request } }));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: "c", foreground: true, recordEpoch: env.recordEpoch,
    session: { user: { id: env.user } },
    work: { me: { role: "member" }, financeScope: env.scope },
  }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress }: any) =>
    createElement("button", { onClick: onPress }, title),
}));
vi.mock("react-native", () => ({
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
}));
afterEach(() => {
  env.request.mockReset();
  env.user = "requester";
  env.scope = "personal";
  env.push.mockReset();
  env.source.mockReset();
  vi.useRealTimers();
});
it("opens authorized expenses independently and removes stale amounts on a lost source, switch or failure", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const visible = { expenses: [{ id: "e", title: "Paper", currency: "INR", status: "draft", amountMinor: 3210 }] };
  const list = vi.fn().mockResolvedValue(visible);
  env.request.mockImplementation(async (path) => path.endsWith("/expense-links") ? list() : { tasks: [], tabs: [] });
  const node = document.createElement("div");
  const root = createRoot(node);
  const render = () => act(async () => root.render(<LinkedWork conversation="a" onSource={env.source} />));
  const tick = () => act(async () => vi.advanceTimersByTimeAsync(15000));
  try {
    await render();
    expect(env.request).toHaveBeenCalledWith("/companies/c/conversations/a/expense-links");
    expect(node.textContent).toContain("draft · ₹32.10");
    await act(async () => [...node.querySelectorAll("button")].find((b) => b.textContent === "Open expense: Paper")!.click());
    expect(env.push).toHaveBeenCalledWith({ pathname: "/expense/[id]", params: { company: "c", id: "e" } });
    list.mockResolvedValueOnce({ expenses: [] });
    await tick();
    expect(node.textContent).not.toContain("Paper");
    await tick();
    list.mockRejectedValueOnce(Error("Private Paper"));
    await tick();
    expect(node.textContent).not.toContain("Paper");
    expect(node.textContent).toContain("Could not refresh linked expenses");
    await tick();
    let finish!: (v: unknown) => void;
    list.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await tick();
    env.user = "other";
    list.mockResolvedValue({ expenses: [] });
    await render();
    expect(node.textContent).not.toContain("₹32.10");
    await act(async () => finish(visible));
    expect(node.textContent).not.toContain("Paper");
    env.scope = "none";
    list.mockClear();
    await render();
    await tick();
    expect(list).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps cards while a poll is pending, withholds them on an access or room change or an empty answer, and routes precise authorized task/source", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  let title = "Current task";
  let sources: any[] = [
    { messageId: "s", revision: 1, currentRevision: 2, outOfDate: true },
  ];
  let release: (v: any) => void = () => {};
  let delay = false;
  env.request.mockImplementation(async (path) =>
    path.endsWith("/sources")
      ? delay
        ? new Promise((r) => (release = r))
        : { sources }
      : {
          tasks: [
            {
              id: "t",
              title,
              status: "in_review",
              dueDate: "2026-10-12",
            },
          ],
        },
  );
  const container = document.createElement("div");
  const root = createRoot(container);
  const click = async (title: string) =>
    act(async () =>
      [...container.querySelectorAll("button")]
        .find((b) => b.textContent === title)!
        .click(),
    );
  try {
    await act(async () =>
      root.render(<LinkedWork conversation="a" onSource={env.source} />),
    );
    expect(container.textContent).toContain("Source changed");
    await click("Open task: Current task");
    expect(env.push).toHaveBeenCalledWith({
      pathname: "/task/[id]",
      params: { id: "t", company: "c", conversationId: "a" },
    });
    await click("Open current source");
    expect(env.source).toHaveBeenCalledWith("s");
    title = "Updated linked task";
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(container.textContent).toContain("Updated linked task");
    expect(container.textContent).not.toContain("Current task");
    delay = true;
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    // Batch 2 (T049): no blank while the poll is pending.
    expect(container.textContent).toContain("Updated linked task");
    // A change of access withholds the cards until they are authorized again.
    env.recordEpoch = 2;
    await act(async () =>
      root.render(<LinkedWork conversation="a" onSource={env.source} />),
    );
    expect(container.textContent).not.toContain("Updated linked task");
    await act(async () => release({ sources }));
    expect(container.textContent).toContain("Updated linked task");
    // Another room never shows them.
    await act(async () =>
      root.render(<LinkedWork conversation="b" onSource={env.source} />),
    );
    expect(container.textContent).not.toContain("Updated linked task");
    sources = [];
    await act(async () => release({ sources }));
    expect(container.textContent).not.toContain("Updated linked task");
  } finally {
    env.recordEpoch = 1;
    await act(async () => root.unmount());
  }
});

it.each(["task", "source"])(
  "does not disclose a linked record after independent %s access is denied",
  async (lane) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    env.request.mockImplementation(async (path) => {
      if (
        (lane === "task" && path.endsWith("/work-links")) ||
        (lane === "source" && path.endsWith("/sources"))
      )
        throw Error("Current access denied");
      return path.endsWith("/sources")
        ? { sources: [{ messageId: "secret-source" }] }
        : { tasks: [{ id: "t", title: "Private linked task" }] };
    });
    const c = document.createElement("div");
    const root = createRoot(c);
    try {
      await act(async () =>
        root.render(<LinkedWork conversation="a" onSource={env.source} />),
      );
      expect(c.textContent).not.toContain("Private linked task");
      expect(c.textContent).not.toContain("secret-source");
      expect(c.textContent).toContain("Current access denied");
    } finally {
      await act(async () => root.unmount());
    }
  },
);

it("drops the linked work and the tabs when the room is refused at the next poll", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  let refused = false;
  env.request.mockImplementation(async (path: string) => {
    if (refused) throw Object.assign(new Error("Server answer"), { status: path.endsWith("/tabs") ? 403 : 404 });
    if (path.endsWith("/tabs"))
      return { tabs: [{ id: "p", position: 0, state: "available", kind: "project", targetId: "prj", canRemove: false, project: { id: "prj", name: "Apollo", status: "active" } }] };
    if (path.endsWith("/sources")) return { sources: [{ messageId: "s", revision: 1, currentRevision: 1, outOfDate: false }] };
    return { tasks: [{ id: "t", title: "Private linked task", status: "todo", dueDate: "" }], expenses: [] };
  });
  const c = document.createElement("div");
  const root = createRoot(c);
  try {
    await act(async () => root.render(<LinkedWork conversation="a" onSource={env.source} />));
    expect(c.textContent).toContain("Private linked task");
    expect(c.textContent).toContain("Apollo");
    refused = true;
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(c.textContent).not.toContain("Private linked task");
    expect(c.textContent).not.toContain("Apollo");
    expect(c.textContent!.split("This is not available any more.")).toHaveLength(3);
  } finally {
    await act(async () => root.unmount());
  }
});

it("lists room tabs with one uniform unavailable label, pins linked work and removes own tabs", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let tabs: any[] = [
    { id: "own", position: 0, state: "available", kind: "task", targetId: "pinned", canRemove: true, task: { id: "pinned", title: "Pinned plan", status: "todo" } },
    { id: "hidden", position: 1, state: "unavailable", canRemove: false, kind: "task", targetId: "secret-task", task: { id: "secret-task", title: "Secret title" } },
  ];
  env.request.mockImplementation(async (path: string, method?: string, body?: any) => {
    if (path === "/companies/c/conversations/a/tabs" && method === "POST") {
      tabs = [...tabs, { id: "new", position: 2, state: "available", kind: "task", targetId: body.targetId, canRemove: true, task: { id: body.targetId, title: "Linked", status: "todo" } }];
      return { tab: tabs[2] };
    }
    if (path.endsWith("/tabs/own") && method === "DELETE") {
      tabs = tabs.filter((t) => t.id !== "own");
      return { ok: true };
    }
    if (path.endsWith("/tabs")) return { tabs };
    if (path.endsWith("/sources")) return { sources: [{ messageId: "s", revision: 1, currentRevision: 1, outOfDate: false }] };
    return { tasks: [{ id: "t", title: "Linked", status: "todo", dueDate: "" }] };
  });
  const c = document.createElement("div");
  const root = createRoot(c);
  const click = async (title: string) =>
    act(async () => [...c.querySelectorAll("button")].find((b) => b.textContent === title)!.click());
  try {
    await act(async () => root.render(<LinkedWork conversation="a" onSource={env.source} />));
    expect(c.textContent).toContain("Task: Pinned plan · todo · No deadline");
    expect(c.textContent).toContain("Unavailable: you cannot open this item now.");
    expect(c.textContent).not.toContain("Secret title");
    expect([...c.querySelectorAll("button")].filter((b) => b.textContent === "Remove tab")).toHaveLength(1);
    await click("Open tab task");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "pinned", company: "c", conversationId: "a" } });
    await click("Pin as room tab");
    expect(env.request).toHaveBeenCalledWith("/companies/c/conversations/a/tabs", "POST", { kind: "task", targetId: "t" });
    expect([...c.querySelectorAll("button")].some((b) => b.textContent === "Pin as room tab")).toBe(false);
    await click("Remove tab");
    expect(env.request).toHaveBeenCalledWith("/companies/c/conversations/a/tabs/own", "DELETE", undefined);
    expect(c.textContent).not.toContain("Pinned plan");
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps tabs across polls without flicker, shows real failures, treats 404 as none and opens project tabs", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  let mode: "ok" | "slow" | "500" | "404" = "ok";
  let release: (v: any) => void = () => {};
  const tabs = { tabs: [{ id: "p", position: 0, state: "available", kind: "project", targetId: "prj", canRemove: false, project: { id: "prj", name: "Apollo", status: "active" } }] };
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/tabs")) {
      if (mode === "slow") return new Promise((r) => (release = r));
      if (mode === "500") throw Object.assign(new Error("Server error"), { status: 500 });
      if (mode === "404") throw Object.assign(new Error("Not found"), { status: 404 });
      return tabs;
    }
    return { tasks: [] };
  });
  const c = document.createElement("div");
  const root = createRoot(c);
  try {
    await act(async () => root.render(<LinkedWork conversation="a" onSource={env.source} />));
    expect(c.textContent).toContain("Project: Apollo · active");
    await act(async () => [...c.querySelectorAll("button")].find((b) => b.textContent === "Open tab project")!.click());
    expect(env.push).toHaveBeenCalledWith({ pathname: "/project/[id]", params: { id: "prj", company: "c" } });
    mode = "slow";
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(c.textContent).toContain("Project: Apollo · active"); // no blank while polling
    await act(async () => release(tabs));
    mode = "500";
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(c.textContent).toContain("Room tabs could not be loaded: Server error");
    expect(c.textContent).not.toContain("No project or task is pinned");
    expect(c.textContent).not.toContain("Apollo");
    mode = "404";
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(c.textContent).not.toContain("could not be loaded");
    expect(c.textContent).toContain("No project or task is pinned to this room.");
    await act(async () => root.render(<LinkedWork conversation="b" onSource={env.source} />));
  } finally {
    await act(async () => root.unmount());
  }
});
