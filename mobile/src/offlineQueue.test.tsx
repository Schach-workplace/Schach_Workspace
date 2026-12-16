// @vitest-environment happy-dom
// T024 fix round 1: a capabilities error turns device storage off only when
// the answer is definite (404); a blip keeps the restored policy and retries.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ capabilities: 0, status: 0 }));
vi.mock("./client", () => ({
  client: {
    endpoint: "https://fixture.test",
    requestCapabilities: () => {
      api.capabilities++;
      return Promise.reject(Object.assign(new Error("capabilities failed"), { status: api.status }));
    },
    request: () => new Promise(() => {}),
  },
}));
vi.mock("./offlineVault", () => ({ nativeOfflineVault: () => null }));

import { useOfflineQueue } from "./offlineQueue";
import { offlineStore } from "../../shared/communication/offline";
import { clearMessageCapabilities } from "../../shared/communication/messageCapabilities";

function Probe() {
  useOfflineQueue("company", "user", true);
  return null;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  offlineStore.reset("logout");
  clearMessageCapabilities();
  api.capabilities = 0;
});
afterEach(() => offlineStore.reset("logout"));

it.each([
  { status: 404, policy: "memory" },
  { status: 503, policy: "device" },
  { status: 429, policy: "device" },
  { status: 0, policy: "device" },
])("a capabilities answer of $status leaves the policy $policy", async ({ status, policy }) => {
  api.status = status;
  offlineStore.setPolicy("device");
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  for (let i = 0; i < 20 && api.capabilities === 0; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  expect(api.capabilities).toBe(1);
  expect(offlineStore.policy).toBe(policy);
  await act(async () => root.unmount());
});
