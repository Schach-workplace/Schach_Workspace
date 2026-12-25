// @vitest-environment happy-dom
// The logic of C-TASK-15: a comment and a request for an update are sent once.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TaskWorkspace } from "./types";
import { ASKED_NOT_KNOWN, NOT_KNOWN_YET, useTaskComments } from "./useTaskComments";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../client", () => ({ client: env.client }));

type Hook = ReturnType<typeof useTaskComments>;
let hook: Hook;
let root: Root;
let comments: { id: string; userId: string; body: string }[];
const onChanged = vi.fn(async () => {});
const lost = () => Object.assign(new Error("No answer"), { status: 0 });
const posts = () => env.client.request.mock.calls.filter(([, method]) => method === "POST");

function Probe({ ownerId, tell }: { ownerId: string; tell: (value: Hook) => void }) {
  const w = { company: "c", work: { me: { id: "me" } } } as unknown as TaskWorkspace;
  const value = useTaskComments(w, { id: "t", ownerId, comments: [{ id: "old" }] }, { onChanged });
  useEffect(() => void tell(value));
  return null;
}
const show = (ownerId = "dev") => act(async () => root.render(<Probe ownerId={ownerId} tell={(value) => (hook = value)} />));
const run = async (what: () => Promise<boolean>) => {
  let result = false;
  await act(async () => {
    result = await what();
  });
  return result;
};

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.client.generation = 1;
  comments = [{ id: "old", userId: "me", body: "Done" }];
  env.client.request.mockImplementation(async (_path: string, method = "GET", body?: { body?: string }) => {
    if (method === "GET") return { task: { id: "t", comments: [...comments] } };
    comments.push({ id: "new", userId: "me", body: body?.body ?? "" });
    return {};
  });
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(() => act(async () => root.unmount()));

it("sends trimmed words and empties the field", async () => {
  const done = vi.fn();
  expect(await run(() => hook.comment("  Looks good ", done))).toBe(true);
  expect(posts()).toEqual([["/companies/c/tasks/t/comments", "POST", { body: "Looks good" }]]);
  expect(done).toHaveBeenCalledOnce();
  expect(onChanged).toHaveBeenCalledOnce();
  expect(await run(() => hook.comment("  ", done))).toBe(false);
});

it("finds the comment after a lost answer, and does not take an older one with the same words", async () => {
  env.client.request.mockRejectedValueOnce(lost());
  const done = vi.fn();
  expect(await run(() => hook.comment("Done", done))).toBe(false); // only the old "Done" is there
  expect(done).not.toHaveBeenCalled();
  env.client.request.mockImplementationOnce(async () => {
    comments.push({ id: "new", userId: "me", body: "Done" });
    throw lost();
  });
  expect(await run(() => hook.comment("Done", done))).toBe(true);
  expect(done).toHaveBeenCalledOnce();
});

it("looks first when nobody knows, and does not send again", async () => {
  env.client.request
    .mockImplementationOnce(async () => {
      comments.push({ id: "new", userId: "me", body: "Hello" });
      throw lost();
    })
    .mockRejectedValueOnce(lost());
  expect(await run(() => hook.comment("Hello", vi.fn()))).toBe(false);
  expect(hook.error).toBe(NOT_KNOWN_YET);
  expect(await run(() => hook.comment("Hello", vi.fn()))).toBe(true);
  expect(posts()).toHaveLength(1);
});

it("asks another person for an update, never oneself, and does not promise what nobody knows", async () => {
  expect(await run(() => hook.askForUpdate("", vi.fn()))).toBe(true);
  expect(posts()[0]).toEqual([
    "/companies/c/tasks/t/nudge", "POST", { message: "Please share a progress update on this task." },
  ]);
  env.client.request.mockRejectedValueOnce(lost());
  expect(await run(() => hook.askForUpdate("Hi", vi.fn()))).toBe(false);
  expect(hook.error).toBe(ASKED_NOT_KNOWN);
  await show("me");
  expect(await run(() => hook.askForUpdate("Hi", vi.fn()))).toBe(false);
  expect(posts()).toHaveLength(2);
});

it("sends one comment for a double tap", async () => {
  let both: boolean[] = [];
  await act(async () => {
    both = await Promise.all([hook.comment("Hello", vi.fn()), hook.comment("Hello", vi.fn())]);
  });
  expect(both).toEqual([true, false]);
  expect(posts()).toHaveLength(1);
});

it("changes nothing on the page when the answer comes after the company changed", async () => {
  env.client.request.mockImplementationOnce(async () => {
    env.client.generation++;
    return {};
  });
  const done = vi.fn();
  await run(() => hook.comment("Hello", done));
  expect(done).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
  expect(hook.error).toBe("");
});
