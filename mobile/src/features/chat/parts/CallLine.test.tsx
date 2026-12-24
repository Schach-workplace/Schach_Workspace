// @vitest-environment happy-dom
// C-CHAT-03: the words of every call, and what a tap does.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CallLine, callLength, callWords } from "./CallLine";
import type { ChatCall } from "./chatEntries";

vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});

const base: ChatCall = { id: "call", kind: "audio", state: "ended", createdBy: "alice", createdAt: "2026-12-15T10:00:00Z" };
const talked = { answered: true, connectedAt: "2026-12-15T10:00:05Z", endedAt: "2026-12-15T10:04:17Z" };

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (element: ReactElement) => act(async () => root.render(element));
function byLabel(label: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`Nothing is called ${label} in ${host.innerHTML}`);
  return found;
}
const press = (label: string) => act(async () => byLabel(label).click());
const iconNames = () => [...host.querySelectorAll("[data-icon]")].map((icon) => icon.getAttribute("data-icon"));

describe("callWords", () => {
  it.each<[string, Partial<ChatCall>, string, string, string, boolean]>([
    ["a finished call", talked, "bob", "Voice call", "4:12", false],
    ["a finished video call", { ...talked, kind: "video" }, "alice", "Video call", "4:12", false],
    ["a finished call without a length", { answered: true }, "bob", "Voice call", "Ended", false],
    ["a call that was cut", { ...talked, kind: "video", phase: "failed" }, "alice", "Video call, cut", "4:12, network dropped", true],
    ["a call I missed", { state: "missed", kind: "video" }, "bob", "Missed video call", "You did not answer", true],
    ["a call nobody answered", { state: "missed" }, "alice", "Voice call", "No answer", true],
    ["a call I declined", { declined: true }, "bob", "Voice call", "You declined", true],
    ["a call that was declined", { declined: true }, "alice", "Voice call", "Declined", true],
    ["a call I cancelled", { phase: "cancelled" }, "alice", "Voice call", "Cancelled", true],
    ["a call the other person cancelled", { phase: "cancelled" }, "bob", "Missed voice call", "You did not answer", true],
    ["a call that failed", { phase: "failed" }, "alice", "Voice call", "Failed, could not connect", true],
    ["a call that runs", { state: "active", answered: true }, "bob", "Voice call", "In progress", false],
    ["a huddle that runs", { mode: "huddle", state: "active" }, "alice", "Huddle", "In progress", false],
    ["a huddle nobody joined", { mode: "huddle", answered: false }, "alice", "Huddle", "Ended", false],
    ["a voice room", { mode: "voice_room", answered: true }, "alice", "Voice room", "Ended", false],
    ["a meeting", { meeting: true, kind: "video" }, "alice", "Meeting", "Ended", false],
  ])("names %s", (_name, call, user, title, detail, problem) => {
    expect(callWords({ ...base, ...call }, user)).toMatchObject({ title, detail, problem });
  });
});

describe("callLength", () => {
  it("is unknown when the server does not say it", () => {
    expect(callLength({ connectedAt: talked.connectedAt, endedAt: "" })).toBeUndefined();
    expect(callLength({ endedAt: talked.endedAt })).toBeUndefined();
    expect(callLength({ connectedAt: talked.endedAt, endedAt: talked.connectedAt })).toBeUndefined();
  });

  it("shows hours", () => {
    const call = { ...base, ...talked, endedAt: "2026-12-15T11:04:17Z" };
    expect(callWords(call, "bob").detail).toBe("1:04:12");
  });
});

describe("CallLine", () => {
  const line = (call: Partial<ChatCall>, props: Partial<Parameters<typeof CallLine>[0]> = {}) =>
    show(<CallLine call={{ ...base, ...call }} user="bob" name="Aditi Rao" time="3:10 pm" {...props} />);

  it("calls back with a tap, and says the length in words", async () => {
    const onCall = vi.fn();
    const onOpen = vi.fn();
    await line(talked, { onCall, onOpen });
    await press("Aditi Rao: Voice call, 4 minutes 12 seconds, 3:10 pm");
    expect(onCall).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("shows a missed call with its own sign, not only in red", async () => {
    await line({ state: "missed" }, { onCall: vi.fn() });
    expect(byLabel("Aditi Rao: Missed voice call, You did not answer, 3:10 pm")).toBeTruthy();
    expect(iconNames()).toEqual(["missedCall"]);
  });

  it.each<[string, Partial<ChatCall>, string]>([
    ["a huddle", { mode: "huddle" }, "Huddle, Ended"],
    ["a voice room", { mode: "voice_room" }, "Voice room, Ended"],
    ["a meeting", { meetingId: "m1" }, "Meeting, Ended"],
    ["a call that runs", { state: "active" }, "Voice call, In progress"],
  ])("never calls back from %s, it opens it", async (_name, call, words) => {
    const onCall = vi.fn();
    const onOpen = vi.fn();
    await line(call, { onCall });
    expect(host.querySelector("[role=button]")).toBeNull();
    await line(call, { onCall, onOpen });
    await press(`Aditi Rao: ${words}, 3:10 pm`);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onCall).not.toHaveBeenCalled();
  });

  it("offers the recap only when people talked", async () => {
    const onRecap = vi.fn();
    const onCall = vi.fn();
    await line(talked, { onRecap, onCall });
    await press("Recap of the voice call, 3:10 pm");
    expect(onRecap).toHaveBeenCalledTimes(1);
    expect(onCall).not.toHaveBeenCalled();
    await line({ state: "missed" }, { onRecap, onCall });
    expect(host.textContent).not.toContain("Recap");
  });
});
