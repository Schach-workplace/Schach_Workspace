// @vitest-environment happy-dom
// M9-T16.2 (G-MEET-C33): the people of a stage, for a listener and for a moderator.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { normalizeStage } from "../../../../../shared/communication/stage";
import { StageSheet } from "./StageSheet";
import type { StageState } from "./useStage";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("@livekit/react-native", () => ({ useLocalParticipant: () => ({}) }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => () => {}, MessageLayer: () => null }));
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
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const NAMES: Record<string, string> = { asha: "Asha Rao", dev: "Dev Kulkarni", meera: "Meera Iyer" };
const act_ = vi.fn();
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.clearAllMocks();
  env.request.mockImplementation(async (path: string) =>
    path.includes("/listeners")
      ? { listeners: [{ userId: "me", name: "Me" }, { userId: "asha", name: "Asha Rao" }, { userId: "vik", name: "Vikram Desai" }], next: "" }
      : { webinar: null },
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const show = (me: Record<string, unknown>, more: Record<string, unknown> = {}, over: Partial<StageState> = {}) => {
  const stage: StageState = {
    view: normalizeStage({ callId: "call", me, speakers: [{ userId: "dev", revision: 1 }], audience: 3, audienceCap: 39, ...more }),
    gone: false,
    problem: "",
    working: "",
    microphoneOn: false,
    path: "/stage",
    act: act_,
    ...over,
  };
  return settle(() =>
    root.render(
      <StageSheet
        open
        onClose={() => {}}
        company="c"
        conversation="room"
        userId="me"
        stage={stage}
        nameOf={(id) => NAMES[id] ?? ""}
      />,
    ),
  );
};
const press = (label: string) =>
  settle(() => {
    const button = [...host.querySelectorAll<HTMLElement>("[aria-label], [role=button]")]
      .filter((one) => (one.getAttribute("aria-label") ?? one.textContent) === label)
      .at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.textContent}`);
    button.click();
  });

it("shows a listener who speaks, and one button to ask", async () => {
  await show({ role: "listener" }, { requests: [{ userId: "asha", revision: 4 }] });
  expect(host.textContent).toContain("You are listening. Nobody can hear you.");
  expect(host.textContent).toContain("Dev Kulkarni");
  expect(host.textContent).toContain("3 of 39 listening");
  for (const words of ["Asking to speak", "Move to audience", "Find a listener"]) expect(host.textContent).not.toContain(words);
  await press("Ask to speak");
  expect(act_).toHaveBeenCalledWith("request");
});

it("gives an invited person yes and no, and a speaker the way back", async () => {
  await show({ role: "listener", request: "invited" });
  await press("Accept and join the stage");
  await press("Decline");
  await show({ role: "speaker", sources: ["microphone"], applied: true });
  expect(host.textContent).toContain("Your microphone is off until you turn it on.");
  await press("Leave the stage");
  expect(act_.mock.calls).toEqual([["accept_invite"], ["decline_invite"], ["step_down"]]);
});

it("gives a moderator every choice", async () => {
  await show(
    { role: "listener", moderator: true },
    { requests: [{ userId: "asha", revision: 4 }], invited: [{ userId: "meera", revision: 2 }], overLimit: 2 },
  );
  expect(host.textContent).toContain("2 over its limit");
  await press("Let speak: Asha Rao");
  await press("Not now: Asha Rao");
  await press("Take back: Meera Iyer");
  await press("Move to audience: Dev Kulkarni");
  // The listeners are without the own name and without who asks already
  expect(host.innerHTML).not.toContain("Invite: Asha Rao");
  expect(host.innerHTML).not.toContain("Invite: Me");
  await press("Invite: Vikram Desai");
  expect(act_.mock.calls).toEqual([
    ["approve", { userId: "asha", revision: 4 }],
    ["decline", { userId: "asha", revision: 4 }],
    ["withdraw_invite", { userId: "meera", revision: 2 }],
    ["demote", { userId: "dev", revision: 1 }],
    ["invite", { userId: "vik", revision: 0 }],
  ]);
});

it("says that the stage is full, and that it is gone", async () => {
  await show({ role: "listener", moderator: true }, {}, { problem: "The stage is full." });
  expect(host.textContent).toContain("The stage is full.");
  await show({}, {}, { view: null, gone: true });
  expect(host.textContent).toContain("This is not available any more.");
  expect(host.textContent).not.toContain("Dev Kulkarni");
});
