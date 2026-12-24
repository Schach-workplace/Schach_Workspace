// U-CALL-14: one plain sentence for every call error and limit. No code and no words of the server on the screen.
import { describe, expect, it, vi } from "vitest";
import { CALL_OFFLINE, callErrorText, callFailedMessage } from "./callErrors";

const answer = (status: number, code: string, message = "SERVER WORDS") => Object.assign(new Error(message), { status, code });

const CODES: [number, string][] = [
  [503, "calls_unconfigured"], [503, "call_busy"], [503, "stage_busy"], [409, "user_busy"], [409, "room_call_busy"],
  [409, "call_full"], [409, "answered_elsewhere"], [409, "handoff_unavailable"], [410, "handed_off"], [410, "call_ended"],
  [410, "call_expired"], [409, "call_not_answered"], [409, "not_in_call"], [409, "person_not_in_call"], [409, "stale_reservation"],
  [403, "call_token_outdated"], [403, "call_seat_lapsed"], [410, "reconnect_expired"], [429, "renewal_limit"], [429, "handoff_limit"],
  [410, "voice_room_closed"], [409, "voice_room_archived"], [409, "voice_room_exists"], [409, "stage_not_started"],
  [409, "stage_full"], [409, "stage_client_unsupported"], [409, "recording_consent_required"], [409, "recording_no_guests"],
];

describe("callErrorText", () => {
  it.each(CODES)("%i %s has its own words", (status, code) => {
    const words = callErrorText(answer(status, code));
    expect(words).not.toContain("SERVER WORDS");
    expect(words).not.toContain(code);
    expect(words).not.toContain("_");
    expect(words).not.toContain("Something went wrong");
    expect(words).toMatch(/\.$/);
  });

  it("says how many people fill a call", () => {
    expect(callErrorText(answer(409, "call_full", "This call is full (50 people). You can join when someone leaves."))).toBe(
      "This call is full with 50 people. You can join when someone leaves.",
    );
    expect(callErrorText(answer(409, "call_full"))).toBe("This call is full. You can join when someone leaves.");
  });

  it("knows a missing connection, also without a code", () => {
    expect(callErrorText(answer(0, "network"))).toBe(CALL_OFFLINE);
    expect(callErrorText(answer(0, ""))).toBe(CALL_OFFLINE);
    expect(callErrorText(new Error("You are offline. Connect to the internet to call."))).toBe(CALL_OFFLINE);
  });

  it.each([
    ["Microphone access is off for Workspace. Allow it in the device Settings.", /Allow it in the phone settings/],
    ["Microphone permission is required to join a call.", /Allow it in the phone settings/],
    ["No microphone was found. Connect one.", /finds no microphone/],
    ["The microphone is in use by another app or could not start.", /Another app uses the microphone/],
    ["Install the current native development build to use calling.", /^Update Workplace/],
    ["This build could not start the call runtime.", /^Update Workplace/],
    ["The account changed during call setup.", /account changed/],
    ["The conversation changed during call setup.", /another chat/],
  ])("%s", (words, expected) => {
    expect(callErrorText(new Error(words))).toMatch(expected);
  });

  it("has a sentence for everything else, and shows nothing of the server", () => {
    for (const error of [answer(500, "internal", "pq: deadlock"), answer(500, "", "microphone table is locked"), null, "x"])
      expect(callErrorText(error)).toBe("Something went wrong. Try again in a moment.");
    expect(callErrorText(answer(403, "forbidden"))).toBe("You cannot call in this chat.");
    expect(callErrorText(answer(429, "whatever"))).toContain("Wait a minute");
  });
});

describe("callFailedMessage", () => {
  it("offers a second try only where it can help", () => {
    const again = vi.fn();
    const offline = callFailedMessage("Could not call Aditi", answer(0, "network"), again);
    expect(offline).toMatchObject({ kind: "failed", title: "Could not call Aditi", detail: CALL_OFFLINE, action: { label: "Try again" } });
    offline.action!.onPress();
    expect(again).toHaveBeenCalledOnce();
    expect(callFailedMessage("Could not call Aditi", answer(503, "calls_unconfigured"), again).action).toBeUndefined();
  });
});
