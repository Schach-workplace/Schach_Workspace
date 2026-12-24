// U-CALL-08: ringing for one minute, then did not answer.
import { expect, it } from "vitest";
import { callPeople, RING_MS } from "./callPeople";

const start = 1_000_000;
const members = [
  { userId: "me", mayAnswer: true },
  { userId: "aditi", mayAnswer: true },
  { userId: "rohan", mayAnswer: true },
  { userId: "viewer", mayAnswer: false },
];
const facts = { live: true, createdAt: start, participants: [{ userId: "me", state: "accepted" }] };
const words = (changes: Partial<Parameters<typeof callPeople>[0]["facts"]> = {}, now = start + 1000) =>
  Object.fromEntries(callPeople({ members, me: "me", now, facts: { ...facts, ...changes } }).map((one) => [one.userId, one.state]));

it("rings for one minute at everyone who may answer, never at a viewer", () => {
  expect(words()).toEqual({ aditi: "ringing", rohan: "ringing" });
  expect(words({}, start + RING_MS - 1)).toEqual({ aditi: "ringing", rohan: "ringing" });
  expect(words({}, start + RING_MS)).toEqual({ aditi: "did_not_answer", rohan: "did_not_answer" });
});

it("changes the word of the person who did something", () => {
  const participants = (state: string) => [...facts.participants, { userId: "aditi", state }];
  for (const [state, word] of [
    ["accepted", "connecting"],
    ["admitted", "connecting"],
    ["connecting", "connecting"],
    ["media_active", "in_call"],
    ["reconnecting", "reconnecting"],
    ["left", "left"],
    ["declined", "declined"],
    ["missed", "did_not_answer"],
    ["kicked", "removed"],
    ["invited", "ringing"],
    ["ringing", "ringing"],
  ])
    expect(words({ participants: participants(state) })).toEqual({ aditi: word, rohan: "ringing" });
});

it("follows the server's own list of people who were called", () => {
  const invited = [
    { userId: "aditi", state: "missed" },
    { userId: "rohan", state: "invited" },
  ];
  // Rohan's phone has not told that it rings: no word says so yet
  expect(words({ invited })).toEqual({ aditi: "did_not_answer", rohan: "calling" });
  expect(words({ invited: [invited[1]] })).toEqual({ rohan: "calling" });
  expect(words({ invited: [{ userId: "rohan", state: "ringing" }] })).toEqual({ rohan: "ringing" });
  expect(words({ invited }, start + RING_MS)).toEqual({ aditi: "did_not_answer", rohan: "did_not_answer" });
});

it("rings at nobody after the end, or when the start is not known", () => {
  expect(words({ live: false })).toEqual({ aditi: "did_not_answer", rohan: "did_not_answer" });
  expect(words({ createdAt: null })).toEqual({ aditi: "did_not_answer", rohan: "did_not_answer" });
});

it("shows a person in the call who is not in the list of members", () => {
  expect(words({ participants: [{ userId: "guest", state: "media_active" }] })).toMatchObject({ guest: "in_call" });
});
