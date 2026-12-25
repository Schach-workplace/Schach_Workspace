// @vitest-environment happy-dom
// C-CALL-08: the list of people, and leaving a group call with and without the right to end it.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EndCall } from "../../../ui/EndCall";
import { CallPeopleSheet } from "./CallPeopleSheet";
import type { GroupTile } from "./groupModel";
import { GroupPersonSheet } from "./GroupPersonSheet";
import { LeaveCallSheet, useLeaveCall } from "./LeaveCallSheet";

vi.mock("../../../ui/icons", () => {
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
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLDivElement;
const leave = vi.fn();
const end = vi.fn(async (ask: () => Promise<boolean>) => void (await ask()));
const draw = (what: ReactNode) => act(async () => root.render(what));
const button = (test: string) => host.querySelector<HTMLElement>(`[data-testid="${test}"]`);
const press = (test: string) =>
  act(async () => {
    const found = button(test);
    if (!found) throw new Error(`No ${test} in ${host.innerHTML}`);
    found.click();
    await vi.advanceTimersByTimeAsync(500);
  });

function Leaving({ canEnd, ending = false, error = "" }: { canEnd: boolean; ending?: boolean; error?: string }) {
  const { press: onPress, sheet } = useLeaveCall({ canEnd, ending, error, leave, end, meeting: null });
  return (
    <>
      <EndCall group onPress={onPress} testID="call-end" />
      <LeaveCallSheet {...sheet} />
    </>
  );
}
const tile = (userId: string, name: string, change: Partial<GroupTile> = {}, local = false): GroupTile => ({
  key: `m_${userId}:camera`,
  person: {
    key: `m_${userId}:camera`,
    identity: `m_${userId}`,
    name: local ? "You" : name,
    label: local ? "You" : name,
    local,
    source: "camera",
    hasVideo: local,
    micOff: false,
  },
  userId,
  state: "in_call",
  speaking: false,
  pinned: false,
  weak: false,
  ...change,
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("leaves at once without the right to end the call", async () => {
  await draw(<Leaving canEnd={false} />);
  await press("call-end");
  expect(leave).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).not.toContain("End for everyone");
});

it("offers both choices with the right", async () => {
  await draw(<Leaving canEnd />);
  await press("call-end");
  expect(leave).not.toHaveBeenCalled();
  expect(button("call-leave")).not.toBeNull();
  await press("call-end-for-everyone");
  expect(end).toHaveBeenCalledTimes(1);
  expect(leave).not.toHaveBeenCalled();
});

it("stays in the call when it cannot be ended, and says why", async () => {
  await draw(<Leaving canEnd />);
  await press("call-end");
  await press("call-end-for-everyone");
  await draw(<Leaving canEnd ending />);
  expect(button("call-end-for-everyone")).toBeNull();
  await draw(<Leaving canEnd error="Cannot reach the server." />);
  expect(host.textContent).toContain("Cannot reach the server.");
  await press("call-leave");
  expect(leave).toHaveBeenCalledTimes(1);
});

it("takes the choice away when the right ends", async () => {
  await draw(<Leaving canEnd />);
  await press("call-end");
  await draw(<Leaving canEnd={false} />);
  expect(button("call-end-for-everyone")).toBeNull();
});

it("lists everybody with their state, without host buttons", async () => {
  await draw(
    <CallPeopleSheet
      open
      onClose={() => {}}
      me="Rohan Mehta"
      tiles={[
        tile("aditi", "Aditi Rao", { speaking: true }),
        tile("neha", "Neha Kapoor", { state: "ringing" }),
        tile("rohan", "Rohan Mehta", {}, true),
      ]}
      away={[
        { userId: "neha", name: "Neha Kapoor", state: "ringing" },
        { userId: "vikram", name: "Vikram Desai", state: "declined" },
        { userId: "dev", name: "Dev Kulkarni", state: "did_not_answer" },
      ]}
    />,
  );
  expect(host.textContent).toContain("In the call, 2");
  expect(host.textContent).toContain("Not in the call, 3");
  expect(button("call-person-aditi")!.textContent).toContain("Speaking, camera off");
  expect(button("call-person-rohan")!.textContent).toContain("You");
  expect(button("call-person-neha")!.textContent).toContain("Ringing");
  expect(button("call-person-vikram")!.textContent).toContain("Declined");
  expect(button("call-person-dev")!.textContent).toContain("Did not answer");
  expect(host.querySelectorAll('[role="button"]')).toHaveLength(1); // Close
});

it("asks only a person in the call whose microphone is off, and only when the server can", async () => {
  const onAskUnmute = vi.fn();
  const quiet = (userId: string, change: Partial<GroupTile> = {}, local = false) => {
    const one = tile(userId, "Aditi Rao", change, local);
    return { ...one, person: { ...one.person, micOff: true } };
  };
  const sheet = (one: GroupTile, ask?: typeof onAskUnmute) => (
    <GroupPersonSheet tile={one} onClose={() => {}} onPin={() => {}} onMessage={() => {}} onAskUnmute={ask} />
  );
  for (const nobody of [
    sheet(quiet("aditi")),
    sheet(tile("aditi", "Aditi Rao"), onAskUnmute),
    sheet(quiet("aditi", { state: "ringing" }), onAskUnmute),
    sheet(quiet("rohan", {}, true), onAskUnmute),
  ]) {
    await draw(nobody);
    expect(button("call-ask-unmute")).toBeNull();
  }
  await draw(sheet(quiet("aditi"), onAskUnmute));
  await press("call-ask-unmute");
  expect(onAskUnmute).toHaveBeenCalledExactlyOnceWith("aditi", "Aditi Rao");
});

it("pins a person who is there and writes to a known person", async () => {
  const onPin = vi.fn();
  const onMessage = vi.fn();
  const sheet = (one: GroupTile) => (
    <GroupPersonSheet tile={one} onClose={() => {}} onPin={onPin} onMessage={onMessage} />
  );
  await draw(sheet(tile("aditi", "Aditi Rao")));
  await press("call-pin");
  expect(onPin).toHaveBeenCalledWith("m_aditi:camera");
  await press("call-message");
  expect(onMessage).toHaveBeenCalledWith("aditi", "Aditi Rao");
  // Somebody who still rings has nothing to pin, a guest has no chat
  await draw(sheet(tile("neha", "Neha Kapoor", { state: "ringing" })));
  expect(button("call-pin")).toBeNull();
  await draw(sheet(tile("", "Kiran Shetty (guest)")));
  expect(button("call-message")).toBeNull();
});
