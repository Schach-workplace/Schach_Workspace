// @vitest-environment happy-dom
// U-ACCT-04: this phone is marked, and the list loads again after a conflict.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDevices, type Device, type DevicesOptions } from "./useDevices";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../../client", () => ({ client: env.client }));

type Hook = ReturnType<typeof useDevices>;
let hook: Hook;
const capture = (value: Hook) => {
  hook = value;
};
function Probe({ options, onHook }: { options: DevicesOptions; onHook: (value: Hook) => void }) {
  const value = useDevices(options);
  useEffect(() => onHook(value));
  return null;
}

let root: Root;
let list: Device[];
const phone = (id: string): Device => ({ id, name: "Workspace mobile", platform: "android", active: true });
const reads = () => env.client.request.mock.calls.filter(([path]) => path === "/devices").length;
const open = (change: Partial<DevicesOptions> = {}) =>
  act(async () =>
    root.render(
      createElement(Probe, {
        options: { userId: "u", scope: "1", foreground: true, thisDevice: "d1", auto: true, ...change },
        onHook: capture,
      }),
    ),
  );

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.client.generation = 1;
  list = [phone("d1"), phone("d2")];
  env.client.request.mockReset().mockImplementation(async (path: string) =>
    path === "/devices" ? { devices: list } : { ok: true });
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("marks this phone", async () => {
  await open();
  expect(hook.devices?.map(({ id, thisPhone }) => [id, thisPhone])).toEqual([["d1", true], ["d2", false]]);
});

it("marks nothing while this phone has no ID", async () => {
  await open({ thisDevice: "" });
  expect(hook.devices?.some(({ thisPhone }) => thisPhone)).toBe(false);
});

it("signs one device out", async () => {
  await open();
  await act(() => hook.signOut("d2"));
  expect(env.client.request).toHaveBeenLastCalledWith("/devices/d2/revoke", "POST", {});
  expect(hook.devices?.map(({ active }) => active)).toEqual([true, false]);
  expect(reads()).toBe(1);
});

it.each([404, 409])("reads the list again after %i and still tells the caller", async (code) => {
  await open();
  env.client.request.mockRejectedValueOnce(Object.assign(new Error("Changed."), { status: code }));
  list = [phone("d1")];
  let problem: unknown;
  await act(async () => {
    await hook.signOut("d2").catch((error) => { problem = error; });
  });
  expect(problem).toMatchObject({ status: code });
  expect(reads()).toBe(2);
  expect(hook.devices).toHaveLength(1);
});

it("keeps the list when the sign-out fails for another reason", async () => {
  await open();
  env.client.request.mockRejectedValueOnce(Object.assign(new Error("No answer."), { status: 0, code: "network" }));
  await act(async () => {
    await expect(hook.signOut("d2")).rejects.toThrow("No answer.");
  });
  expect(reads()).toBe(1);
  expect(hook.devices?.every(({ active }) => active)).toBe(true);
});

it("tells a failed read apart and reads again", async () => {
  env.client.request.mockRejectedValueOnce(new Error("No answer."));
  await open();
  expect(hook.error).toBeInstanceOf(Error);
  await act(async () => hook.readAgain());
  expect(hook.error).toBeUndefined();
  expect(hook.devices).toHaveLength(2);
});

it("reads only on demand without auto, and forgets the list when the scope changes", async () => {
  await open({ auto: false });
  expect(reads()).toBe(0);
  await act(() => hook.read());
  expect(hook.devices).toHaveLength(2);
  await open({ auto: false, scope: "2" });
  expect(hook.devices).toBeUndefined();
});
