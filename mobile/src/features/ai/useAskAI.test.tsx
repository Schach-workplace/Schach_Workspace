// @vitest-environment happy-dom
// U-AI-03: ask, stop, follow-up question, a person with @, and the source of an answer.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import type { Person } from "../shell/workspaceTypes";
import { useAskAI, type AskAIOptions } from "./useAskAI";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("expo-secure-store", () => ({}));
vi.mock("react-native", () => ({ Keyboard: { dismiss: () => {} }, Platform: { OS: "android" } }));
vi.mock("../../client", async (original) => ({
  ...(await original<typeof import("../../client")>()),
  client: { requestReportQuestion: env.request },
}));

type Hook = ReturnType<typeof useAskAI>;
type Call = { path: string; body: unknown; signal: AbortSignal; answer: (value: unknown) => void; fail: (error: unknown) => void };
let hook: Hook;
let calls: Call[];
let root: Root;
const capture = (value: Hook) => { hook = value; };
const person = (id: string, name: string, active = true) => ({ id, name, active }) as Person;
const dev = person("u_dev", "Dev Kulkarni");

function Probe({ options, onHook }: { options: AskAIOptions; onHook: (value: Hook) => void }) {
  const value = useAskAI(options);
  useEffect(() => onHook(value));
  return null;
}
const show = (more: Partial<AskAIOptions> = {}, key = "talk") =>
  act(async () => root.render(
    <Probe key={key} onHook={capture}
      options={{ company: "c_1", projectId: "", people: [dev], offline: false, ...more }} />,
  ));
const write = (text: string) => act(async () => hook.change(text));
const ask = (text?: string) => act(async () => { void hook.send(text); });
const answer = (index: number, value: object = {}) =>
  act(async () => calls[index].answer({ state: "answered", answer: "Two tasks are late.", ...value }));

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls = [];
  env.request.mockReset().mockImplementation((_company, path, _method, body, signal) =>
    new Promise((resolve, reject) => {
      calls.push({ path, body, signal, answer: resolve, fail: reject });
    }));
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("sends one question at a time to the server of the company, in one line", async () => {
  await write(" What is\nlate? ");
  await ask();
  await ask("Another one");
  expect(calls.map(({ path, body }) => [path, body])).toEqual([["/chat", { question: "What is late?" }]]);
  expect(hook).toMatchObject({ draft: "", pending: true });
  await answer(0);
  expect(hook.pending).toBe(false);
  expect(hook.turns).toMatchObject([{ question: "What is late?", reply: { answer: "Two tasks are late." } }]);
});

it("sends the context of the last answer with the follow-up question, and none after New chat", async () => {
  await ask("What is late?");
  await answer(0, { context: "ctx" });
  await ask("Which ones?");
  expect(calls[1].body).toEqual({ question: "Which ones?", context: "ctx" });
  await act(async () => hook.newChat());
  expect(calls[1].signal.aborted).toBe(true);
  expect(hook).toMatchObject({ turns: [], draft: "", pending: false, problem: undefined });
  await ask("Which ones?");
  expect(calls[2].body).toEqual({ question: "Which ones?" });
});

it("stops a question, puts it back into the field and ignores its late answer", async () => {
  await write("Ask @dev");
  await act(async () => hook.choosePerson(dev));
  await ask();
  await act(async () => hook.stop());
  expect(calls[0].signal.aborted).toBe(true);
  expect(hook).toMatchObject({ draft: "Ask @Dev Kulkarni", pending: false, turns: [] });
  await answer(0);
  expect(hook.turns).toEqual([]);
  await ask();
  expect(calls[1].body).toEqual({ question: "Ask @Dev Kulkarni", personId: "u_dev" });
});

it("offers five active people after an @, also without accents", async () => {
  const many = Array.from({ length: 7 }, (_, index) => person("u_" + index, "José " + index));
  await show({ people: [person("u_gone", "Jose Gone", false), ...many] });
  await write("What does jose");
  expect(hook.suggestions).toEqual([]);
  await write("What does @jose");
  expect(hook.suggestions.map(({ id }) => id)).toEqual(["u_0", "u_1", "u_2", "u_3", "u_4"]);
  await write("mail@jose");
  expect(hook.suggestions).toEqual([]);
});

it("sends the person only while the whole name is in the text", async () => {
  await write("What is @de");
  await act(async () => hook.choosePerson(dev));
  expect(hook.draft).toBe("What is @Dev Kulkarni ");
  expect(hook.selection).toEqual({ start: 22, end: 22 });
  expect(hook.suggestions).toEqual([]);
  await write("What is @Dev Kulkarni working on?");
  await ask();
  expect(calls[0].body).toEqual({ question: "What is @Dev Kulkarni working on?", personId: "u_dev" });
  await answer(0);

  await write("What is @de");
  await act(async () => hook.choosePerson(dev));
  await write("What is @Dev Kulk");
  await ask();
  expect(calls[1].body).toEqual({ question: "What is @Dev Kulk" });
});

it("does not add a name that makes the question longer than the server takes", async () => {
  const text = "x".repeat(494) + " @dev";
  await write(text);
  await act(async () => hook.choosePerson(dev));
  expect(hook.draft).toBe(text);
});

it("keeps the last 30 questions", async () => {
  for (let index = 0; index < 31; index++) {
    await ask("Question " + index);
    await answer(index);
  }
  expect(hook.turns).toHaveLength(30);
  expect(hook.turns[0].question).toBe("Question 1");
});

it.each([
  [new NativeApiError(0, "network", "No answer"), "network"],
  [new NativeApiError(500, "internal", "Broken"), "failed"],
])("keeps the question and its person after a failure", async (error, problem) => {
  await write("Ask @dev");
  await act(async () => hook.choosePerson(dev));
  await ask();
  await act(async () => calls[0].fail(error));
  expect(hook).toMatchObject({ draft: "Ask @Dev Kulkarni", problem, pending: false, turns: [] });
  await ask();
  expect(hook.problem).toBeUndefined();
  expect(calls[1].body).toEqual({ question: "Ask @Dev Kulkarni", personId: "u_dev" });
});

it("sends nothing for an empty question or without internet", async () => {
  await ask("  \n ");
  expect(hook.problem).toBe("empty");
  await show({ offline: true });
  await ask("What is late?");
  expect(hook).toMatchObject({ problem: "offline", draft: "What is late?", turns: [] });
  expect(calls).toEqual([]);
  await show();
  await ask();
  expect(calls).toHaveLength(1);
});

it("asks inside one project and forgets everything with a new key", async () => {
  await show({ projectId: "p/1" }, "project");
  await ask("What is late?");
  expect(calls[0].path).toBe("/projects/p%2F1/chat");
  await show({}, "other");
  expect(calls[0].signal.aborted).toBe(true);
  await answer(0);
  expect(hook).toMatchObject({ turns: [], draft: "" });
});

it("asks the server again for a source, and shows only the last one", async () => {
  await act(async () => { void hook.openSource("t_1"); });
  await act(async () => { void hook.openSource("t_2"); });
  expect(calls[1]).toMatchObject({
    path: "/reports/questions", body: { intent: "task_detail", filters: { taskId: "t_2" } },
  });
  expect(calls[0].signal.aborted).toBe(true);
  await act(async () => calls[0].answer({ tasks: ["old"] }));
  expect(hook.source).toEqual({ id: "t_2" });
  await act(async () => calls[1].fail(new NativeApiError(404, "not_found", "Gone")));
  expect(hook.source).toEqual({ id: "t_2", problem: "failed" });
  await act(async () => hook.closeSource());
  expect(hook.source).toBeUndefined();
});
