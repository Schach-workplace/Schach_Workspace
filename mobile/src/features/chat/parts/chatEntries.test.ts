// U-CHAT-12: calls stand at the right time between the messages.
import { describe, expect, it } from "vitest";
import { chatEntries, isChatCall, type ChatCall } from "./chatEntries";

const at = (minute: string) => `2026-12-15T10:${minute}:00Z`;
const message = (id: string, minute: string) => ({ id, createdAt: at(minute) });
const call = (id: string, minute: string): ChatCall => ({
  id,
  kind: "audio",
  state: "ended",
  createdBy: "alice",
  createdAt: at(minute),
});
const ids = (list: { id: string }[]) => list.map((entry) => entry.id);

describe("chatEntries", () => {
  const messages = [message("m1", "10"), message("m2", "20")];
  const none: typeof messages = [];

  it("puts every call once between the messages by time", () => {
    // The server sends the newest call first
    const calls = [call("late", "30"), call("middle", "15"), call("early", "05")];
    expect(ids(chatEntries(messages, calls, false))).toEqual(["early", "m1", "middle", "m2", "late"]);
    expect(ids(calls)).toEqual(["late", "middle", "early"]);
  });

  it("puts a call before the message of the same time", () => {
    expect(ids(chatEntries(messages, [call("same", "20")], false))).toEqual(["m1", "same", "m2"]);
  });

  it("leaves out calls from before the oldest loaded message while there are older ones", () => {
    const calls = [call("middle", "15"), call("early", "05")];
    expect(ids(chatEntries(messages, calls, true))).toEqual(["m1", "middle", "m2"]);
    expect(chatEntries(none, calls, true)).toEqual([]);
  });

  it("shows calls in a chat without messages", () => {
    expect(ids(chatEntries(none, [call("b", "20"), call("a", "10")], false))).toEqual(["a", "b"]);
  });

  it("knows a call from a message", () => {
    expect(chatEntries(messages, [call("late", "30")], false).map((entry) => isChatCall(entry))).toEqual([false, false, true]);
  });
});
