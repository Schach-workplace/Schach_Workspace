// @vitest-environment happy-dom
// U-CALL-06: the time starts at the answer. A missing field gives Connecting, never a wrong time.
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readCallFacts, useCallFacts } from "./useCallFacts";

const env = vi.hoisted(() => ({
  requestCall: vi.fn(),
  hints: new Set<(hint: { kind: string; conversationId: string; eventKind?: string }) => void>(),
  released: 0,
}));
vi.mock("../../../client", () => ({ client: { token: "token", requestCall: env.requestCall } }));
vi.mock("../../../realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      onHint(listener: never) {
        env.hints.add(listener);
        return () => env.hints.delete(listener);
      },
    },
    release: () => void env.released++,
  }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const rang = "2026-12-24T10:00:00Z";
const answered = "2026-12-24T10:00:20Z";
const answer = (call: Record<string, unknown>, participants: any[] = []) => ({
  call: { state: "active", createdAt: rang, createdBy: "rohan", ...call },
  participants,
});
const reads = () => env.requestCall.mock.calls.length;
const hint = (eventKind: string, conversationId = "chat", kind = "changed") =>
  act(async () => {
    for (const listener of [...env.hints]) listener({ kind, conversationId, eventKind });
  });
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

let root: ReturnType<typeof createRoot>;
let seen: ReturnType<typeof useCallFacts>;
function Probe(props: { callId: string; active?: boolean }) {
  const value = useCallFacts({ company: "c", conversationId: "chat", ...props });
  useLayoutEffect(() => {
    seen = value;
  });
  return null;
}
const render = (callId = "call", active = true) => act(async () => root.render(<Probe callId={callId} active={active} />));

beforeEach(() => {
  vi.useFakeTimers();
  env.requestCall.mockReset().mockResolvedValue(answer({ phase: "ringing" }));
  env.hints.clear();
  env.released = 0;
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("starts the time at the answer, not when it began to ring", () => {
  const facts = readCallFacts(answer({ phase: "active", answeredAt: answered }));
  expect(facts).toMatchObject({ word: "", live: true, answeredAt: Date.parse(answered), createdAt: Date.parse(rang) });
});

it("says connecting instead of a wrong time", () => {
  expect(readCallFacts(answer({ phase: "ringing" }))).toMatchObject({ word: "ringing", answeredAt: null });
  expect(readCallFacts(answer({ phase: "connecting", answeredAt: answered })).word).toBe("connecting");
  for (const answeredAt of [undefined, null, "", "soon"])
    expect(readCallFacts(answer({ phase: "active", answeredAt }))).toMatchObject({ word: "connecting", answeredAt: null });
  expect(readCallFacts(answer({ phase: "a_new_phase" })).word).toBe("connecting");
});

it("reads what the server allows now, and knows nothing about an older server", () => {
  expect(
    readCallFacts({
      ...answer({ phase: "active", answeredAt: answered, kind: "video" }),
      publish: { sources: ["microphone", "camera"] },
      can: { video: false, present: true, askUnmute: true },
      presenterId: "",
    }),
  ).toMatchObject({ video: true, sources: ["microphone", "camera"], can: { video: false, present: true, askUnmute: true }, presenterId: "" });
  const old = readCallFacts(answer({ phase: "active", answeredAt: answered, kind: "audio" }));
  expect(old).toMatchObject({ video: false });
  expect([old.sources, old.can, old.presenterId]).toEqual([undefined, undefined, undefined]);
});

it("tells why the call ended", () => {
  expect(readCallFacts(answer({ state: "missed", phase: "missed", endReason: "ring_timeout" }))).toMatchObject({
    live: false, word: "", endReason: "ring_timeout",
  });
});

it("reads at the start and every 5 seconds while it rings, then only on live signals", async () => {
  await render();
  expect(env.requestCall).toHaveBeenLastCalledWith("/companies/c/calls/call");
  expect(seen.facts?.word).toBe("ringing");
  await wait(5000);
  expect(reads()).toBe(2);
  env.requestCall.mockResolvedValue(answer({ phase: "active", answeredAt: answered }, [{ userId: "aditi", state: "media_active" }]));
  await hint("call_state_changed");
  expect(seen.facts).toMatchObject({ phase: "active", answeredAt: Date.parse(answered), participants: [{ userId: "aditi", state: "media_active" }] });
  const before = reads();
  await wait(60_000);
  expect(reads()).toBe(before);
  // Another chat, or something that is not about calls.
  await hint("call_state_changed", "other");
  await hint("message_created");
  expect(reads()).toBe(before);
  await hint("", "", "refetch_required");
  expect(reads()).toBe(before + 1);
});

it("stops reading when the call is over", async () => {
  env.requestCall.mockResolvedValue(answer({ state: "ended", phase: "ended", endReason: "participant_hung_up" }));
  await render();
  expect(seen.facts).toMatchObject({ live: false, endReason: "participant_hung_up" });
  await wait(60_000);
  expect(reads()).toBe(1);
  expect(env.hints.size).toBe(0);
  expect(env.released).toBe(1);
});

it("keeps the last facts and tries again when a read fails", async () => {
  await render();
  env.requestCall.mockRejectedValueOnce(Object.assign(new Error("offline"), { status: 0 }));
  await wait(5000);
  expect(seen).toMatchObject({ gone: false, facts: { word: "ringing" } });
  await wait(5000);
  expect(reads()).toBe(3);
});

it("says that the call is gone for this person, and stops", async () => {
  await render();
  env.requestCall.mockRejectedValue(Object.assign(new Error("Not found"), { status: 404 }));
  await wait(5000);
  expect(seen).toMatchObject({ gone: true, facts: { word: "ringing" } });
  const before = reads();
  await wait(60_000);
  expect(reads()).toBe(before);
});

it("never shows the facts of another call", async () => {
  await render();
  let late: (value: unknown) => void = () => {};
  env.requestCall.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
  await wait(5000);
  env.requestCall.mockResolvedValue(answer({ phase: "connecting" }));
  await render("next");
  await act(async () => late(answer({ phase: "ringing", createdBy: "wrong" })));
  expect(seen.facts).toMatchObject({ phase: "connecting", createdBy: "rohan" });
  await render("next", false);
  const before = reads();
  await hint("call_state_changed");
  expect(reads()).toBe(before);
});
