// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import ChatCallHistory, { callHistoryStatus, chatEntries, type ChatCall } from "./ChatCallHistory";
import * as sharedCallHistory from "../../shared/communication/callHistory";
import { registerCallHistoryCases } from "../../shared/communication/callHistory.cases";

// The web history registers the same cases (T008.03 label parity).
registerCallHistoryCases(it, expect, sharedCallHistory);

const base: ChatCall = { id: "call", kind: "audio", state: "active", createdBy: "alice", createdAt: "2026-12-15T10:00:00Z" };
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

// T007.04: rows the server writes on call_missed and on last-leave reconciliation.
it.each([
  ["missed, seen by the callee", { state: "missed", answered: false }, "bob", "Missed"],
  ["missed, seen by the caller", { state: "missed", answered: false }, "alice", "No answer"],
  ["ended after everyone left an answered call", { state: "ended", answered: true }, "bob", "Completed"],
  ["ended after everyone left, seen by the caller", { state: "ended", answered: true }, "alice", "Completed"],
  ["still active", { state: "active", answered: true }, "bob", "In progress"],
  ["declined", { state: "ended", declined: true }, "bob", "Declined"],
] as const)("projects a %s call", (_name, row, user, status) => {
  expect(callHistoryStatus({ ...base, ...row }, user)).toBe(status);
});

it("announces a missed call with its direction for assistive technology", () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ChatCallHistory, { call: { ...base, state: "missed" }, user: "bob", onCall: () => {} })));
  const button = host.querySelector("[role=button]");
  expect(button?.getAttribute("aria-label")).toMatch(/^Voice call, Missed, Incoming, /);
});

it("places a reconciled call once in the timeline", () => {
  const messages = [{ id: "m1", createdAt: "2026-12-15T09:59:00Z" }, { id: "m2", createdAt: "2026-12-15T10:01:00Z" }] as never[];
  const entries = chatEntries(messages, [{ ...base, state: "ended", answered: true }], false);
  expect(entries.map((entry) => (entry as { id: string }).id)).toEqual(["m1", "call", "m2"]);
});

it("labels a meeting call as meeting history and never offers ordinary redial", () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ChatCallHistory, { call: { ...base, meeting: true, kind: "video", state: "ended" }, user: "alice", onCall: () => {} })));
  expect(host.textContent).toContain("Meeting · Ended");
  expect(host.querySelector("[role=button]")).toBeNull();
});

// T034: a huddle or voice room session rang nobody: it is never "Missed" or
// "No answer", and its row never re-dials a ringing call.
it.each([
  ["an active huddle", { mode: "huddle", state: "active" }, "Huddle", "In progress"],
  ["an ended huddle nobody else joined", { mode: "huddle", state: "ended", answered: false }, "Huddle", "Ended"],
  ["an ended voice room session", { mode: "voice_room", state: "ended", answered: true }, "Voice room", "Ended"],
] as const)("labels %s", (_name, row, kind, status) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ChatCallHistory, { call: { ...base, ...row }, user: "alice", onCall: () => {} })));
  expect(host.textContent).toContain(`${kind} · ${status}`);
  expect(host.querySelector("[role=button]")).toBeNull();
});
