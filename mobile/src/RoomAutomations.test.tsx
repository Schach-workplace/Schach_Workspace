// @vitest-environment happy-dom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import RoomAutomations from "./RoomAutomations";


const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./client", () => ({ client: { request: env.request } }));
vi.mock("./Workspace", () => ({ useWorkspace: () => ({ company: "c" }) }));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("./GluestackUI", () => ({
  TextInput: ({ value, onChangeText, accessibilityLabel }: any) => createElement("input", {
    value, "aria-label": accessibilityLabel, onInput: (e: any) => onChangeText(e.target.value),
  }),
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children, onPress }: any) => createElement("span", { onClick: onPress }, children),
}));

afterEach(() => env.request.mockReset());

async function mount() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(RoomAutomations, { conversation: "room-1" })));
  await act(async () => {});
  return { host, root };
}

it("renders nothing and never reads the room while the tenant flag is off", async () => {
  env.request.mockResolvedValue({ features: { workflowAutomation: false } });
  const { host, root } = await mount();
  expect(host.textContent).toBe("");
  expect(env.request).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});

it("shows management only with current rights and refreshes room status", async () => {
  env.request.mockImplementation(async (path: string) =>
    path.endsWith("/features")
      ? { features: { workflowAutomation: true } }
      : {
          workflows: [
            {
              id: "wf",
              name: "Standup",
              trigger: "form.submitted",
              status: "paused",
              pausedReason: "circuit_open",
              currentVersion: 3,
              actionTypes: ["task.create"],
            },
            {
              id: "x",
              name: "Future",
              trigger: "unknown.trigger",
              status: "active",
              currentVersion: 1,
              actionTypes: [],
            },
          ],
          canManage: true,
        },
  );
  const { host, root } = await mount();
  expect(env.request).toHaveBeenCalledWith("/companies/c/conversations/room-1/automation");
  expect(host.textContent).toContain("Standup");
  expect(host.textContent).toContain("version 3");
  expect(host.textContent).toContain("circuit breaker");
  expect(host.textContent).not.toContain("Future");
  expect(host.textContent).toContain("Resume");
  expect(host.textContent).not.toContain("Run history");
  expect(host.textContent).toContain("New automation");
  env.request.mockImplementation(async (path) =>
    path.endsWith("/features") ? { features: { workflowAutomation: true } } : { workflows: [] },
  );
  await act(async () =>
    [...host.querySelectorAll("button")].find((el) => el.textContent === "Refresh automations")!.click(),
  );
  expect(host.textContent).not.toContain("Standup");
  expect(host.textContent).not.toContain("New automation");
  expect(host.textContent).toContain("No automations act in this room");
  act(() => root.unmount());
});

it("shows nothing on an older server without the endpoint", async () => {
  env.request.mockRejectedValue(new Error("Not found"));
  const { host, root } = await mount();
  expect(host.textContent).toBe("");
  act(() => root.unmount());
});

it("does not show the previous room when an older request resolves last", async () => {
  let release!: (v: unknown) => void;
  env.request.mockImplementation(async (path) => {
    if (path.endsWith("/features")) return { features: { workflowAutomation: true } };
    if (path.includes("room-1"))
      return new Promise((r) => {
        release = r;
      });
    return { workflows: [] };
  });
  const { host, root } = await mount();
  await act(async () => root.render(createElement(RoomAutomations, { conversation: "room-2" })));
  await act(async () =>
    release({
      workflows: [
        {
          id: "wf",
          name: "Other room",
          trigger: "form.submitted",
          status: "active",
          currentVersion: 1,
          actionTypes: [],
        },
      ],
    }),
  );
  expect(host.textContent).not.toContain("Other room");
  expect(host.textContent).toContain("No automations act");
  act(() => root.unmount());
});

it("links to the configured room without forwarding a token or accepting another origin", async () => {
  const { workspacePage } = await import("./WorkspaceWebAction");
  const action = { page: "connect" as const, company: "a", conversation: "b&message=private" };
  expect(workspacePage("https://work.example", action)).toBe(
    "https://work.example/#connect?company=a&conversation=b%26message%3Dprivate",
  );
  for (const endpoint of [
    "https://example.org/?token=x",
    "http://work.example",
    "https://u:p@work.example",
    "javascript:alert(1)",
  ]) {
    expect(workspacePage(endpoint, action)).toBe("");
  }
});

it("publishes against the displayed version and can pause and read runs independently", async () => {
  const base = "/companies/c/conversations/room-1/automation/workflows/wf";
  const definition = { name: "Notes", serviceAccountId: "service", trigger: "message.posted", triggerConfig: { keyword: "Minutes" },
    actions: [{ type: "message.post", body: "Remember the agenda" }] };
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/features")) return { features: { workflowAutomation: true } };
    if (path.endsWith("/runs")) return { runs: [] };
    return { canManage: true, canSeeRuns: true,
      serviceAccounts: [{ id: "service", name: "Minutes", actions: ["message.post"] }],
      workflows: [{ ...definition, definition, id: "wf", status: "active", currentVersion: 4, actionTypes: ["message.post"] }] };
  });
  const { host, root } = await mount();
  const click = async (title: string) => act(async () =>
    [...host.querySelectorAll("button")].find(b => b.textContent === title)!.click());
  await click("Run history");
  expect(env.request).toHaveBeenCalledWith(base + "/runs");
  expect(host.textContent).toContain("No runs yet.");
  await click("Pause");
  expect(env.request).toHaveBeenCalledWith(base, "PATCH", { status: "paused" });
  await click("Publish a new version");
  await click("Message posted");
  await act(async () => [...host.querySelectorAll("button")].filter(b => b.textContent === "Message posted").at(-1)!.click());
  await click("Publish version");
  expect(env.request).toHaveBeenCalledWith(base + "/versions", "POST",
    { ...definition, expectedVersion: 4 });
  act(() => root.unmount());
});
