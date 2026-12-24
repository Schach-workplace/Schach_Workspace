// @vitest-environment happy-dom
// M9-T19: the private notes outlive a small group, and end with the meeting, the date and the person.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NoteDraft } from "../../meetings/tools/noteDraft";
import { MeetingSlot } from "./MeetingSlot";

const env = vi.hoisted(() => ({ w: {} as any, notes: null as any }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../engine/CallRoom", () => ({ CallRoom: ({ children }: { children: ReactNode }) => children }));
vi.mock("../../meetings/room/MeetingRoom", () => ({
  MeetingRoom: ({ notes }: { notes: NoteDraft }) => {
    env.notes = notes;
    return "the meeting";
  },
}));

let root: Root;
let host: HTMLElement;
const draw = () => act(async () => root.render(<MeetingSlot />));
const call = (more: Record<string, unknown> = {}) => ({
  token: "t1", call: { id: "call" }, meeting: { meetingId: "m", occurrenceId: "o" }, ...more,
});
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.w = { company: "co", session: { user: { id: "me" } }, call: call() };
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("shows nothing without a meeting", async () => {
  env.w.call = null;
  await draw();
  expect(host.textContent).toBe("");
  env.w = { ...env.w, call: call({ meeting: undefined }) };
  await draw();
  expect(host.textContent).toBe("");
});

it("keeps the notes in a small group and empties them for another date and at the end", async () => {
  await draw();
  const notes = env.notes as NoteDraft;
  notes.write("Check level 4");
  env.w = { ...env.w, call: call({ token: "t2", place: { place: "room", roomId: "r1", generation: 2 } }) };
  await draw();
  expect(env.notes).toBe(notes);
  expect(notes.read()).toBe("Check level 4");

  env.w = { ...env.w, call: call({ meeting: { meetingId: "m", occurrenceId: "next" } }) };
  await draw();
  expect(env.notes).not.toBe(notes);
  expect(notes.read()).toBe("");
  const next = env.notes as NoteDraft;
  next.write("Second");
  env.w = { ...env.w, call: null };
  await draw();
  expect(next.read()).toBe("");
});
