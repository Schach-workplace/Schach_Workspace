// @vitest-environment happy-dom
// The reader that almost every page uses. The tests of the pages replace it, so its own rules stand here.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { client, NativeApiError } from "./client";
import { useExecutionRead } from "./execution";

const env = vi.hoisted(() => ({ w: {} as Record<string, unknown> }));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("./client", () => ({
  client: { endpoint: "https://x.test", generation: 0, request: vi.fn() },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));

type Thing = { name: string };
const request = vi.mocked(client.request);
let answers: { resolve: (value: unknown) => void; reject: (error: Error) => void }[];
let read: ReturnType<typeof useExecutionRead<Thing>>;
const capture = (now: typeof read) => {
  read = now;
};
let opened: number;
let root: Root;

/** Like an open list on a page: it closes when the page is empty for a moment. */
function OpenList() {
  useEffect(() => void (opened += 1), []);
  return null;
}
function Page({ onRead }: { onRead: typeof capture }) {
  const now = useExecutionRead<Thing>("/things");
  useEffect(() => onRead(now));
  return now.ready ? <OpenList /> : null;
}
const show = (changes: Record<string, unknown> = {}) => {
  env.w = { ...env.w, ...changes };
  return act(async () => root.render(<Page onRead={capture} />));
};
const answer = (value: Thing | Error) =>
  act(async () => (value instanceof Error ? answers.at(-1)?.reject(value) : answers.at(-1)?.resolve(value)));

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  answers = [];
  opened = 0;
  Object.assign(client, { generation: 0 });
  request.mockReset();
  request.mockImplementation(() => new Promise((resolve, reject) => void answers.push({ resolve, reject })) as never);
  env.w = {
    company: "c", session: { user: { id: "u" } }, work: { readBasis: "basis" }, foreground: true,
    policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
  };
  root = createRoot(document.createElement("div"));
  await show();
  await answer({ name: "first" });
});
afterEach(() => act(async () => root.unmount()));

// Found on the emulator (25 December 2026): an open list closed by itself after a few seconds
it("keeps the answer while the company is read again, so nothing on the page closes", async () => {
  for (const changed of ["executionEpoch", "attentionEpoch", "recordEpoch"]) {
    const before = answers.length;
    await show({ [changed]: 1, work: { readBasis: "basis" } });
    expect(answers.length).toBeGreaterThan(before);
    expect(read).toMatchObject({ ready: true, loading: false });
    await answer({ name: `after ${changed}` });
    expect(read.data).toEqual({ name: `after ${changed}` });
  }
  expect(opened).toBe(1);
});

it.each([
  ["the rights", { work: { readBasis: "other" } }],
  ["the policy", { policyEpoch: 1 }],
  ["the company", { company: "d" }],
  ["the person", { session: { user: { id: "v" } } }],
])("forgets the answer at once when %s changed", async (_, changes) => {
  await show(changes);
  expect(read).toMatchObject({ data: undefined, ready: false, loading: true });
});

it("shows nothing in the background, and reads again after coming back", async () => {
  await show({ foreground: false });
  expect(read.data).toBeUndefined();
  await show({ foreground: true });
  expect(read).toMatchObject({ data: undefined, loading: true });
  await answer({ name: "second" });
  expect(read.data).toEqual({ name: "second" });
});

it("takes the answer away when the server says no", async () => {
  await show({ executionEpoch: 1 });
  await answer(new NativeApiError(403, "forbidden", "Not for you."));
  expect(read).toMatchObject({ data: undefined, denied: true, ready: false, error: "Not for you." });
});

it("keeps the answer when the internet is away for a moment, but says so when there was none", async () => {
  await show({ executionEpoch: 1 });
  await answer(new NativeApiError(0, "network", "No internet."));
  expect(read).toMatchObject({ data: { name: "first" }, ready: true, error: undefined });
  await show({ company: "d" });
  await answer(new NativeApiError(0, "network", "No internet."));
  expect(read).toMatchObject({ data: undefined, ready: false, error: "No internet." });
});

it("starts from nothing when the person asks to load again", async () => {
  await act(async () => read.retry());
  expect(read).toMatchObject({ data: undefined, loading: true });
});
