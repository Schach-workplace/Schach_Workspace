// U-CALL-07: no end of a call without a result.
import { expect, it } from "vitest";
import { callEnding } from "./callEnding";

it.each([
  ["missed", "ring_timeout", "no_answer"],
  ["missed", "busy", "busy"],
  ["missed", "connect_timeout", "could_not_connect"],
  ["declined", "declined", "declined"],
  ["cancelled", "caller_left", "ended_by_them"],
  ["cancelled", "caller_cancelled", "ended_by_them"],
  ["ended", "participant_hung_up", "ended_by_them"],
  ["ended", "ended_for_everyone", "ended_by_them"],
  ["ended", "last_leave", "ended_by_them"],
  ["ended", "voice_room_closed", "ended_by_them"],
  ["ended", "empty_after_grace", "cut"],
  ["failed", "connectivity_failed", "could_not_connect"],
])("reads %s with %s as %s", (phase, endReason, ending) => {
  expect(callEnding({ phase, endReason })).toBe(ending);
});

it("says only that the call ended when the reason is new or missing", () => {
  expect(callEnding({ phase: "ended", endReason: "something_new" })).toBe("ended");
  expect(callEnding({ phase: "missed", endReason: "toString" })).toBe("ended");
  expect(callEnding({ phase: "ended" })).toBe("ended");
  expect(callEnding({ phase: "a_new_phase" })).toBe("ended");
  expect(callEnding({ disconnect: 99 })).toBe("ended");
  expect(callEnding({})).toBe("ended");
});

it("reads the phase of an older server that gives no reason", () => {
  expect(callEnding({ phase: "missed" })).toBe("no_answer");
  expect(callEnding({ phase: "declined" })).toBe("declined");
  expect(callEnding({ phase: "cancelled" })).toBe("ended_by_them");
  expect(callEnding({ phase: "failed" })).toBe("could_not_connect");
});

it("knows what this person did", () => {
  expect(callEnding({ byMe: true, phase: "ended", endReason: "participant_hung_up" })).toBe("ended_by_me");
  expect(callEnding({ byMe: true, phase: "cancelled", endReason: "caller_cancelled" })).toBe("ended_by_me");
  expect(callEnding({ startedByMe: true, phase: "cancelled", endReason: "caller_left" })).toBe("cut");
});

it("knows a host, another device, lost access and a lost connection", () => {
  expect(callEnding({ disconnect: 4 })).toBe("removed");
  expect(callEnding({ disconnect: 2 })).toBe("moved");
  // The call goes on elsewhere: closing the note here is not an end by me.
  expect(callEnding({ reconnect: "handed_off", byMe: true })).toBe("moved");
  expect(callEnding({ reconnect: "denied" })).toBe("access_ended");
  expect(callEnding({ reconnect: "expired" })).toBe("cut");
  expect(callEnding({ reconnect: "ended" })).toBe("ended");
  expect(callEnding({ reconnect: "ended", endReason: "ended_for_everyone" })).toBe("ended_by_them");
  expect(callEnding({ disconnect: 7 })).toBe("could_not_connect");
  for (const disconnect of [3, 6, 9, 14, 15]) expect(callEnding({ disconnect })).toBe("cut");
  // The room was closed: the server knows more, and until then it is only over.
  expect(callEnding({ disconnect: 5 })).toBe("ended");
  expect(callEnding({ disconnect: 5, phase: "missed", endReason: "ring_timeout" })).toBe("no_answer");
});
