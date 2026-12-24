// @vitest-environment happy-dom
// U-CHAT-07: search in chats. An old answer never replaces a new one.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearRecentSearches, localDayStart } from "../../../../../shared/communication/search";
import { SEARCH_RECHECK_MS, useChatSearch, type ChatSearchWorkspace } from "./useChatSearch";

const env = vi.hoisted(() => ({ search: vi.fn(), request: vi.fn() }));
vi.mock("../../../client", () => ({
  client: { generation: 0, endpoint: "https://one.test", requestSearch: env.search, request: env.request },
}));

const w = {
  company: "c",
  session: { user: { id: "me" } },
  work: { people: [{ id: "alex", name: "Alex Roy" }, { id: "sam", name: "Sam Lee" }] },
} as unknown as ChatSearchWorkspace;
let state: ReturnType<typeof useChatSearch>;
let root: Root;

function Probe({ conversation }: { conversation?: string }) {
  const search = useChatSearch(w, conversation);
  useLayoutEffect(() => {
    state = search;
  });
  return null;
}
const render = (conversation?: string) => act(async () => root.render(createElement(Probe, { conversation })));
const hit = (id: string) => ({ id, conversationId: "room", body: id });
const ids = () => state.hits.map((one) => one.id);
const asked = (call: number) => new URL(env.search.mock.calls[call][0] as string, "https://one.test");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  clearRecentSearches();
  env.search.mockResolvedValue({ results: [hit("m1")], rooms: [] });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("never replaces a new answer with an old one", async () => {
  const answers: { resolve: (page: unknown) => void; reject: (error: Error) => void }[] = [];
  env.search.mockImplementation(() => new Promise((resolve, reject) => answers.push({ resolve, reject })));
  await render();
  await act(async () => state.submit("plan"));
  await act(async () => state.searchPerson("Alex Roy"));
  await act(async () => state.searchPerson("Sam Lee"));
  await act(async () => answers[2].resolve({ results: [hit("new")], rooms: [] }));
  await act(async () => answers[0].resolve({ results: [hit("old")], rooms: [] }));
  await act(async () => answers[1].reject(new Error("Old problem.")));
  expect(ids()).toEqual(["new"]);
  expect(state).toMatchObject({ error: "", searching: false, text: 'from:"Sam Lee"', count: 1 });
});

it("understands from:, in:, has:file and on:", async () => {
  env.search.mockImplementation(async (path: string) =>
    path.includes("/search/rooms")
      ? { rooms: [{ id: "r1", title: "general", kind: "channel" }] }
      : { results: [hit("m1")], rooms: [] },
  );
  await render();
  await act(async () => state.submit('plan from:"Alex Roy" in:#general has:file on:2026-03-04'));
  expect(asked(0).pathname).toBe("/companies/c/connect/v2/search/rooms");
  expect(asked(0).searchParams.get("q")).toBe("general");
  expect(Object.fromEntries(asked(1).searchParams)).toEqual({
    q: "plan",
    sender: "alex",
    room: "r1",
    hasFile: "true",
    from: localDayStart("2026-03-04"),
    to: localDayStart("2026-03-04", 1),
  });
  expect(ids()).toEqual(["m1"]);
  expect(state.terms).toEqual(["plan"]);
});

it("says when a code cannot be used and asks the server nothing", async () => {
  await render();
  await act(async () => state.submit("plan from:Nobody"));
  expect(state.error).not.toBe("");
  await act(async () => state.submit("plan on:tomorrow"));
  expect(state.error).toContain("2026-01-31");
  expect(env.search).not.toHaveBeenCalled();
  await act(async () => state.setText("one two three four five six seven eight"));
  expect(state.tooManyWords).toBe(false);
  await act(async () => state.setText("one two three four five six seven eight nine"));
  expect(state.tooManyWords).toBe(true);
});

it("searches only in the open chat when asked to", async () => {
  await render("room");
  await act(async () => state.toggleOnlyHere());
  await act(async () => state.submit("plan"));
  expect(asked(0).searchParams.get("room")).toBe("room");
});

it("loads the next results behind the first ones, each only once", async () => {
  env.search.mockResolvedValueOnce({ results: [hit("m1"), hit("m2")], rooms: [], nextCursor: "next" });
  await render();
  await act(async () => state.submit("plan"));
  expect(state.hasMore).toBe(true);
  env.search.mockResolvedValueOnce({ results: [hit("m2"), hit("m3")], rooms: [] });
  await act(async () => state.loadMore());
  expect(asked(1).searchParams.get("cursor")).toBe("next");
  expect(ids()).toEqual(["m1", "m2", "m3"]);
  expect(state.hasMore).toBe(false);
});

it("finds chats and people with their own search", async () => {
  await render();
  await act(async () => state.setMode("people"));
  env.search.mockResolvedValueOnce({ people: [{ id: "alex", name: "Alex Roy" }] });
  await act(async () => state.submit("alex"));
  expect(asked(0).pathname).toBe("/companies/c/connect/v2/search/people");
  expect(state).toMatchObject({ view: "people", count: 1, found: [{ id: "alex" }] });
});

it("keeps no result after an error, and tries the same search again", async () => {
  await render();
  await act(async () => state.submit("plan"));
  env.search.mockRejectedValueOnce(new Error("Cannot reach the server."));
  await act(async () => state.submit("plan"));
  expect(ids()).toEqual([]);
  expect(state.error).toBe("Cannot reach the server.");
  await act(async () => state.retry());
  expect(ids()).toEqual(["m1"]);
  expect(state.error).toBe("");
  expect(state.recent).toEqual(["plan"]);
});

it("takes saved messages away when they may not be read any more", async () => {
  vi.useFakeTimers();
  env.request.mockResolvedValueOnce({ messages: [hit("saved")] });
  await render();
  await act(async () => state.openSaved());
  expect(state).toMatchObject({ view: "saved", rows: [{ id: "saved" }], hasMore: false });
  env.request.mockRejectedValue(new Error("You do not have access."));
  await act(async () => vi.advanceTimersByTimeAsync(SEARCH_RECHECK_MS));
  expect(state.rows).toEqual([]);
  expect(state.error).toBe("You do not have access.");
});
