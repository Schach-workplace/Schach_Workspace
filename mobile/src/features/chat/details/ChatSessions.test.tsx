// @vitest-environment happy-dom
// M9-T16: a channel with an open webinar shows its row, for everyone. The voice room can be set up only by a manager.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatSessions } from "./ChatSessions";

const env = vi.hoisted(() => ({ state: null as object | null, onWebinar: vi.fn() }));
vi.mock("../../../huddle", () => ({ useHuddle: () => ({ state: env.state, reload: vi.fn() }) }));
vi.mock("../../../VoiceRoomManager", () => ({ VoiceRoomManager: () => "Set up the voice room." }));
vi.mock("../../../ui/icons", () => ({ icons: { meetings: () => null } }));
vi.mock("react-native", () => vi.importActual("react-native-web"));

let root: Root;
let host: HTMLElement;
const row = () => host.querySelector<HTMLElement>('[data-testid="details-webinar"]');
async function show(state: object | null, foreground = true) {
  env.state = state;
  await act(async () =>
    root.render(<ChatSessions company="c" conversation="r" foreground={foreground} onWebinar={env.onWebinar} />),
  );
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("opens the webinar of the channel", async () => {
  await show({ canManage: false, voiceRoom: { id: "v", version: 1, stage: true, state: "open" } });
  expect(host.textContent).not.toContain("Set up the voice room.");
  await act(async () => row()!.click());
  expect(env.onWebinar).toHaveBeenCalledOnce();
});

it.each([
  ["a room without a stage", { id: "v", version: 1, stage: false, state: "open" }],
  ["a closed room", { id: "v", version: 1, stage: true, state: "closed" }],
  ["no room", null],
])("has no webinar row with %s", async (_, voiceRoom) => {
  await show({ canManage: true, voiceRoom });
  expect(row()).toBeNull();
  expect(host.textContent).toContain("Set up the voice room.");
});

it("shows nothing before the answer of the server, and nothing behind another app", async () => {
  await show(null);
  expect(host.textContent).toBe("");
  await show({ canManage: true, voiceRoom: null }, false);
  expect(host.textContent).toBe("");
});
