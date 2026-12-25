// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { useExecutionMutation } from "./execution";
import { NativeApiError } from "./client";
import { clearAllBusinessAttempts } from "../../shared/business/attempts";

const s = vi.hoisted(() => ({ w: {} as any, request: vi.fn() }));
vi.mock("./client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: s.request },
  NativeApiError: class extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => s.w }));

let root: Root, c: HTMLDivElement;
type Hook = ReturnType<typeof useExecutionMutation>;
const probe: { hook?: Hook } = {};
const capture = (hook: Hook) => {
  probe.hook = hook;
};
function Probe({ onHook }: { onHook: (hook: Hook) => void }) {
  const hook = useExecutionMutation("conflict");
  useEffect(() => onHook(hook));
  return null;
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllBusinessAttempts();
  s.request.mockReset();
  s.w = {
    company: "co",
    session: { user: { id: "actor" } },
    foreground: true,
    work: { readBasis: "basis", me: { id: "actor", role: "founder" } },
    refresh: vi.fn().mockResolvedValue(undefined),
  };
  c = document.createElement("div");
  document.body.append(c);
  root = createRoot(c);
  await act(async () => root.render(createElement(Probe, { onHook: capture })));
});
afterEach(async () => {
  await act(() => root.unmount());
  c.remove();
});

it("drops the stale frozen payload after a version conflict and reloads", async () => {
  s.request
    .mockRejectedValueOnce(
      new NativeApiError(409, "version_conflict", "This record changed."),
    )
    .mockResolvedValue({ id: "saved" });
  await act(async () => {
    await probe
      .hook!.execute("/task-templates/t", { version: 1, name: "Edit" }, "PATCH")
      .catch(() => {});
  });
  expect(s.w.refresh).toHaveBeenCalled();
  expect(probe.hook!.attempt).toBeFalsy();
  await act(async () => {
    await probe.hook!.execute(
      "/task-templates/t",
      { version: 2, name: "Edit" },
      "PATCH",
    );
  });
  // Without the fix the frozen version 1 payload is replayed forever.
  expect(s.request.mock.calls[1][2]).toMatchObject({ version: 2 });
  expect(s.request.mock.calls[1][2].retryKey).not.toBe(
    s.request.mock.calls[0][2].retryKey,
  );
});
