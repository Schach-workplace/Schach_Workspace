// @vitest-environment happy-dom
// Connect 2.0 T050 on mobile: read-only automations with the manage-on-web notice.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import RoomAutomations from "./RoomAutomations";
import { MANAGE_ON_WEB } from "../../shared/communication/automation";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./client", () => ({ client: { request: env.request } }));
vi.mock("./Workspace", () => ({ useWorkspace: () => ({ company: "c" }) }));
vi.mock("./GluestackUI", () => ({
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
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

it("lists workflows read-only with status and the manage-on-web notice", async () => {
  env.request.mockImplementation(async (path: string) =>
    path.endsWith("/features")
      ? { features: { workflowAutomation: true } }
      : {
          workflows: [
            { id: "wf", name: "Standup", trigger: "form.submitted", status: "paused", pausedReason: "circuit_open", currentVersion: 3, actionTypes: ["task.create"] },
            { id: "x", name: "Future", trigger: "unknown.trigger", status: "active", currentVersion: 1, actionTypes: [] },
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
  expect(host.textContent).toContain(MANAGE_ON_WEB);
  expect(host.querySelector("button")).toBeNull();
  act(() => root.unmount());
});

it("shows nothing on an older server without the endpoint", async () => {
  env.request.mockRejectedValue(new Error("Not found"));
  const { host, root } = await mount();
  expect(host.textContent).toBe("");
  act(() => root.unmount());
});
