// @vitest-environment happy-dom
// M7-T21.4: the order of the chat list (src/navStore.ts): spaces, sections and favorites of this person.
// The cases come from the test of the old list (ConnectList).
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearNavCache, type NavRoom } from "../../../../../shared/communication/spaces";
import { useConnectNav } from "../../../navStore";

const env = vi.hoisted(() => {
  const request = vi.fn();
  return { request, client: { endpoint: "https://test", generation: 1, request } };
});
vi.mock("../../../client", () => ({ client: env.client }));

const alpha = { id: "s1", name: "Project Alpha", kind: "project", position: 0 };
const room = { id: "ops", kind: "channel", title: "ops", public: true, spaceId: "s3" } as NavRoom;
const NAV = "/companies/c/connect/v2/nav";
let root: Root;
let now: ReturnType<typeof useConnectNav>;
function Probe({ user, rooms }: { user: string; rooms: NavRoom[] }) {
  const value = useConnectNav("c", user, true, rooms);
  useLayoutEffect(() => {
    now = value;
  });
  return null;
}
const show = (user = "u", rooms: NavRoom[] = []) => act(async () => root.render(<Probe user={user} rooms={rooms} />));
const reads = () => env.request.mock.calls.filter(([path]) => path === NAV).length;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearNavCache();
  env.client.generation = 1;
  env.request.mockReset();
  env.request.mockResolvedValue({ spaces: [alpha] });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearNavCache();
});

it("reads once more when a chat stands in a space that is not known, and not again and again", async () => {
  await show("u", [room]);
  expect(reads()).toBe(2);
  await show("u", [room]);
  expect(reads()).toBe(2);
  env.request.mockResolvedValue({ spaces: [alpha, { ...alpha, id: "s3", name: "Gamma", position: 1 }] });
  await act(async () => now.reload());
  expect(now.nav.spaces.map(({ name }) => name)).toEqual(["Project Alpha", "Gamma"]);
  expect(reads()).toBe(3);
});

it("closes a section at once, and opens it again when the server does not take it", async () => {
  await show();
  let refuse!: (error: Error) => void;
  env.request.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
  const failed = vi.fn();
  await act(async () => void now.toggleSection("space:s1", true).catch((e: Error) => failed(e.message)));
  expect(env.request).toHaveBeenLastCalledWith(`${NAV}/sections`, "PUT", { key: "space:s1", collapsed: true });
  expect(now.nav.collapsed).toEqual(["space:s1"]);
  await act(async () => refuse(new Error("Not saved.")));
  expect(failed).toHaveBeenCalledWith("Not saved.");
  expect(now.nav.collapsed).toEqual([]);
});

it("keeps an empty order when the server has none, and drops the answer for another person", async () => {
  env.request.mockRejectedValue(Object.assign(new Error("Not found"), { status: 404 }));
  await show();
  expect(now.nav).toMatchObject({ spaces: [], favorites: [], collapsed: [], canCreateSpace: false });
  let answer!: (value: unknown) => void;
  env.request.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  await show("other");
  env.client.generation = 2;
  await act(async () => answer({ spaces: [alpha] }));
  expect(now.nav.spaces).toEqual([]);
});
