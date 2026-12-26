// @vitest-environment happy-dom
// U-CALL-13: recording. States and their words, rights, and the notice, once for each recording.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  recordingBanner,
  recordingFailureText,
  recordingStateLabel,
  type CallRecordingState,
  type CallRecordingView,
} from "../../../../../shared/communication/callRecording";
import { useRecordingTools, type RecordingTools } from "./useCallRecording";

const env = vi.hoisted(() => ({
  status: {} as Record<string, unknown>,
  start: vi.fn(),
  stop: vi.fn(),
  answer: vi.fn(),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../../client", () => ({ client: { generation: 1 } }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../../callRecordingClient", () => ({
  fetchRecordingStatus: async () => env.status,
  startRecording: env.start,
  stopRecording: env.stop,
  answerRecordingConsent: env.answer,
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const view = (more: Partial<CallRecordingView> = {}): CallRecordingView => ({
  id: "one", callId: "call", conversationId: "r", state: "recording", reason: "", requestedBy: "a", requestedAt: "", version: 1,
  myConsent: "not_required", pendingUserIds: [], consentRequired: 0, consentGranted: 0, capturing: true, canStop: false,
  canPlay: false, noticeOnly: true, ...more,
});
let root: Root;
let tools: RecordingTools;
let visit = "first";
function Probe({ call }: { call: string }) {
  const value = useRecordingTools("c", call, "r", null, visit);
  useLayoutEffect(() => {
    tools = value;
  });
  return null;
}
const show = (status: Record<string, unknown>, call = "call") => {
  env.status = { recording: null, canRecord: false, available: true, ...status };
  return act(async () => root.render(<Probe call={call} />));
};
const again = async () => {
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
};

beforeEach(() => {
  vi.clearAllMocks();
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("has no Record without the right, or when the server cannot record", async () => {
  await show({});
  expect(tools).toMatchObject({ record: undefined, stop: undefined, recording: false, notice: null });
  await again();
  await show({ canRecord: true, available: false });
  expect(tools.record).toBeUndefined();
});

it("records at once, and only the person with the right stops it", async () => {
  await show({ canRecord: true });
  env.start.mockImplementation(async () => {
    env.status = { ...env.status, recording: view({ id: "started", canStop: true }) };
    return env.status.recording;
  });
  await act(async () => tools.record!());
  expect(env.start).toHaveBeenCalledExactlyOnceWith("c", "call", "key");
  expect(tools).toMatchObject({ recording: true, record: undefined });
  await act(async () => tools.stop!());
  expect(env.stop).toHaveBeenCalledExactlyOnceWith("c", "call", "started");
  await again();
  await show({ recording: view({ id: "started" }) });
  expect(tools.stop).toBeUndefined();
});

it("keeps the reason when an action fails", async () => {
  await show({ canRecord: true });
  const error = Object.assign(new Error("x"), { code: "recording_unavailable" });
  env.start.mockRejectedValueOnce(error);
  await act(async () => tools.record!());
  expect(tools).toMatchObject({ error, busy: false });
});

it("tells everyone once for each recording, also a person who joins late", async () => {
  // The recording runs already when this person comes
  await show({ recording: view({ id: "late" }) });
  expect(tools.notice?.id).toBe("late");
  await act(async () => tools.noticeRead());
  expect(tools.notice).toBeNull();
  expect(tools.recording).toBe(true);
  await again();
  await show({ recording: view({ id: "late" }) });
  expect(tools.notice).toBeNull();
  await again();
  await show({ recording: view({ id: "second" }) });
  expect(tools.notice?.id).toBe("second");
});

it("tells a person again who left and joined again", async () => {
  await show({ recording: view({ id: "same" }) });
  await act(async () => tools.noticeRead());
  expect(tools.notice).toBeNull();
  await again();
  visit = "next";
  await show({ recording: view({ id: "same" }) });
  expect(tools.notice?.id).toBe("same");
  await act(async () => tools.noticeRead());
  expect(tools.notice).toBeNull();
});

it("shows a recording also when no live signal came", async () => {
  vi.useFakeTimers();
  try {
    await show({ recording: view({ id: "quiet", state: "consent_pending", capturing: false, noticeOnly: false, myConsent: "granted" }) });
    expect(tools.recording).toBe(false);
    env.status = { ...env.status, recording: view({ id: "quiet", noticeOnly: false, myConsent: "granted" }) };
    await act(async () => void (await vi.advanceTimersByTimeAsync(6000)));
    expect(tools.recording).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("asks for consent only when the recording needs it, and lets me take it back", async () => {
  await show({ recording: view({ id: "old", noticeOnly: false, state: "consent_pending", myConsent: "pending" }) });
  expect(tools.question?.id).toBe("old");
  expect(tools.notice).toBeNull();
  await act(async () => tools.answer("granted"));
  expect(env.answer).toHaveBeenLastCalledWith("c", "call", "old", "granted");
  await again();
  await show({ recording: view({ id: "old", noticeOnly: false, myConsent: "granted" }) });
  expect(tools.question).toBeNull();
  await act(async () => tools.withdraw!());
  expect(env.answer).toHaveBeenLastCalledWith("c", "call", "old", "declined");
});

describe("the words", () => {
  const states: CallRecordingState[] = [
    "requested", "consent_pending", "recording", "stopping", "processing", "ready", "failed", "expired", "deleted",
  ];
  it.each(states)("%s has a word", (state) => expect(recordingStateLabel(state)).toBeTruthy());
  it("says Recording while something is captured", () => {
    expect(recordingBanner(view())).toMatchObject({ tone: "live", title: "Recording" });
  });
  it.each(["consent_declined", "host_stopped", "quota_exceeded", "something_new"])("a failure has a reason: %s", (reason) => {
    expect(recordingFailureText(reason)).not.toContain("_");
  });
});
