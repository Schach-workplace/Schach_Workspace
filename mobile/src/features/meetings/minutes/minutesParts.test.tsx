// @vitest-environment happy-dom
// What people see of the minutes: the sign, the notice, the row in the tools, and the states after the meeting.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MINUTES_NOTICE_TITLE, minutesNotice, parseMinutes, type MeetingMinutes } from "../../../../../shared/communication/meetingMinutes";
import { RecordingLine, type RecordingLineProps } from "../../calls/sheets/CallSigns";
import { MinutesNoticeSheet } from "./MinutesNoticeSheet";
import { MinutesRow } from "./MinutesRow";
import { MinutesStatus } from "./MinutesStatus";
import { MinutesTool, StopMinutesSheet } from "./MinutesTool";

vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../../client", () => ({ client: {} }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({ foreground: true }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
const show = (page: ReactNode) => act(async () => root.render(page));
const text = () => host.textContent ?? "";
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const tap = (id: string) =>
  act(async () => {
    const found = byId(id);
    if (!found) throw new Error(`No ${id} in ${host.innerHTML}`);
    found.click();
  });
const minutes = (more: Partial<MeetingMinutes> = {}) => ({ ...parseMinutes({ state: "listening", retentionDays: 90 }), ...more });

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("shows the sign only while the meeting is written down, beside the sign of the recording", async () => {
  const line = (recording: boolean, state?: MeetingMinutes["state"]) => (
    <RecordingLine
      recording={{ recording, view: { state: "recording" } } as unknown as RecordingLineProps["recording"]}
      minutes={state && minutes({ state })}
    />
  );
  for (const state of [undefined, "off", "unavailable", "writing", "ready", "failed", "none"] as const) {
    await show(line(false, state));
    expect(host.innerHTML).toBe("");
  }
  await show(line(false, "listening"));
  expect(text()).toBe("Minutes on");
  expect(byId("minutes-sign")?.getAttribute("aria-label")).toBe("Minutes on. This meeting is being written down.");
  await show(line(true, "listening"));
  expect(text()).toMatch(/Recording.*Minutes on/);
  // A plain call has the red sign alone
  await show(line(true));
  expect(text()).toContain("Recording");
  expect(byId("minutes-sign")).toBe(null);
});

it("tells what is written, who gets it and when it is deleted, and asks nobody", async () => {
  const onOk = vi.fn();
  const onLeave = vi.fn();
  await show(<MinutesNoticeSheet minutes={null} onOk={onOk} onLeave={onLeave} />);
  expect(text()).toBe("");
  await show(<MinutesNoticeSheet minutes={minutes({ retentionDays: 30 })} onOk={onOk} onLeave={onLeave} />);
  expect(text()).toContain(MINUTES_NOTICE_TITLE);
  for (const line of minutesNotice({ retentionDays: 30 })) expect(text()).toContain(line);
  expect(text()).not.toMatch(/\bNo\b(?! sound)/);
  await tap("minutes-ok");
  expect(onOk).toHaveBeenCalledOnce();
  await tap("minutes-leave");
  expect(onLeave).toHaveBeenCalledOnce();
});

it("gives only the host the button, and nobody when the company has minutes off", async () => {
  const onStop = vi.fn();
  const onStart = vi.fn();
  const tool = (more: Partial<MeetingMinutes>, problem = "") => (
    // A new button each time: two taps close together are one double tap
    <MinutesTool key={more.state} minutes={minutes(more)} busy="" problem={problem} onStop={onStop} onStart={onStart} />
  );
  await show(tool({}));
  expect(text()).toContain("This meeting is being written down.");
  expect(byId("tool-minutes-stop")).toBe(null);
  await show(tool({ canControl: true }));
  await tap("tool-minutes-stop");
  expect(onStop).toHaveBeenCalledOnce();
  await show(tool({ canControl: true, state: "off", reason: "meeting_switch" }, "No internet"));
  expect(text()).toContain("No internet");
  await tap("tool-minutes-start");
  expect(onStart).toHaveBeenCalledOnce();
  await show(tool({ canControl: true, state: "off", reason: "company_switch" }));
  expect(text()).toContain("Minutes are off for this company.");
  expect(host.querySelector('[role="button"]')).toBe(null);
});

it("stops only after the question", async () => {
  const onStop = vi.fn();
  await show(<StopMinutesSheet open busy={false} error="It did not work" onStop={onStop} onClose={() => {}} />);
  expect(text()).toContain("Stop the minutes?");
  expect(text()).toContain("It did not work");
  const yes = [...host.querySelectorAll<HTMLElement>('[role="button"]')].find((one) => one.textContent === "Stop minutes");
  await act(async () => yes?.click());
  expect(onStop).toHaveBeenCalledOnce();
});

const STATES = [
  ["off", {}, "Minutes off", "Minutes are off for this meeting."],
  ["writing", {}, "Writing the minutes", "The minutes are being written."],
  ["ready", { summary: true }, "Minutes", "The minutes are ready."],
  ["failed", {}, "Minutes not written", "The minutes could not be written."],
  ["none", {}, "No minutes", "Nobody spoke. There are no minutes."],
] as const;
const idle = { busy: "", problem: "", retry: vi.fn(async () => true) } as const;

it("has a row with words for every state, and Try again for the host", async () => {
  const onOpen = vi.fn();
  const row = (one: MeetingMinutes | null, part?: number) => (
    <MinutesRow first part={part} tools={{ minutes: one, ...idle }} onOpen={onOpen} />
  );
  for (const [state, more, title, line] of STATES) {
    await show(row(minutes({ state, ...more })));
    expect(text()).toContain(title);
    expect(text()).toContain(line);
    expect(byId("meeting-minutes-retry")).toBe(null);
  }
  await show(row(minutes({ state: "failed", canControl: true }), 2));
  expect(text()).toContain("Minutes not written, part 2");
  await tap("meeting-minutes-retry");
  expect(idle.retry).toHaveBeenCalledOnce();
  expect(onOpen).not.toHaveBeenCalled();
  // An older server: as before
  for (const old of [null, minutes({ state: "unavailable" })]) {
    await show(row(old));
    expect(text()).toBe("");
    await show(row(old, 2));
    expect(text()).toBe("Recap, part 2");
  }
});

it("says on the result what is missing, and who wrote it", async () => {
  const status = (more: Partial<MeetingMinutes>, alone = false) => (
    <MinutesStatus minutes={minutes(more)} tools={idle} alone={alone} />
  );
  for (const [state, , title, line] of STATES.filter(([state]) => state !== "ready")) {
    await show(status({ state }, true));
    expect(text()).toContain(title);
    expect(text()).toContain(line);
    await show(status({ state }));
    expect(byId("minutes-status")?.textContent).toContain(line);
  }
  await show(status({ state: "ready", summary: false, gaps: 2 }));
  expect(text()).toContain("Written by the computer. Not checked by a person.");
  expect(text()).toContain("Only the written record.");
  expect(text()).toContain("2 parts could not be written down.");
  await show(status({ state: "ready", summary: true, checked: true }));
  expect(host.innerHTML).toBe("");
  await show(status({ state: "failed", canControl: true }));
  expect(text()).toContain("Try again");
});
