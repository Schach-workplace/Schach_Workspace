// @vitest-environment happy-dom
// U-AI-01: the rules of the search.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planSearch, searchProjects, searchTasks, senderProblem } from "./searchRules";
import { SEARCH_WAIT_MS, useSearch, type SearchInput } from "./useSearch";

const env = vi.hoisted(() => ({
  client: { endpoint: "https://one.test", generation: 1, requestSearch: vi.fn(), request: vi.fn() },
}));
vi.mock("../../client", () => ({ client: env.client }));
vi.mock("expo-router", async () => {
  const react = await import("react");
  return { useFocusEffect: (effect: () => void | (() => void)) => react.useEffect(effect, [effect]) };
});

const task = (id: string, more: object = {}) => ({
  id, title: "Task " + id, status: "todo", ownerId: "u_1", dueDate: "", ...more,
});
const tasks = [
  task("t_1", { title: "Check the podium panels", code: "SCH-7", tags: ["glass"] }),
  task("t_2", { title: "Order screws", code: "SCH-8", tags: ["site"] }),
];
const people = [
  { id: "u_1", name: "Asha Verma" },
  { id: "u_2", name: "Asha Patil" },
  { id: "u_3", name: "Ravi Kulkarni" },
];

describe("tasks and projects on the phone", () => {
  it.each(["PODIUM", "sch-7", " glass "])("finds the task by %s", (words) => {
    expect(searchTasks(tasks, words).map(({ id }) => id)).toEqual(["t_1"]);
  });
  it("finds nothing for an empty text", () => {
    expect(searchTasks(tasks, "  ")).toEqual([]);
    expect(searchProjects([{ name: "Tower" }], " ")).toEqual([]);
  });
  it("finds a project by a part of its name", () => {
    expect(searchProjects([{ name: "North Tower" }, { name: "Mall" }], "tower")).toEqual([{ name: "North Tower" }]);
  });
});

describe("what the server is asked", () => {
  it("asks for people, chats and messages with plain words", () => {
    expect(planSearch("north tower")).toEqual({ directory: true, messages: true, problem: "", hint: "" });
  });
  it("uses a filter only for messages", () => {
    expect(planSearch("panels from:ravi")).toMatchObject({ directory: false, messages: true });
    expect(planSearch("has:file")).toMatchObject({ directory: false, messages: true, hint: "" });
  });
  it("asks for nothing without a word", () => {
    for (const text of ["", " ", "?!"])
      expect(planSearch(text)).toEqual({ directory: false, messages: false, problem: "", hint: "" });
  });
  it("wants fewer words after the eighth", () => {
    expect(planSearch("a b c d e f g h").problem).toBe("");
    expect(planSearch("a b c d e f g h i")).toMatchObject({ directory: false, messages: false, problem: "Use fewer words." });
  });
  it("says what is wrong with a date", () => {
    expect(planSearch("panels on:tomorrow")).toMatchObject({ messages: false });
    expect(planSearch("panels on:tomorrow").hint).toContain("Use a date");
  });
  it("says that more than one person fits and never guesses", () => {
    expect(senderProblem("from:asha", people)).toBe("More than one person fits “asha”.");
    expect(senderProblem("from:zed", people)).toBe("No person fits “zed”.");
    expect(senderProblem("from:ravi", people)).toBe("");
    expect(senderProblem('from:"Asha Patil"', people)).toBe("");
  });
});

type Input = SearchInput<(typeof tasks)[number], { id: string; name: string }>;
type Hook = ReturnType<typeof useSearch<(typeof tasks)[number], { id: string; name: string }>>;
let hook: Hook;
const capture = (value: Hook) => { hook = value; };
function Probe({ input, onHook }: { input: Input; onHook: (value: Hook) => void }) {
  const value = useSearch(input);
  useEffect(() => onHook(value));
  return null;
}
const input = (more: Partial<Input> = {}): Input => ({
  company: "c_1", userId: "u_1", policyEpoch: 1, tasks, projects: [], people, online: true, ...more,
});

/** Open requests by their words and kind. */
interface Asked { kind: string; q: string; cursor: string; answer: (value: object) => void; fail: (error: Error) => void }
let asked: Asked[];
const ask = (kind: string, q: string) => {
  const found = asked.findLast((one) => one.kind === kind && one.q === q);
  if (!found) throw new Error(`Not asked: ${kind} ${q}`);
  return found;
};
const person = (id: string) => ({ id, name: "Person " + id });
const many = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => person("p_" + (from + i)));

let root: Root;
const render = (more: Partial<Input> = {}) =>
  act(async () => root.render(<Probe input={input(more)} onHook={capture} />));
const type = (text: string) => act(async () => hook.setText(text));
const wait = (ms = SEARCH_WAIT_MS) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("the search", () => {
  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.useFakeTimers();
    asked = [];
    env.client.generation = 1;
    env.client.requestSearch.mockReset().mockImplementation((path: string) => {
      const url = new URL(path, "https://one.test");
      return new Promise((resolve, reject) => {
        asked.push({
          kind: url.pathname.split("/").at(-1)!,
          q: url.searchParams.get("q") ?? "",
          cursor: url.searchParams.get("cursor") ?? "",
          answer: resolve,
          fail: reject,
        });
      });
    });
    root = createRoot(document.createElement("div"));
    await render();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("stops the field at 200 characters", async () => {
    await type("x".repeat(250));
    expect(hook.text).toHaveLength(200);
  });

  it("shows tasks at once and asks the server only after a short wait", async () => {
    await type("pod");
    expect(hook.groups.tasks.rows.map(({ id }) => id)).toEqual(["t_1"]);
    await wait(SEARCH_WAIT_MS - 1);
    expect(asked).toHaveLength(0);
    await wait(1);
    expect(asked.map(({ kind }) => kind).sort()).toEqual(["messages", "people", "rooms"]);
  });

  it("asks once for fast typing", async () => {
    for (const text of ["a", "as", "ash"]) {
      await type(text);
      await wait(100);
    }
    await wait();
    expect(new Set(asked.map(({ q }) => q))).toEqual(new Set(["ash"]));
  });

  it("never replaces newer results with a late answer", async () => {
    await type("old");
    await wait();
    await type("new");
    expect(hook.groups.people.state).toBe("loading");
    await wait();
    await act(async () => ask("people", "new").answer({ people: [person("new")] }));
    await act(async () => ask("people", "old").answer({ people: [person("old")] }));
    expect(hook.groups.people.items).toEqual([person("new")]);
    // Back to the words before: the late answer was not kept for them
    await type("old");
    expect(hook.groups.people.items).toEqual([]);
  });

  it("drops an answer after the access or the company changed", async () => {
    await type("ash");
    await wait();
    env.client.generation++;
    await act(async () => ask("people", "ash").answer({ people: [person("1")] }));
    expect(hook.groups.people.items).toEqual([]);
  });

  it("shows no result of the rights before", async () => {
    await type("ash");
    await wait();
    await act(async () => ask("people", "ash").answer({ people: [person("1")] }));
    await render({ policyEpoch: 2 });
    expect(hook.groups.people).toMatchObject({ state: "loading", items: [] });
  });

  it("keeps the other groups when one fails, and tries only that one again", async () => {
    await type("ash");
    await wait();
    await act(async () => {
      ask("people", "ash").fail(Object.assign(new Error("Server error"), { status: 500 }));
      ask("rooms", "ash").answer({ rooms: [{ id: "r_1", title: "Ash", kind: "channel", joined: false }] });
      ask("messages", "ash").answer({ results: [], rooms: [] });
    });
    expect(hook.groups.people).toMatchObject({ state: "failed", hint: "" });
    expect(hook.groups.chats.items).toHaveLength(1);
    expect(hook.failed).toBe(true);
    asked = [];
    await act(async () => hook.groups.people.retry());
    expect(asked.map(({ kind }) => kind)).toEqual(["people"]);
    await act(async () => ask("people", "ash").answer({ people: [person("1")] }));
    expect(hook.groups.people).toMatchObject({ state: "ready", items: [person("1")] });
  });

  it("shows three rows, then 20, then the next page of the server", async () => {
    await type("person");
    await wait();
    await act(async () => ask("people", "person").answer({ people: many(1, 20), nextCursor: "page2" }));
    expect(hook.groups.people.rows).toHaveLength(3);
    expect(hook.foundMore).toBe(true);
    await act(async () => hook.groups.people.seeAll!());
    expect(hook.groups.people.rows).toHaveLength(20);
    await act(async () => hook.groups.people.showMore!());
    expect(hook.groups.people.busy).toBe(true);
    expect(ask("people", "person").cursor).toBe("page2");
    await act(async () => ask("people", "person").answer({ people: many(20, 25) }));
    expect(hook.groups.people.rows).toHaveLength(25);
    expect(hook.groups.people.showMore).toBeUndefined();
    await act(async () => hook.groups.people.seeLess!());
    expect(hook.groups.people.rows).toHaveLength(3);
  });

  it("does not ask the server for a name that fits two people", async () => {
    await type("panels from:asha");
    await wait();
    expect(asked).toHaveLength(0);
    expect(hook.groups.messages).toMatchObject({ state: "failed", hint: "More than one person fits “asha”." });
  });

  it("asks nothing with too many words and still finds nothing wrong on the phone", async () => {
    await type("a b c d e f g h i");
    await wait();
    expect(asked).toHaveLength(0);
    expect(hook.problem).toBe("Use fewer words.");
  });

  it("searches only the phone without internet, and asks when it is back", async () => {
    await render({ online: false });
    await type("podium");
    await wait();
    expect(asked).toHaveLength(0);
    expect(hook.groups.tasks.items).toHaveLength(1);
    expect(hook.groups.people.state).toBe("off");
    await render({ online: true });
    await wait();
    expect(asked).toHaveLength(3);
  });
});
