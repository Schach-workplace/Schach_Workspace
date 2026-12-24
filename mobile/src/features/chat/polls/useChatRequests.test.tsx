// @vitest-environment happy-dom
// M7-T21.4: a poll or a decision goes away with the right to see it, and a late answer never brings it back.
// The cases come from the test of the old page (Structured).
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { notAvailableText } from "../../shell/accessRule";
import { useChatRequests, type ChatRequest, type RequestsPlace } from "./useChatRequests";

const env = vi.hoisted(() => {
  const request = vi.fn();
  return { request, client: { generation: 1, request } };
});
vi.mock("../../../client", () => ({ client: env.client }));

const place: RequestsPlace = { company: "c", conversation: "r", userId: "u", foreground: true, basis: "1" };
const record: ChatRequest = {
  id: "exact", anchorMessageId: "m", title: "Order the steel", body: "From the first offer", revision: 4, kind: "decision",
  options: [], state: "open", createdBy: "other", dueAt: "2030-01-02T04:30:00Z",
};
const answer = { record, responses: [{ recordId: "exact", revision: 4, userId: "u", response: "" }] };
const refusal = (status: number) => Object.assign(new Error("Server answer"), { status });
const onRefused = vi.fn();

let root: Root;
let now: ReturnType<typeof useChatRequests>;
function Probe({ at }: { at: RequestsPlace }) {
  const value = useChatRequests({ place: at, recordId: "exact", onRefused });
  useLayoutEffect(() => {
    now = value;
  });
  return null;
}
const show = (more: Partial<RequestsPlace> = {}) =>
  act(async () => root.render(<Probe at={{ ...place, ...more }} />));
const titles = () => now.records.map(({ title }) => title);
/** The next request waits until it is let go. */
function holdNext() {
  let release!: (value: unknown) => void;
  env.request.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
  return () => act(async () => release(answer));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.client.generation = 1;
  env.request.mockReset().mockResolvedValue(answer);
  onRefused.mockReset();
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("hides it during a change of the rights and shows it again after the next answer", async () => {
  await show();
  expect(titles()).toEqual(["Order the steel"]);
  expect(env.request).toHaveBeenCalledExactlyOnceWith("/companies/c/conversations/r/records/exact");
  const go = holdNext();
  await show({ basis: "2" });
  expect(titles()).toEqual([]);
  expect(now.ready).toBe(false);
  await go();
  expect(titles()).toEqual(["Order the steel"]);
  expect(now.answers).toHaveLength(1);
});

it.each([403, 404])("shows nothing after a refusal (%i) and tells the page", async (status) => {
  await show();
  env.request.mockRejectedValueOnce(refusal(status));
  await act(async () => now.reload());
  expect(titles()).toEqual([]);
  expect(now.answers).toEqual([]);
  expect(now.error).toBe(notAvailableText);
  expect(onRefused).toHaveBeenCalledOnce();
});

it("shows the words of any other failure, and nothing old", async () => {
  await show();
  env.request.mockRejectedValueOnce(refusal(503));
  await act(async () => now.reload());
  expect(titles()).toEqual([]);
  expect(now.error).toBe("Server answer");
  expect(onRefused).not.toHaveBeenCalled();
});

it("drops an answer that comes in the background or after another person signed in", async () => {
  const first = holdNext();
  await show();
  await show({ foreground: false });
  await first();
  expect(titles()).toEqual([]);
  const second = holdNext();
  await show();
  env.client.generation = 2;
  await second();
  expect(titles()).toEqual([]);
});

it("drops the answer of an older question", async () => {
  const old = holdNext();
  await show();
  env.request.mockResolvedValue({ record: { ...record, title: "Order the sand" }, responses: [] });
  await act(async () => now.reload());
  await old();
  expect(titles()).toEqual(["Order the sand"]);
});

it("counts an answer as sent when only the next read is refused", async () => {
  await show();
  env.request.mockResolvedValueOnce(undefined).mockRejectedValueOnce(refusal(404));
  let sent = false;
  await act(async () => void (sent = await now.respond(record, "confirmed")));
  expect(sent).toBe(true);
  expect(env.request.mock.calls[1]).toEqual([
    "/companies/c/conversations/r/records/exact/respond", "POST", { expectedRevision: 4, response: "confirmed" },
  ]);
  expect(titles()).toEqual([]);
  expect(now.error).toBe(notAvailableText);
  expect(onRefused).toHaveBeenCalledOnce();
});

it("changes only the version that the person saw, and keeps the answers and the end", async () => {
  await show();
  env.request.mockRejectedValueOnce(refusal(409));
  let sent = true;
  await act(async () => void (sent = await now.revise(record, { body: "From the second offer", reason: "New price" })));
  expect(sent).toBe(false);
  expect(now.error).toBe("Server answer");
  expect(titles()).toEqual(["Order the steel"]);
  expect(env.request.mock.lastCall).toEqual([
    "/companies/c/conversations/r/records/exact", "PATCH",
    {
      expectedRevision: 4, title: "Order the steel", body: "From the second offer", options: [],
      dueAt: "2030-01-02T04:30:00Z", reason: "New price",
    },
  ]);
});
