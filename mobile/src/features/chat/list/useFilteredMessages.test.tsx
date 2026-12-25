// @vitest-environment happy-dom
// U-CHAT-07: search in chats with a filter. An old answer never replaces a new one.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { localDayStart } from "../../../../../shared/communication/search";
import { SEARCH_WAIT_MS } from "../../search/useSearch";
import { messageQuestion, noMessageFilters, type MessageFilters } from "./messageFilters";
import { useFilteredMessages } from "./useFilteredMessages";

const env = vi.hoisted(() => ({ search: vi.fn(), request: vi.fn() }));
vi.mock("../../../client", () => ({
  client: { generation: 0, endpoint: "https://one.test", requestSearch: env.search, request: env.request },
}));
vi.mock("expo-router", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return { useFocusEffect: (effect: () => void | (() => void)) => react.useEffect(effect, [effect]) };
});

const people = [{ id: "alex", name: "Alex Roy" }, { id: "sam", name: "Sam Lee" }];
let found: ReturnType<typeof useFilteredMessages>;
let root: Root;

function Probe({ typed, filters }: { typed: string; filters: MessageFilters }) {
  const answer = useFilteredMessages("c", "https://one.test c me", messageQuestion(typed, filters, people));
  useLayoutEffect(() => {
    found = answer;
  });
  return null;
}
/** The person types and chooses, and waits until the search starts. */
async function search(typed: string, filters: Partial<MessageFilters> = {}) {
  await act(async () => root.render(createElement(Probe, { typed, filters: { ...noMessageFilters, ...filters } })));
  await act(async () => vi.advanceTimersByTimeAsync(SEARCH_WAIT_MS));
}
const hit = (id: string) => ({ id, conversationId: "room", body: id });
const ids = () => found.items.map(({ id }) => id);
const asked = (call: number) => new URL(env.search.mock.calls[call][0] as string, "https://one.test");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  env.search.mockReset().mockResolvedValue({ results: [hit("m1")], rooms: [] });
  env.request.mockReset();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("never replaces a new answer with an old one", async () => {
  const answers: { resolve: (page: unknown) => void; reject: (error: Error) => void }[] = [];
  env.search.mockImplementation(() => new Promise((resolve, reject) => answers.push({ resolve, reject })));
  await search("plan", { hasFile: true });
  await search("plan", { personId: "alex" });
  await search("plan", { personId: "sam" });
  expect(answers).toHaveLength(3);
  await act(async () => answers[2].resolve({ results: [hit("new")], rooms: [] }));
  await act(async () => answers[0].resolve({ results: [hit("old")], rooms: [] }));
  await act(async () => answers[1].reject(new Error("Old problem.")));
  expect(ids()).toEqual(["new"]);
  expect(found).toMatchObject({ state: "ready", hint: "", busy: false });
});

it("asks the server for the chosen person, chat, file and day", async () => {
  await search("plan", { personId: "alex", chatId: "r1", hasFile: true, day: "2026-03-04" });
  expect(env.search).toHaveBeenCalledTimes(1);
  expect(asked(0).pathname).toBe("/companies/c/connect/v2/search/messages");
  expect(Object.fromEntries(asked(0).searchParams)).toEqual({
    q: "plan",
    sender: "alex",
    room: "r1",
    hasFile: "true",
    from: localDayStart("2026-03-04"),
    to: localDayStart("2026-03-04", 1),
  });
  expect(ids()).toEqual(["m1"]);
});

it("says when a code cannot be used and asks the server nothing", async () => {
  await search("plan on:tomorrow");
  expect(found.state).toBe("failed");
  expect(found.hint).toContain("2026-01-31");
  await search("plan from:Nobody");
  expect(found).toMatchObject({ state: "failed", hint: "No single person matches “Nobody”." });
  expect(env.search).not.toHaveBeenCalled();
});

it("loads the next results behind the first ones, each only once", async () => {
  env.search.mockResolvedValueOnce({ results: [hit("m1"), hit("m2")], rooms: [], nextCursor: "next" });
  await search("plan", { hasFile: true });
  expect(found.hasNext).toBe(true);
  env.search.mockResolvedValueOnce({ results: [hit("m2"), hit("m3")], rooms: [] });
  await act(async () => found.showMore!());
  expect(asked(1).searchParams.get("cursor")).toBe("next");
  expect(ids()).toEqual(["m1", "m2", "m3"]);
  expect(found.hasNext).toBe(false);
  expect(found.showMore).toBeUndefined();
});

it("keeps no result after an error, and tries the same search again", async () => {
  env.search.mockResolvedValueOnce({ results: [hit("m1")], rooms: [], nextCursor: "next" });
  await search("plan", { hasFile: true });
  env.search.mockRejectedValueOnce(Object.assign(new Error("Server words"), { status: 503 }));
  await act(async () => found.showMore!());
  expect(found).toMatchObject({ state: "failed", items: [], hasNext: false });
  await act(async () => found.retry());
  expect(found.state).toBe("ready");
  expect(ids()).toEqual(["m1"]);
  expect(asked(2).searchParams.get("cursor")).toBeNull();
});
