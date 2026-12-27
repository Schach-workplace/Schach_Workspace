// @vitest-environment happy-dom
// C-MEET-07: one line of notices: the most important first, and none is lost.
import { expect, it, vi } from "vitest";
import { noticeQueue, type CallNoticeData } from "../../../ui/CallNotice";
import { meetingNotices, type MeetingNoticesInput } from "./useMeetingNotices";

vi.mock("../../../ui/icons", () => ({ icons: new Proxy({}, { get: (_target, name) => String(name) }) }));
vi.mock("react-native", async () => await vi.importActual("react-native-web"));

const calm: MeetingNoticesInput = { onMicrophone: vi.fn(), onCamera: vi.fn(), onWaiting: vi.fn(), onTakeOver: vi.fn() };
const rights = {
  audioMuted: false,
  canUnmute: true,
  unmuteRequested: false,
  videoStopped: false,
  shareStopped: false,
  canClaimHost: false,
};

/** What a person reads, one after the other, until nothing new comes. */
function read(notices: readonly CallNoticeData[]) {
  const gone: string[] = [];
  const words: string[] = [];
  for (;;) {
    const now = noticeQueue(notices, gone).at(0);
    if (!now) return words;
    words.push(now.text);
    if (now.stays) return words;
    gone.push(now.id);
  }
}

it("says nothing when all is well", () => {
  expect(meetingNotices({ ...calm, me: rights })).toEqual([]);
});

it("tells the most important first and loses none", () => {
  const words = read(
    meetingNotices({
      ...calm,
      told: ["Headset connected.", "", "Headset connected."],
      hands: [{ id: "a", name: "Rohan Verma" }],
      recording: true,
      me: { ...rights, audioMuted: true, videoStopped: true, shareStopped: true },
      waiting: ["1", "2"],
      hostGone: true,
      problems: ["The microphone is in use."],
      reconnecting: true,
    }),
  );
  expect(words).toEqual([
    "The host is gone",
    "The microphone is in use.",
    "2 people are waiting to join",
    "The host muted you",
    "The host stopped your camera",
    "The host does not let you present now",
    "This call is being recorded",
    "Rohan raised a hand",
    "Headset connected.",
    // The lost connection is the most important, so it stays after all others
    "Weak network. Connecting again…",
  ]);
});

it("tells a listener of a large meeting one thing only", () => {
  const me = { ...rights, audioMuted: true, canUnmute: false, videoStopped: true, shareStopped: true, listener: true };
  expect(read(meetingNotices({ ...calm, me }))).toEqual(["Many people are here, so you listen. Raise your hand to speak."]);
});

it("shows a notice again when it becomes the one that stays", () => {
  const during = meetingNotices({ ...calm, hostGone: true, reconnecting: true });
  const gone = during.filter(({ stays }) => !stays).map(({ id }) => id);
  const after = noticeQueue(meetingNotices({ ...calm, hostGone: true }), gone);
  expect(after.map(({ text, stays }) => [text, stays])).toEqual([["The host is gone", true]]);
});

it("follows the rule of the host for the microphone", () => {
  const of = (me: Partial<typeof rights>) => meetingNotices({ ...calm, me: { ...rights, audioMuted: true, ...me } })[0];
  expect(of({}).action?.label).toBe("Turn on");
  of({}).action?.onPress();
  expect(calm.onMicrophone).toHaveBeenCalledOnce();
  expect(of({ unmuteRequested: true }).text).toBe("The host asks you to turn on your microphone");
  expect(of({ canUnmute: false })).toMatchObject({ text: "The host keeps microphones off" });
  expect(of({ canUnmute: false }).action).toBeUndefined();
});

it("offers Take over only to people who may", () => {
  expect(meetingNotices({ ...calm, hostGone: true, me: rights })[0].action).toBeUndefined();
  expect(meetingNotices({ ...calm, hostGone: true, me: { ...rights, canClaimHost: true } })[0].action?.label).toBe("Take over");
});

it("tells again when one more person waits", () => {
  const one = meetingNotices({ ...calm, waiting: ["1"] });
  expect(one[0].text).toBe("1 person is waiting to join");
  expect(noticeQueue(meetingNotices({ ...calm, waiting: ["1", "2"] }), [one[0].id])).toHaveLength(1);
});
