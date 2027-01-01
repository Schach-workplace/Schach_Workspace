// @vitest-environment happy-dom
// C-CALL-14, first half: the card of a huddle, voice room or stage.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HuddleSession, HuddleState, VoiceRoom } from "../../../../../shared/communication/huddles";
import { VoiceRoomCard } from "./VoiceRoomCard";

vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NAMES: Record<string, string> = { a: "Aditi", n: "Neha", me: "Rohan" };
const room = (more: Partial<VoiceRoom> = {}): VoiceRoom => ({
  id: "v", conversationId: "r", name: "Site office", kind: "audio", state: "open", threadRootId: "", generation: 1, version: 1,
  createdBy: "a", ...more,
});
const session = (people: string[], more: Partial<HuddleSession> = {}): HuddleSession => ({
  call: { id: "s", kind: "audio", state: "active", version: 1, mode: "huddle" },
  roster: people.map((userId) => ({ userId, state: "media_active" })), occupied: people.length, joined: false, ...more,
});

let root: Root;
let host: HTMLElement;
const onJoin = vi.fn();
const onMoveHere = vi.fn();
const show = (state: Partial<HuddleState>, more: { elsewhere?: boolean } = {}) =>
  act(async () =>
    root.render(
      <VoiceRoomCard
        state={{ voiceRoom: null, session: null, canJoin: true, canManage: false, ...state }}
        me="me" nameOf={(id) => NAMES[id] ?? ""} busy={false} onJoin={onJoin} onMoveHere={onMoveHere} {...more}
      />,
    ),
  );
const button = () => host.querySelector<HTMLElement>('[role="button"]');

beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("is not there when the chat has nothing to join", async () => {
  await show({ canJoin: false });
  expect(host.innerHTML).toBe("");
});

it("does not offer a huddle in a group where nobody talks", async () => {
  await show({ canJoin: true });
  expect(host.innerHTML).toBe("");
  await show({ canJoin: true, canManage: true });
  expect(host.innerHTML).toBe("");
});

it("starts a voice room", async () => {
  await show({ voiceRoom: room() });
  expect(host.textContent).toContain("Site office");
  expect(host.textContent).toContain("Nobody is here yet");
  expect(button()!.getAttribute("aria-label")).toBe("Start, Site office");
  await act(async () => button()!.click());
  expect(onJoin).toHaveBeenCalledOnce();
});

it("tells who is here", async () => {
  await show({ voiceRoom: room(), session: session(["a", "n"]) });
  expect(host.textContent).toContain("Site office");
  expect(host.textContent).toContain("Aditi and Neha are here");
  expect(button()!.textContent).toBe("Join");
  await show({ session: session(["a"]) });
  expect(host.textContent).toContain("Aditi is here");
  await show({ session: session(["me"], { joined: true }) });
  expect(host.textContent).toContain("You are here");
  expect(button()!.textContent).toBe("Rejoin");
});

it("moves the room of another device here", async () => {
  await show({ session: session(["me"], { joined: true }) }, { elsewhere: true });
  expect(host.textContent).toContain("You are here on another device");
  await act(async () => button()!.click());
  expect(onMoveHere).toHaveBeenCalledOnce();
  expect(onJoin).not.toHaveBeenCalled();
});

it("has no button for a reader", async () => {
  await show({ canJoin: false, session: session(["a", "n"]) });
  expect(host.textContent).toContain("Aditi and Neha are here");
  expect(host.textContent).toContain("You can see who is here, but you cannot join.");
  expect(button()).toBeNull();
});

it("has no button when the room is archived", async () => {
  await show({ canJoin: false, voiceRoom: room({ state: "archived" }) });
  expect(host.textContent).toContain("This voice room is archived.");
  expect(button()).toBeNull();
});

it("knows a stage", async () => {
  await show({ canJoin: false, voiceRoom: room({ stage: true }) });
  expect(host.textContent).toContain("The stage has not started. A moderator starts it.");
  await show({ voiceRoom: room({ stage: true }) });
  expect(button()!.textContent).toBe("Start");
  await show({ voiceRoom: room({ stage: true }), session: session(["a"]) });
  expect(host.textContent).toContain("Aditi is on the stage");
  expect(host.textContent).toContain("You join with your microphone off.");
});
