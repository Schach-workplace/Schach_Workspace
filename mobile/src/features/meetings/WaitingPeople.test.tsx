// @vitest-environment happy-dom
// The waiting room and the rights of a host on the page of a meeting, without a call. Cases of the old
// MeetingLobbySheet.test.tsx and MeetingModerationSheet.test.tsx.
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WaitingPeople } from "./WaitingPeople";

const env = vi.hoisted(() => ({ lobby: {} as any, moderation: {} as any, run: vi.fn() }));
vi.mock("./useLobby", () => ({ useLobby: () => env.lobby }));
vi.mock("../../useMeetingModeration", () => ({ useMeetingModeration: () => env.moderation }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
  };
});

const person = (id: string, name: string, more: object = {}) => ({
  kind: "member", id, name, role: "participant", guest: false, audioMuted: false, unmuteAllowed: false, videoStopped: false,
  shareStopped: false, removed: false, inCall: true, identities: [id], ...more,
});
const rights = (more: object = {}) => ({
  role: "participant", canModerate: false, canManageRoles: false, canEndForAll: false, canRecord: false, canClaimHost: false,
  canUnmute: true, audioMuted: false, videoStopped: false, shareStopped: false, removed: false, unmuteRequested: false, ...more,
});
const HOST = rights({ role: "host", canModerate: true, canManageRoles: true, canEndForAll: true });

let root: Root;
let host: HTMLElement;
function Page() {
  const [open, setOpen] = useState(false);
  return (
    <WaitingPeople
      company="c"
      meetingId="m"
      occurrenceId="o"
      userId="me"
      nameOf={(id) => (id === "neha" ? "Neha Kapoor" : "Former member")}
      open={open}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
    />
  );
}
const draw = () => act(async () => root.render(<Page />));
const text = () => host.textContent ?? "";
const one = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) =>
  act(async () => {
    const target = one(id);
    if (!target) throw new Error(`No ${id} in ${host.innerHTML}`);
    target.click();
  });
const say = (label: string) =>
  act(async () => {
    const buttons = [...host.querySelectorAll<HTMLElement>('[role="button"]')].filter((button) => button.textContent === label);
    if (!buttons.length) throw new Error(`Nothing says "${label}"`);
    buttons.at(-1)!.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  env.run.mockResolvedValue(true);
  env.lobby = {
    lobby: { lobby: { locked: false, lobbyMode: "guests", capacity: 50, seatsTaken: 2 } }, host: true, notice: "", readError: "", busy: "",
    waiting: [{ id: "w1", kind: "guest", guest: true, displayName: "Kiran Rao", company: "Podium Works" }, { id: "w2", kind: "member", guest: false, userId: "neha" }],
    letIn: vi.fn(), refuse: vi.fn(), setLocked: vi.fn(), seats: "50", maxSeats: 100, seatsTyped: false,
  };
  env.moderation = {
    state: {
      callId: "c1", hostAvailable: true, ended: false, audioLocked: false, me: HOST,
      participants: [person("me", "Rohan Mehta", { role: "host" }), person("aditi", "Aditi Rao", { audioMuted: true })],
    },
    busy: "", notice: "", told: "", run: env.run,
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("tells the host how many people wait and lets them in", async () => {
  await draw();
  expect(text()).toContain("2 people are waiting to join");
  await say("See");
  expect(text()).toContain("Kiran Rao");
  expect(text()).toContain("Neha Kapoor");
  await press("meeting-approve");
  expect(env.lobby.letIn).toHaveBeenCalledWith(env.lobby.waiting[0]);
  await press("meeting-reject");
  expect(env.lobby.refuse).toHaveBeenCalledWith(env.lobby.waiting[0]);
  await press("meeting-lock");
  expect(env.lobby.setLocked).toHaveBeenCalledWith(true);
});

it("tells nothing to a person who is not a host", async () => {
  env.lobby = { ...env.lobby, host: false };
  await draw();
  expect(text()).toBe("");
});

it("says what the host turned off, never a microphone that nobody can know here", async () => {
  await draw();
  await say("See");
  expect(text()).toContain("Muted by the host");
  expect(text()).not.toContain("mic on");
  expect(text()).not.toContain("oining");
});

it("removes a person only after a yes", async () => {
  await draw();
  await say("See");
  await act(async () => host.querySelectorAll<HTMLElement>('[data-testid="meeting-person"]')[1].click());
  await press("person-remove");
  expect(env.run).not.toHaveBeenCalled();
  await say("Remove from the meeting");
  expect(env.run).toHaveBeenCalledWith("remove:aditi", "remove", { target: expect.objectContaining({ id: "aditi" }) });
});

it("ends the meeting for everyone only after a yes, and only with the right", async () => {
  await draw();
  await say("See");
  await press("meeting-end-for-everyone");
  expect(env.run).not.toHaveBeenCalled();
  await say("End for everyone");
  expect(env.run).toHaveBeenCalledWith("end_for_all", "end_for_all", {});
  await act(async () => root.unmount());
  root = createRoot(host);
  env.moderation = { ...env.moderation, state: { ...env.moderation.state, me: { ...HOST, canEndForAll: false } } };
  await draw();
  await say("See");
  expect(one("meeting-end-for-everyone")).toBeNull();
});
