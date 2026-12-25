// @vitest-environment happy-dom
// G-CALL-C08: the voice room of a channel for owners and moderators: set up, name, stage, listeners, archive, delete.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HuddleState } from "../../../../../shared/communication/huddles";
import { VoiceRoomSettings } from "./VoiceRoomSettings";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn() }, say: vi.fn(), onChanged: vi.fn() }));
vi.mock("../../../client", () => ({ client: env.client }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/icons", () => {
  const Icon = () => createElement("i");
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, error, children, actions }: Record<"title" | "error", string> & { open: boolean; children?: ReactNode; actions?: ReactNode }) =>
    open ? createElement("section", { role: "dialog", "aria-label": title }, children, error, actions) : null,
}));
vi.mock("react-native", async () => vi.importActual<typeof import("react-native")>("react-native-web"));

const PATH = "/companies/co/conversations/room/voice-room";
const VERSION = { expectedRoomId: "v", expectedVersion: 4 };
const room = {
  id: "v", conversationId: "room", name: "Support", state: "open", version: 4, kind: "audio",
  threadRootId: "", generation: 1, createdBy: "u", stage: true, audienceCap: 12,
};
let root: Root;
let host: HTMLElement;
const show = (more: object = {}) => {
  const state = { canManage: true, canJoin: true, session: null, voiceRoom: room, ...more } as unknown as HuddleState;
  return act(async () =>
    root.render(<VoiceRoomSettings company="co" conversation="room" state={state} onChanged={env.onChanged} />),
  );
};
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const tap = (id: string) => act(async () => find(id)!.click());
const answer = (label: string) =>
  act(async () =>
    [...host.querySelectorAll<HTMLElement>('[role="dialog"] [role="button"]')]
      .find((one) => one.textContent === label)!
      .click(),
  );
const stage = () => host.querySelector<HTMLElement>('[role="switch"]')!;
const type = (id: string, value: string) =>
  act(async () => {
    const field = find(id) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const dialog = () => host.querySelector('[role="dialog"]');

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.client.generation = 1;
  env.client.request.mockReset().mockResolvedValue({});
  env.onChanged.mockResolvedValue(undefined);
  // Two taps of a person are never in the same moment
  let clock = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("offers nothing to people who may only listen, and nothing for the room of another chat", async () => {
  await show({ canManage: false });
  expect(host.textContent).toBe("");
  await show({ voiceRoom: { ...room, conversationId: "other" } });
  expect(host.textContent).toBe("");
});

it("sets up a room with a name first. The stage comes after that", async () => {
  await show({ voiceRoom: null });
  expect(host.querySelector('[role="switch"]')).toBeNull();
  expect(find("voice-room-delete")).toBeNull();
  await tap("voice-room-new");
  await tap("voice-room-save-name");
  expect(host.textContent).toContain("Give the voice room a name.");
  await type("voice-room-name-field", "a".repeat(81));
  await tap("voice-room-save-name");
  expect(host.textContent).toContain("Use a name of up to 80 characters.");
  expect(env.client.request).not.toHaveBeenCalled();
  await type("voice-room-name-field", " QA ");
  await tap("voice-room-save-name");
  expect(env.client.request.mock.calls).toEqual([[PATH, "POST", { name: "QA" }]]);
  expect(env.onChanged).toHaveBeenCalledOnce();
  expect(dialog()).toBeNull();
});

it("changes the name with the version that was read, and never sends the same name", async () => {
  await show();
  await tap("voice-room-name");
  await tap("voice-room-save-name");
  expect(env.client.request).not.toHaveBeenCalled();
  await type("voice-room-name-field", "Site help");
  await tap("voice-room-save-name");
  expect(env.client.request.mock.calls).toEqual([[PATH, "PATCH", { ...VERSION, name: "Site help" }]]);
});

it("does not change the stage while people are inside, and says why", async () => {
  await show({ session: {} });
  await act(async () => stage().click());
  expect(env.client.request).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "info", title: "Somebody is in the voice room" }));
  await show();
  await act(async () => stage().click());
  expect(env.client.request.mock.calls).toEqual([[PATH, "PATCH", { ...VERSION, stage: false }]]);
});

it("keeps the listeners inside the limit, also while the stage runs", async () => {
  await show({ session: {} });
  await tap("voice-room-listeners");
  for (const wrong of ["40", "0", "", "1.5", "12"]) {
    await type("voice-room-listeners-field", wrong);
    await tap("voice-room-save-listeners");
  }
  expect(env.client.request).not.toHaveBeenCalled();
  await type("voice-room-listeners-field", "8");
  await tap("voice-room-save-listeners");
  expect(env.client.request.mock.calls).toEqual([[PATH, "PATCH", { ...VERSION, audienceCap: 8 }]]);
});

it("has no number of listeners without a stage", async () => {
  await show({ voiceRoom: { ...room, stage: false } });
  expect(find("voice-room-listeners")).toBeNull();
});

it("asks before it archives. An archived room can only be opened again or deleted", async () => {
  await show();
  await tap("voice-room-archive");
  expect(env.client.request).not.toHaveBeenCalled();
  await answer("Archive voice room");
  expect(env.client.request.mock.calls).toEqual([[PATH, "PATCH", { ...VERSION, archived: true }]]);
  await show({ voiceRoom: { ...room, state: "archived" } });
  for (const id of ["voice-room-name", "voice-room-listeners", "voice-room-archive"]) expect(find(id)).toBeNull();
  expect(host.querySelector('[role="switch"]')).toBeNull();
  expect(find("voice-room-delete")).not.toBeNull();
  await tap("voice-room-restore");
  expect(env.client.request).toHaveBeenLastCalledWith(PATH, "PATCH", { ...VERSION, archived: false });
});

it("deletes only after a yes of the same account", async () => {
  await show();
  await tap("voice-room-delete");
  await answer("Go back");
  expect(dialog()).toBeNull();
  await tap("voice-room-delete");
  env.client.generation = 2;
  await answer("Delete voice room");
  expect(env.client.request).not.toHaveBeenCalled();
  expect(dialog()).toBeNull();
  await tap("voice-room-delete");
  await answer("Delete voice room");
  expect(env.client.request.mock.calls).toEqual([[PATH, "DELETE", VERSION]]);
});

it("says why the server refused, keeps the question, and can read the room again", async () => {
  env.client.request.mockRejectedValue(new Error("Somebody changed this first."));
  await show();
  await tap("voice-room-delete");
  await answer("Delete voice room");
  expect(dialog()!.textContent).toContain("Somebody changed this first.");
  expect(env.say).not.toHaveBeenCalled();
  await answer("Go back");
  expect(host.textContent).toContain("Somebody changed this first.");
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Load the voice room again"]')!.click());
  expect(env.onChanged).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain("Somebody changed this first.");
});
