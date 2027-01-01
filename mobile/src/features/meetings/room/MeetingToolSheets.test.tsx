// @vitest-environment happy-dom
// M9-T19: what More opens in a running meeting, and who gets which tool.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseMinutes } from "../../../../../shared/communication/meetingMinutes";
import { createNoteDraft } from "../tools/noteDraft";
import { MeetingToolSheets, type MeetingToolSheetsProps } from "./MeetingToolSheets";

const env = vi.hoisted(() => ({
  room: {} as any,
  w: {} as any,
  say: vi.fn(),
  openChat: vi.fn(),
  props: {} as Record<string, any>,
}));
vi.mock("../../calls/engine/callRoomContext", () => ({ useCallRoom: () => env.room }));
vi.mock("../../calls/one/useOpenChat", () => ({ useOpenChat: () => env.openChat }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null, retry: () => {} }) }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
// These have their own tests. Here only what they are given counts
const stand = vi.hoisted(() => (name: string, always = false) => (props: any) => {
  env.props[name] = props;
  return always || props.open || props.view ? name : null;
});
vi.mock("../../calls/sheets/CaptionSheets", () => ({
  CaptionSheets: stand("captions"),
  captionsOffered: ({ session, status }: any) => !!session || !!status?.canStart,
}));
vi.mock("../../calls/sheets/RecordingNoticeSheet", () => ({ RecordingNoticeSheet: stand("notice") }));
vi.mock("../../calls/incoming/ConsentSheet", () => ({ ConsentSheet: stand("consent") }));
vi.mock("../../guests/HostLinkSheet", () => ({ HostLinkSheet: stand("link", true) }));
vi.mock("../InvitePeopleSheet", () => ({ InvitePeopleSheet: stand("invite", true) }));
vi.mock("../tools/LeaveWithNotesSheet", () => ({ LeaveWithNotesSheet: stand("leaveNotes") }));
vi.mock("../tools/MeetingChatScreen", () => ({ MeetingChatScreen: stand("chat", true) }));
vi.mock("../tools/MeetingNotesSheet", () => ({ MeetingNotesSheet: stand("notes") }));
vi.mock("../tools/MeetingPollsSheet", () => ({ MeetingPollsSheet: stand("polls") }));
vi.mock("../tools/SmallGroupsSheet", () => ({
  SmallGroupsSheet: ({ open }: { open: boolean }) => (open ? "groups" : null),
}));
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
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const onSheet = vi.fn();
const recording = (more: Record<string, unknown> = {}) => ({
  view: null, busy: false, error: null, recording: false, question: null, notice: null,
  answer: vi.fn(async () => {}), noticeRead: vi.fn(), ...more,
});
let props: MeetingToolSheetsProps;
let root: Root;
let host: HTMLElement;
const show = (more: Partial<MeetingToolSheetsProps> = {}) => {
  props = { ...props, ...more };
  return act(async () => root.render(<MeetingToolSheets {...props} />));
};
const tools = (rec: Record<string, unknown> = {}, captions: Record<string, unknown> = { session: null, status: null }) =>
  ({ recording: recording(rec), captions }) as unknown as MeetingToolSheetsProps["tools"];
const one = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) =>
  act(async () => {
    const target = one(id);
    if (!target) throw new Error(`No ${id} in ${host.textContent}`);
    target.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.props = {};
  env.room = {
    breakouts: { view: null, show: vi.fn() },
    connection: { call: { id: "call", conversationId: "chat" } },
    window: { setMinimized: vi.fn() },
  };
  env.w = { company: "co", conversations: [{ id: "chat" }], work: { people: [] } };
  props = {
    company: "co", meetingId: "m", occurrenceId: "o", title: "Site review", sheet: "tools", onSheet,
    live: { canAct: false, news: false, problem: "", loadError: "", clearProblem: vi.fn() } as unknown as MeetingToolSheetsProps["live"],
    tools: tools(), notes: createNoteDraft(), about: { meeting: null, occurrence: undefined, problem: null, load: vi.fn() },
    waiting: 0, canInvite: false, canShare: false, mayShare: false, canAskToPresent: false,
    recordingAsks: false, onAnswerLater: vi.fn(), onLeave: vi.fn(), onLeaveWithoutNotes: vi.fn(),
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("gives a participant only what works for them", async () => {
  await show();
  for (const id of ["tool-people", "tool-chat", "tool-notes", "tool-polls"]) expect(one(id)).not.toBeNull();
  for (const id of ["tool-captions", "tool-record", "tool-invite", "tool-link", "tool-groups", "tool-ask-present", "tool-switch-camera"])
    expect(one(id)).toBeNull();
  await press("tool-notes");
  expect(onSheet).toHaveBeenCalledWith("notes");
});

it("gives each right its own tool", async () => {
  const record = vi.fn(async () => {});
  const onSwitchCamera = vi.fn();
  env.room.breakouts.view = { canManage: true };
  await show({
    canInvite: true, canShare: true, mayShare: true, canAskToPresent: true, onSwitchCamera,
    tools: tools({ record }, { session: null, status: { canStart: true } }),
  });
  for (const [id, sheet] of [
    ["tool-invite", "invite"], ["tool-link", "link"], ["tool-groups", "groups"], ["tool-captions", "captions"], ["tool-ask-present", "present"],
  ]) {
    await press(id);
    expect(onSheet).toHaveBeenLastCalledWith(sheet);
  }
  await press("tool-record");
  expect(record).toHaveBeenCalledOnce();
  await press("tool-switch-camera");
  expect(onSwitchCamera).toHaveBeenCalledOnce();
  await show({ sheet: "groups" });
  expect(host.textContent).toContain("groups");
});

it("leads from the chat of the meeting to the chat of the group, only for people who are in it", async () => {
  await show({ sheet: "chat" });
  await act(async () => env.props.chat.onGroupChat());
  expect(env.openChat).toHaveBeenCalledWith("chat");
  expect(env.room.window.setMinimized).toHaveBeenCalledWith(true);
  expect(onSheet).toHaveBeenLastCalledWith("");
  env.w = { ...env.w, conversations: [] };
  await show();
  expect(env.props.chat.onGroupChat).toBeUndefined();
  env.w = { ...env.w, company: "other", conversations: [{ id: "chat" }] };
  await show();
  expect(env.props.chat.onGroupChat).toBeUndefined();
});

it("keeps the guest link open while the call connects again, and offers people only to the organizer", async () => {
  await show({ sheet: "link", canShare: true, mayShare: false });
  expect(env.props.link).toMatchObject({ reconnecting: true, onInvitePeople: undefined });
  await show({ mayShare: true, canInvite: true });
  expect(env.props.link.reconnecting).toBe(false);
  env.props.link.onInvitePeople();
  expect(onSheet).toHaveBeenLastCalledWith("invite");
});

it("tells the recording before everything else, and Leave asks about the notes as the red button does", async () => {
  const notice = { id: "r1", expiresAt: "" };
  await show({ recordingAsks: true, tools: tools({ notice }) });
  expect(host.textContent).toBe("notice");
  expect(env.props.notice).toMatchObject({ meeting: true, view: notice });
  env.props.notice.onLeave();
  expect(props.tools.recording.noticeRead).toHaveBeenCalledOnce();
  expect(props.onLeave).toHaveBeenCalledOnce();
});

it("keeps the question of an older recording in the tools when it was closed", async () => {
  const question = { id: "r1", state: "consenting" };
  await show({ recordingAsks: true, tools: tools({ question }) });
  env.props.consent.onAnswer("dismissed");
  expect(props.onAnswerLater).toHaveBeenLastCalledWith("r1");
  env.props.consent.onAnswer("declined");
  expect(props.tools.recording.answer).toHaveBeenCalledWith("declined");
  await show({ recordingAsks: false });
  await press("tool-consent");
  expect(props.onAnswerLater).toHaveBeenLastCalledWith("");
});

it("closes the open sheet when captions ask for consent", async () => {
  await show({ sheet: "polls" });
  expect(onSheet).not.toHaveBeenCalled();
  await show({ tools: tools({}, { session: { id: "s1", state: "active", myConsent: "pending" }, status: null }) });
  expect(onSheet).toHaveBeenCalledWith("");
});

const minutes = (more: object = {}, tools: object = {}) => {
  const state = parseMinutes({ state: "listening", canControl: true, retentionDays: 90, ...more });
  return {
    minutes: state, notice: state, noticeRead: vi.fn(), busy: "", problem: "", clearProblem: vi.fn(), refresh: vi.fn(),
    stop: vi.fn(async () => true), start: vi.fn(async () => true), retry: vi.fn(async () => true), ...tools,
  } as unknown as NonNullable<MeetingToolSheetsProps["minutes"]>;
};

it("tells once about the minutes, and Leave asks about the notes as the red button does", async () => {
  await show({ sheet: "", minutes: minutes(), minutesTell: false });
  expect(one("minutes-ok")).toBeNull();
  await show({ minutesTell: true });
  expect(host.textContent).toContain("This meeting is being written down");
  await press("minutes-ok");
  expect(props.minutes!.noticeRead).toHaveBeenCalledOnce();
  expect(props.onLeave).not.toHaveBeenCalled();
  await press("minutes-leave");
  expect(props.minutes!.noticeRead).toHaveBeenCalledTimes(2);
  expect(props.onLeave).toHaveBeenCalledOnce();
});

it("lets the notice of a recording and the question of captions go before the minutes", async () => {
  await show({ sheet: "", minutes: minutes(), minutesTell: true, recordingAsks: true, tools: tools({ notice: { id: "r1" } }) });
  expect(host.textContent).toBe("notice");
  await show({ recordingAsks: false, tools: tools({}, { session: { id: "s1", state: "active", myConsent: "pending" }, status: null }) });
  expect(one("minutes-ok")).toBeNull();
  // The question was closed without an answer
  await act(async () => env.props.captions.onLater("s1"));
  expect(one("minutes-ok")).not.toBeNull();
});

it("stops the minutes only after the question, which stays open when it did not work", async () => {
  await show({ minutes: minutes() });
  expect(one("tool-minutes")?.textContent).toContain("This meeting is being written down.");
  await press("tool-minutes-stop");
  expect(props.minutes!.stop).not.toHaveBeenCalled();
  expect(onSheet).toHaveBeenLastCalledWith("stopMinutes");
  onSheet.mockClear();
  const yes = () =>
    act(async () =>
      [...host.querySelectorAll<HTMLElement>('[role="button"]')].find((button) => button.textContent === "Stop minutes")!.click());
  await show({ sheet: "stopMinutes", minutes: minutes({}, { stop: vi.fn(async () => false), problem: "No internet" }) });
  expect(host.textContent).toContain("No internet");
  await yes();
  expect(onSheet).not.toHaveBeenCalled();
  await show({ sheet: "" });
  await show({ sheet: "stopMinutes", minutes: minutes() });
  await yes();
  expect(props.minutes!.stop).toHaveBeenCalledOnce();
  expect(onSheet).toHaveBeenLastCalledWith("");
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Minutes stopped" });
});

it("starts the minutes again, and shows no row on an older server", async () => {
  await show({ minutes: minutes({ state: "off", reason: "meeting_switch" }) });
  await press("tool-minutes-start");
  expect(props.minutes!.start).toHaveBeenCalledOnce();
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Minutes on" });
  await show({ minutes: minutes({ state: "unavailable" }) });
  expect(one("tool-minutes")).toBeNull();
  await show({ minutes: { ...minutes(), minutes: null, notice: null } });
  expect(one("tool-minutes")).toBeNull();
});

it("leaves after the question about the notes", async () => {
  await show({ sheet: "leaveNotes" });
  env.props.leaveNotes.onLeave();
  expect(onSheet).toHaveBeenLastCalledWith("");
  expect(props.onLeaveWithoutNotes).toHaveBeenCalledOnce();
});
