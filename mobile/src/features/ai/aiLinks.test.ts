// U-AI-04: the pages that an answer opens, and the questions that Ask AI offers.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { aiIsOn, destinationLink, sourceWords, suggestedQuestions } from "./aiLinks";

describe("pages of an answer", () => {
  it.each([
    ["overview", "/overview", "Open Overview", false],
    ["tasks", "/(tabs)/work", "Open Tasks", true],
    ["my-work", "/(tabs)/work", "Open Tasks", true],
    ["projects", "/projects", "Open Projects", false],
    ["requests", "/team-requests", "Open Team requests", false],
    ["calendar", "/calendar", "Open Calendar", false],
    ["workload", "/workload", "Open Workload", false],
    ["goals", "/goals", "Open Goals", false],
    ["finance", "/finance", "Open Finance", false],
    ["reports", "/reports", "Open Reports", false],
    ["people", "/people", "Open People", false],
    ["inbox", "/(tabs)/inbox", "Open Inbox", true],
    ["connect", "/(tabs)/chats", "Open Chat", true],
    ["settings", "/account", "Open My account", false],
  ])("%s opens %s", (view, pathname, label, tab) => {
    expect(destinationLink({ view, label: "Words of the server" }, "c_1")).toEqual({
      label, tab, href: { pathname, params: { company: "c_1" } },
    });
  });

  it("opens one record or the form, with the words of the server", () => {
    expect(destinationLink({ view: "projects", projectId: "p_1", label: "Open Tower B" }, "c_1")).toEqual({
      label: "Open Tower B", tab: false, href: { pathname: "/project/[id]", params: { id: "p_1", company: "c_1" } },
    });
    expect(destinationLink({ view: "finance", expenseId: "e_1", label: "Open EXP-1" }, "c_1")).toEqual({
      label: "Open EXP-1", tab: false, href: { pathname: "/expense/[id]", params: { id: "e_1", company: "c_1" } },
    });
    expect(destinationLink({ view: "tasks", create: true, label: "Open task form" }, "c_1")).toEqual({
      label: "Open task form", tab: true, href: { pathname: "/(tabs)/work", params: { company: "c_1", create: "1" } },
    });
  });

  it.each(["", "webinars", "constructor", "https://example.test"])("knows no page for %j, so no button shows", (view) => {
    expect(destinationLink({ view, label: "Open it" }, "c_1")).toBeUndefined();
  });

  it("knows every page that the server can name", () => {
    const go = readFileSync(new URL("../../../../backend/platform/workspace_chat.go", import.meta.url), "utf8");
    const block = /var workspaceChatViews = map\[string\]string\{([\s\S]*?)\n\}/.exec(go)![1];
    const views = [...block.matchAll(/"([a-z-]+)":/g)].map((match) => match[1]);
    expect(views.length).toBeGreaterThan(10);
    expect(views.filter((view) => !destinationLink({ view, label: "" }, "c_1"))).toEqual([]);
  });
});

describe("suggested questions", () => {
  // The lists of phrases in the server: {"overdue", "overdue", []string{"what is late", ...}}
  const known = (file: string) => {
    const go = readFileSync(new URL(`../../../../backend/platform/${file}`, import.meta.url), "utf8");
    return [...go.matchAll(/^\t\{"[^\n]*\[\]string\{([^}]*)\}\},$/gm)].flatMap((group) =>
      [...group[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]));
  };
  const plain = (question: string) => question.toLowerCase().replace(/\?$/, "");

  it("offers four questions, and a viewer does not get the one about too much work", () => {
    expect(suggestedQuestions({ role: "founder", project: false })).toEqual([
      "What is late?", "What needs my answer?", "Who has too much work?", "What is next today?",
    ]);
    expect(suggestedQuestions({ role: "viewer", project: false })).toEqual([
      "What is late?", "What needs my answer?", "What is next today?",
    ]);
    expect(suggestedQuestions({ role: undefined, project: false })).not.toContain("Who has too much work?");
  });

  it("uses only words that the server knows", () => {
    const project = known("project_chat.go");
    const work = [...known("workspace_chat.go"), ...project];
    expect(project.length).toBeGreaterThan(30);
    for (const question of suggestedQuestions({ role: "founder", project: false }))
      expect(work).toContain(plain(question));
    // The server has a pattern for the people of a project, not a phrase
    const people = "Who is working on this project?";
    const questions = suggestedQuestions({ role: "founder", project: true });
    expect(questions).toContain(people);
    for (const question of questions) if (question !== people) expect(project).toContain(plain(question));
  });
});

it("writes a source in the words of the app", () => {
  expect(sourceWords("todo · Owner: Dev Kulkarni · Reviewer: Priya Menon · Due: 2026-12-20")).toBe(
    "To do · Owner: Dev Kulkarni · Reviewer: Priya Menon · Due: Sun 20 Dec 2026",
  );
  expect(sourceWords("in review · Owner: Isha Bhat · Due: 2026-12-22 16:00 (Asia/Kolkata)")).toBe(
    "In review · Owner: Isha Bhat · Due: Tue 22 Dec 2026 16:00 (Asia/Kolkata)",
  );
  expect(sourceWords("unrecorded · Owner: unrecorded")).toBe("unrecorded · Owner: unrecorded");
  expect(sourceWords("")).toBe("");
});

it("says that AI is on only when the server says so", () => {
  const answer = { enabled: true, intents: [] };
  expect(aiIsOn(undefined)).toBe(false);
  expect(aiIsOn(answer)).toBe(false);
  expect(aiIsOn({ ...answer, projectChat: true })).toBe(true);
  expect(aiIsOn({ ...answer, workspaceChat: true })).toBe(true);
  expect(aiIsOn({ ...answer, enabled: false, workspaceChat: true })).toBe(false);
});
