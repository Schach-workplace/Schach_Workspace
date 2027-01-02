// @vitest-environment happy-dom
// M9-T15.2 and .3: what the author and a reader see, parts, why there is no recap, a task only after a yes, withdraw,
// the recording and the transcript.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  recapApprovedAnswer,
  recapDraftAnswer,
  recapExistingTaskAnswer,
  recapSourcesAnswer,
} from "../../../../../shared/communication/meetingRecap.cases";
import { NativeApiError } from "../../../client";
import { MeetingRecapScreen, type MeetingRecapScreenProps } from "./MeetingRecapScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  meeting: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  ask: vi.fn(),
  minutes: vi.fn(),
  recordings: vi.fn(),
  transcripts: vi.fn(),
  transcript: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: { push: env.push }, useFocusEffect: () => {} }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../../client", () => ({
  client: { token: "secret", requestRecap: env.ask, request: env.minutes },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../../callRecordingClient", () => ({
  listRecordingPage: env.recordings,
  recordingPlayUri: (company: string, id: string) => `play/${company}/${id}`,
}));
vi.mock("../../../callCaptionsClient", () => ({
  nativeCaptionApi: () => ({ transcripts: env.transcripts, transcript: env.transcript }),
}));
vi.mock("../useMeeting", () => ({ useMeeting: () => env.meeting }));
vi.mock("../useMeetingCalendar", () => ({ deviceTimeZone: () => "Asia/Kolkata" }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, actions = [], strip, children }: any) =>
    createElement(
      "main",
      {},
      createElement("h1", {}, title),
      createElement("h2", {}, subtitle),
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
      strip,
    ),
}));
vi.mock("../../../ui/VideoPlayer", () => ({
  VideoPlayer: ({ uri, headers }: any) => createElement("video", { src: uri, title: headers.Authorization }),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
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

const BASE = "/companies/c/calls/one/recaps";
const ONE = `${BASE}/rcp_1`;
const TASK = `POST ${ONE}/items/rci_1/task`;
const made = { state: "available", id: "t", title: "Send the plan", status: "todo" };
let answers: Record<string, unknown>;
let root: Root;
let host: HTMLElement;

const occurrence = {
  id: "o", startAt: "2026-12-24T10:00:00Z", endAt: "2026-12-24T11:00:00Z", endedAt: "2026-12-24T10:32:00Z", callIds: ["one"],
};
const meetingOf = (more: Record<string, unknown> = {}) => ({
  meeting: { title: "Podium drawings review", conversationId: "room", invitees: [1, 2, 3, 4] },
  occurrence: { ...occurrence, ...more },
  refused: false,
  problem: null,
  load: vi.fn(),
});
const serve = (call: string, answer: { recap: Record<string, unknown> } | null) => {
  const base = `/companies/c/calls/${call}/recaps`;
  answers[`GET ${base}`] = { recaps: answer ? [answer.recap] : [] };
  if (answer) answers[`GET ${base}/rcp_1`] = answer;
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.meeting = meetingOf();
  env.w = {
    company: "c",
    foreground: true,
    session: { user: { id: "me" } },
    select: vi.fn(),
    work: {
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [{ id: "me", name: "Rohan Mehta" }, { id: "asha", name: "Asha Rao" }],
      departments: [],
    },
  };
  answers = {
    "GET /companies/c/calls/one/recap-sources": recapSourcesAnswer(),
    "GET /companies/c/calls/two/recap-sources": recapSourcesAnswer({ transcripts: [], canCreate: false, segments: [] }),
  };
  serve("one", recapApprovedAnswer());
  serve("two", null);
  env.ask.mockImplementation(async (path: string, method = "GET") => {
    const answer = answers[`${method} ${path}`];
    if (answer instanceof Error) throw answer;
    if (answer === undefined) throw new NativeApiError(500, "", `No answer for ${method} ${path}`);
    return structuredClone(answer);
  });
  // An older server has no minutes
  env.minutes.mockRejectedValue(Object.assign(new Error(), { status: 404 }));
  env.recordings.mockResolvedValue({ recordings: [], nextCursor: "" });
  env.transcripts.mockResolvedValue([]);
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
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const show = (props: MeetingRecapScreenProps = { meetingId: "m", occurrenceId: "o" }) =>
  settle(() => root.render(<MeetingRecapScreen {...props} />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label], button, [role=button]")]
    .filter((one) => (one.getAttribute("aria-label") ?? one.textContent) === label)
    .at(-1);
const press = (label: string) =>
  settle(() => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.textContent}`);
    button.click();
  });
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const posts = () => env.ask.mock.calls.filter(([, method]) => method === "POST").map(([path]) => path);

it("shows the meeting, what was agreed and who does what until when", async () => {
  const answer = recapApprovedAnswer();
  serve("one", { recap: { ...answer.recap, items: [{ ...answer.recap.items[0], dueDate: "2026-12-31" }] } });
  await show();
  expect(host.textContent).toContain("Podium drawings review");
  expect(host.textContent).toContain("Ended, 32 minutes, group of 4");
  expect(host.textContent).toContain("Plan agreed.");
  expect(host.textContent).toContain("Asha Rao, by Thu 31 Dec");
  await press("Open chat");
  expect(env.w.select).toHaveBeenCalledWith("room");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/chat/[id]", params: { id: "room", company: "c" } });
});

it("gives a person who only reads no button to change anything", async () => {
  serve("one", recapApprovedAnswer(undefined, { mine: false, canCreateTasks: false, recipientIds: [] }));
  answers["GET /companies/c/calls/one/recap-sources"] = recapSourcesAnswer({ canCreate: false });
  await show();
  expect(host.textContent).toContain("Plan agreed.");
  for (const id of ["recap-edit", "recap-write", "recap-make-task"]) expect(byId(id)).toBe(null);
  await press("More");
  expect(byId("recap-withdraw")).toBe(null);
  expect(byId("recap-words")).not.toBe(null);
});

it("makes a task only after the yes, and says before who can see it", async () => {
  answers[`${TASK}-preview`] = { outcome: "created", reviewHash: "h", audienceUserIds: ["me", "asha"], roleReaderIds: [] };
  answers[TASK] = {};
  await show();
  await press("Make a task: Send the plan");
  expect(host.textContent).toContain("Who can see the task");
  expect(host.textContent).toContain("Rohan Mehta, Asha Rao");
  expect(posts()).toEqual([`${ONE}/items/rci_1/task-preview`]);
  serve("one", recapApprovedAnswer(made));
  await settle(() => byId("recap-task-confirm")!.click());
  expect(posts()).toHaveLength(2);
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Task made" });
  await press("Open the task: Send the plan");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "t", company: "c" } });
});

it("links the task that is there already", async () => {
  answers[`${TASK}-preview`] = recapExistingTaskAnswer;
  answers[TASK] = {};
  await show();
  await press("Make a task: Send the plan");
  expect(host.textContent).toContain("This step is a task already: Send the plan, To do.");
  expect(host.textContent).toContain("Owner: you approved Asha Rao, the task has Rohan Mehta.");
  await press("Link this task");
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Task linked" });
});

it("changes to the second part, which had no captions", async () => {
  env.meeting = meetingOf({ callIds: ["one", "two"] });
  await show();
  await press("Second part");
  expect(host.textContent).not.toContain("Plan agreed.");
  expect(host.textContent).toContain("There is no recap. Captions were off in this meeting.");
  expect(byId("recap-write")).toBe(null);
  await press("First part");
  expect(host.textContent).toContain("Plan agreed.");
});

it("opens the own draft in the form, and does not show its words as a result", async () => {
  serve("one", recapDraftAnswer());
  await show();
  expect(host.textContent).toContain("Only you can see it");
  expect(host.textContent).not.toContain("Plan agreed.");
  await press("Edit recap");
  expect(env.push).toHaveBeenCalledWith({
    pathname: "/meeting/recap",
    params: { company: "c", call: "one", chat: "room", view: "edit", recap: "rcp_1" },
  });
});

it("withdraws only after a question", async () => {
  answers[`POST ${ONE}/discard`] = {};
  await show();
  await press("More");
  await settle(() => byId("recap-withdraw")!.click());
  expect(host.textContent).toContain("Withdraw this recap?");
  expect(posts()).toEqual([]);
  serve("one", null);
  await press("Withdraw recap");
  expect(posts()).toEqual([`${ONE}/discard`]);
  expect(host.textContent).not.toContain("Plan agreed.");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "Recap withdrawn" }));
});

it("shows the words behind a step", async () => {
  await show();
  await settle(() => byId("recap-step")!.click());
  expect(host.textContent).toContain("1:05 Asha: Text s1");
  expect(host.textContent).toContain("To the client.");
});

it("plays a recording and reads a transcript of this call only, with the session", async () => {
  const recording = { id: "r", callId: "one", state: "ready", canPlay: true, durationMs: 1_930_000, expiresAt: "2027-03-24T12:00:00Z" };
  env.recordings.mockResolvedValue({ recordings: [{ ...recording, id: "x", callId: "other" }, recording], nextCursor: "" });
  env.transcripts.mockResolvedValue([{ id: "cap", callId: "one", complete: true }]);
  env.transcript.mockResolvedValue({
    transcript: null,
    next: 0,
    segments: [
      { segmentId: "s1", speakerName: "Asha", startMs: 65000, text: "Hello", consentState: "granted" },
      { segmentId: "s2", speakerName: "Dev", startMs: 66000, text: "", consentState: "withdrawn" },
    ],
  });
  await show();
  expect(host.textContent).toContain("32 min, kept for 90 days");
  await press("Play recording, 32 min, kept for 90 days");
  const video = host.querySelector("video")!;
  expect(video.getAttribute("src")).toBe("play/c/r");
  expect(video.title).toBe("Bearer secret");
  await press("Open the transcript, written from captions");
  expect(host.textContent).toContain("Hello");
  expect(host.textContent).toContain("Not kept.");
  // The access is being checked: nothing private stays in front
  env.w = { ...env.w, foreground: false };
  await show();
  expect(host.querySelector("video")).toBe(null);
  expect(host.textContent).not.toContain("Hello");
});

it("works for a call without a meeting, and says when it did not load", async () => {
  answers[`GET ${BASE}`] = new NativeApiError(503, "", "Busy");
  await show({ call: "one", conversationId: "room" });
  expect(host.textContent).toContain("The recap did not load");
  serve("one", recapApprovedAnswer());
  await press("Try again");
  expect(host.textContent).toContain("After the call");
  expect(host.textContent).toContain("Plan agreed.");
});

it("says that a meeting is gone", async () => {
  env.meeting = { ...meetingOf(), meeting: null, occurrence: undefined, refused: true };
  await show();
  expect(host.textContent).toContain("This is not available any more");
  expect(env.ask).not.toHaveBeenCalled();
});

const MINUTES = { state: "ready", recapId: "rcp_1", transcriptId: "trn", summary: true, checked: false, retentionDays: 90 };

it("shows the minutes with the record, and says that the computer wrote them", async () => {
  env.minutes.mockResolvedValue(MINUTES);
  env.transcript.mockResolvedValue({ transcript: null, segments: [] });
  serve("one", { recap: { ...recapApprovedAnswer().recap, origin: "auto", mine: false } });
  await show();
  expect(host.textContent).toContain("What was agreed");
  expect(host.textContent).not.toContain("What we agreed");
  expect(host.textContent).toContain("Plan agreed.");
  expect(host.textContent).toContain("Written by the computer. Not checked by a person.");
  expect(byId("recap-write")).toBe(null);
  await press("Open the written record, what each person said");
  expect(env.transcript.mock.calls[0]).toContain("trn");
  expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Written record");
  await press("More");
  expect(byId("recap-withdraw")).toBe(null);
});

it("names who said a next step of the minutes, because the computer chooses nobody for it", async () => {
  env.minutes.mockResolvedValue(MINUTES);
  const { recap } = recapApprovedAnswer();
  const [step] = recap.items as Record<string, unknown>[];
  const said = (segmentId: string, speakerName: string) => ({ segmentId, revision: 1, textHash: "h", startMs: 0, endMs: 900, speakerName, text: "I will send it." });
  serve("one", { recap: {
    ...recap, origin: "auto", mine: false,
    sources: [said("s_1", "Aditi Rao"), said("s_2", "Aditi Rao"), said("s_3", "Kabir Patel"), said("s_4", "Dev Kulkarni")],
    items: [{ ...step, ownerId: "", dueDate: "", segmentIds: ["s_1", "s_2"] }, { ...step, id: "rci_2", ownerId: "", dueDate: "", segmentIds: ["s_2", "s_3"] }],
  } });
  await show();
  const steps = [...host.querySelectorAll('[data-testid="recap-step"]')].map((one) => one.textContent);
  expect(steps[0]).toContain("Said by Aditi Rao");
  expect(steps[0]).not.toContain(" and ");
  expect(steps[1]).toContain("Said by Aditi Rao and Kabir Patel");
});

it("shows the minutes before a recap that a person wrote, and keeps both", async () => {
  const { recap } = recapApprovedAnswer();
  env.minutes.mockResolvedValue({ ...MINUTES, recapId: "rcp_2" });
  const auto = { ...recap, id: "rcp_2", origin: "auto" };
  answers[`GET ${BASE}`] = { recaps: [recap, auto] };
  answers[`GET ${BASE}/rcp_2`] = { recap: auto };
  await show();
  expect(host.textContent).toContain("What was agreed");
  await press("More");
  expect(find("Withdraw minutes, Nobody can read them any more") ?? byId("recap-withdraw")).toBeTruthy();
  await settle(() => byId("recap-other")!.click());
  expect(host.textContent).toContain("What we agreed");
});

it("has only the record when there is no summary", async () => {
  env.minutes.mockResolvedValue({ ...MINUTES, recapId: "", summary: false });
  serve("one", null);
  await show();
  expect(host.textContent).toContain("Only the written record. The summary could not be made.");
  expect(byId("minutes-record")).not.toBe(null);
  expect(host.textContent).not.toContain("No recap");
});

it("shows the minutes as soon as they are written", async () => {
  env.minutes.mockResolvedValue({ ...MINUTES, state: "writing", recapId: "", transcriptId: "" });
  const auto = { ...recapApprovedAnswer().recap, origin: "auto" };
  serve("one", { recap: { ...auto, state: "generating" } });
  await show();
  expect(host.textContent).toContain("The minutes are being written.");
  expect(byId("recap-write")).toBe(null);
  expect(byId("minutes-record")).toBe(null);
  env.minutes.mockResolvedValue(MINUTES);
  serve("one", { recap: auto });
  await settle(() => vi.advanceTimersByTime(30_000));
  await settle();
  expect(host.textContent).toContain("Plan agreed.");
  expect(host.textContent).not.toContain("being written");
});

it("has Try again for the host when writing failed, and nobody spoke has its words", async () => {
  serve("one", null);
  env.minutes.mockImplementation(async (_path: string, method?: string) =>
    method ? { ...MINUTES, state: "writing" } : { ...MINUTES, state: "failed", transcriptId: "", canControl: true });
  await show();
  expect(host.textContent).toContain("The minutes could not be written.");
  env.minutes.mockResolvedValue({ ...MINUTES, state: "writing", transcriptId: "" });
  await press("Try again");
  expect(env.minutes).toHaveBeenCalledWith("/companies/c/calls/one/minutes/retry?occurrence=o", "POST", undefined);
  expect(host.textContent).toContain("The minutes are being written.");
  await settle(() => root.render(null));
  env.minutes.mockResolvedValue({ state: "none", reason: "nobody_spoke" });
  await show();
  expect(host.textContent).toContain("Nobody spoke. There are no minutes.");
});

it("says that minutes are off only for a meeting, and only when there is no recap", async () => {
  env.minutes.mockResolvedValue({ state: "off", reason: "meeting_switch" });
  await show();
  expect(host.textContent).toContain("What we agreed");
  expect(host.textContent).not.toContain("Minutes");
  serve("one", null);
  await settle(() => root.render(null));
  await show();
  expect(host.textContent).toContain("Minutes are off for this meeting.");
  await settle(() => root.render(null));
  await show({ call: "one", conversationId: "room" });
  expect(host.textContent).not.toContain("Minutes");
});
