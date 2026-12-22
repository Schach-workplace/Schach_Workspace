// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { VoiceRoomManager } from "./VoiceRoomManager";
import { client } from "./client";
import { confirmAction } from "./confirmAction";

vi.mock("./GluestackUI", () => ({
  TextInput: ({ value, accessibilityLabel, onChangeText }: any) =>
    <input aria-label={accessibilityLabel} value={value} onInput={e => onChangeText(e.currentTarget.value)} />,
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
}));
vi.mock("./ConnectUI", () => ({
  ui: {}, Sheet: ({ children }: any) => <div>{children}</div>,
  Action: ({ title, disabled, busy, onPress }: any) => <button disabled={disabled || busy} onClick={onPress}>{title}</button>,
}));
vi.mock("./confirmAction", () => ({ confirmAction: vi.fn() }));
vi.mock("./client", () => ({ client: { request: vi.fn(), generation: 1 } }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let host: HTMLDivElement;
const request = vi.mocked(client.request);
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.resetAllMocks();
});
async function render(element: ReactNode) {
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root!.render(element));
}
async function click(title: string) {
  await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === title)!.click());
}
async function fill(label: string, value: string) {
  const field = host.querySelector<HTMLInputElement>('[aria-label="' + label + '"]')!;
  await act(async () => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const path = "/companies/co/conversations/room/voice-room";
const onChanged = vi.fn(async () => {});
function manager(extra: object = {}) {
  const state = { canManage: true, canJoin: true, session: null,
    voiceRoom: { id: "v", conversationId: "room", name: "Support", state: "open", version: 4, kind: "audio",
      threadRootId: "", generation: 1, createdBy: "u", stage: true, audienceCap: 12 }, ...extra };
  return <VoiceRoomManager company="co" conversation="room" state={state} onChanged={onChanged} />;
}

it("offers no control to listeners", async () => {
  await render(manager({ canManage: false }));
  expect(host.textContent).toBe("");
});
it("creates a named room before stage settings are available", async () => {
  await render(manager({ voiceRoom: null }));
  await click("Set up voice room");
  await fill("Voice room name", " QA ");
  await click("Create voice room");
  expect(request).toHaveBeenCalledWith(path, "POST", { name: "QA" });
  expect(onChanged).toHaveBeenCalledOnce();
});
it("preserves the live stage and enforces a versioned audience limit", async () => {
  await render(manager({ session: {} }));
  await click("Manage voice room");
  await click("Turn off stage");
  await fill("Audience limit", "40");
  await click("Save audience limit");
  expect(request).not.toHaveBeenCalled();
  await fill("Audience limit", "8");
  await click("Save audience limit");
  expect(request).toHaveBeenCalledWith(path, "PATCH", { expectedRoomId: "v", expectedVersion: 4, audienceCap: 8 });
});
it("never deletes on a declined or stale confirmation", async () => {
  await render(manager());
  await click("Manage voice room");
  vi.mocked(confirmAction).mockResolvedValueOnce(false).mockImplementationOnce(async () => {
    Object.assign(client, { generation: 2 });
    return true;
  });
  await click("Delete voice room");
  await click("Delete voice room");
  expect(request).not.toHaveBeenCalled();
});
