// @vitest-environment happy-dom
// U-KNOW-02: a lost answer does not make two guides: the same data and the same key go out again. Also what is missing,
// the check of the readers, archive and restore, a newer version, and the check of the reviewer.
import { act, createElement, useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import type { KnowledgeArticle } from "../../../../shared/knowledge/types";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import { guideReaders } from "./guideWords";
import { useGuideForm, useGuideReview } from "./useGuideForm";

const env = vi.hoisted(() => ({ w: {} as Record<string, unknown>, request: vi.fn(), typed: false, sent: vi.fn() }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.sent;
  },
}));

const article: KnowledgeArticle = {
  id: "k1",
  ownerId: "me",
  pilot: "field",
  title: "Formwork check",
  body: "1. Look at the drawing.",
  reviewerId: "boss",
  audience: "selected",
  readerIds: ["rahul"],
  state: "published",
  reviewDueDate: "2027-03-03",
  version: 3,
  createdAt: "2026-12-01T06:00:00Z",
  updatedAt: "2026-12-12T06:00:00Z",
};

let root: Root;
let form: ReturnType<typeof useGuideForm>;
let review: ReturnType<typeof useGuideReview>;
const committed = vi.fn();
const saved = vi.fn();
function Form({ article: opened }: { article?: KnowledgeArticle }) {
  const now = useGuideForm({ article: opened, onCommitted: committed, onSaved: saved });
  useLayoutEffect(() => {
    form = now;
  });
  return null;
}
function Review({ article: opened }: { article: KnowledgeArticle }) {
  const now = useGuideReview({ article: opened, onCommitted: committed, onSaved: saved });
  useLayoutEffect(() => {
    review = now;
  });
  return null;
}
const draw = (page: ReactNode) => act(async () => root.render(page));
const openForm = (opened?: KnowledgeArticle) => draw(createElement(Form, { article: opened }));
const openReview = (opened: KnowledgeArticle) => draw(createElement(Review, { article: opened }));
const run = (action: () => unknown) => act(async () => void (await action()));
const sent = () => env.request.mock.calls.map(([path, method, body]) => ({ path, method, body }));
const fill = () =>
  run(() => form.set({ title: "Handover", body: "1. Call the site.", reviewerId: "boss", reviewDueDate: "2027-01-10" }));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.request.mockReset().mockResolvedValue({ id: "k1", version: 4 });
  env.w = {
    company: "co",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me" } },
    refresh: async () => {},
    work: { me: { id: "me", role: "member" }, people: [] },
  };
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearAllBusinessAttempts();
  clearAllDrafts();
});

describe("writing a guide", () => {
  it("says what is missing in the order of the form, and sends nothing before", async () => {
    await openForm();
    expect(form.problems.map(({ note }) => note)).toEqual([
      "Title is missing",
      "Text is missing",
      "Reviewer is missing",
      "Date is missing",
      "1 check left",
    ]);
    await fill();
    expect(form.problems.map(({ field }) => field)).toEqual(["confirmed"]);
    await run(() => form.save());
    expect(env.request).not.toHaveBeenCalled();
    expect(env.typed).toBe(true);
  });

  it("asks again who can read it after every change", async () => {
    await openForm(article);
    await run(() => form.setConfirmed(true));
    expect(form.problems).toEqual([]);
    await run(() => form.set({ audience: "company", readerIds: [] }));
    expect(form.confirmed).toBe(false);
    await run(() => form.setConfirmed(true));
    await run(() => form.set({ readerIds: Array.from({ length: 101 }, (_, i) => `p${i}`) }));
    expect(form.problems.map(({ note }) => note)).toEqual(["Too many people", "1 check left"]);
  });

  it("U-KNOW-02: sends the same data and key again after a lost answer, so there are never two guides", async () => {
    env.request.mockRejectedValueOnce(new Error("No answer"));
    await openForm();
    await fill();
    await run(() => form.setConfirmed(true));
    await run(() => form.save());
    expect(form).toMatchObject({ unknown: true, locked: true, busy: false });
    expect(committed).not.toHaveBeenCalled();
    expect(env.sent).not.toHaveBeenCalled();

    // What is typed now does not change what goes out
    await run(() => form.set({ title: "Another title" }));
    expect(form.shown.title).toBe("Handover");
    await run(() => form.save());
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toEqual(sent()[0]);
    expect(sent()[0]).toMatchObject({
      path: "/companies/co/knowledge",
      method: "POST",
      body: { title: "Handover", state: "draft", retryKey: expect.any(String) },
    });
    expect(committed).toHaveBeenCalledTimes(1);
    expect(committed).toHaveBeenCalledWith({ id: "k1", change: "saved" });
    expect(saved).toHaveBeenCalledWith("k1");
    expect(env.sent).toHaveBeenCalledTimes(1);
    expect(form.shown.title).toBe("");
  });

  it("opens again with the text when the server refuses the words, and the next try has its own key", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(422, "invalid", "Choose an active reviewer."));
    await openForm();
    await fill();
    await run(() => form.setConfirmed(true));
    await run(() => form.save());
    expect(form).toMatchObject({ unknown: false, locked: false, error: "Choose an active reviewer." });
    expect(form.shown.title).toBe("Handover");
    await run(() => form.save());
    expect(sent()[1].body.retryKey).not.toBe(sent()[0].body.retryKey);
  });

  it("keeps the text when somebody else was faster, and goes on only when the person says so", async () => {
    await openForm(article);
    await run(() => form.set({ title: "My title" }));
    await openForm({ ...article, version: 4, title: "Their title" });
    expect(form.changed).toBe(true);
    expect(form.shown.title).toBe("My title");
    await run(() => form.goOn());
    expect(form.changed).toBe(false);
    await run(() => form.setConfirmed(true));
    await run(() => form.save());
    expect(sent()[0]).toMatchObject({ method: "PATCH", body: { title: "My title", expectedVersion: 4 } });
  });

  it("archives and restores without the text that is only typed", async () => {
    await openForm(article);
    await run(() => form.set({ title: "Half a tit" }));
    await run(() => form.changeState("archived"));
    expect(sent()[0]).toMatchObject({
      path: "/companies/co/knowledge/k1",
      method: "PATCH",
      body: { title: "Formwork check", state: "archived", expectedVersion: 3 },
    });
    expect(committed).toHaveBeenLastCalledWith({ id: "k1", change: "archived" });

    await openForm({ ...article, id: "k2", state: "archived" });
    await run(() => form.changeState("draft"));
    expect(sent()[1].body).toMatchObject({ state: "draft" });
    expect(committed).toHaveBeenLastCalledWith({ id: "k1", change: "restored" });
  });
});

describe("checking a guide", () => {
  it("needs a reason and the tick, and belongs to the version that was read", async () => {
    await openReview(article);
    await run(() => review.setConfirmed(true));
    await run(() => review.send());
    expect(env.request).not.toHaveBeenCalled();
    await run(() => review.set({ reason: "Add a photo." }));
    expect(review.confirmed).toBe(false);
    await openReview({ ...article, version: 4 });
    expect(review.changed).toBe(true);
    await run(() => review.goOn());
    await run(() => review.setConfirmed(true));
    await run(() => review.send());
    expect(sent()).toEqual([
      {
        path: "/companies/co/knowledge/k1/review",
        method: "POST",
        body: { decision: "return", reason: "Add a photo.", expectedVersion: 4, retryKey: expect.any(String) },
      },
    ]);
    expect(committed).toHaveBeenCalledWith("return");
  });

  it("sends the same decision again after a lost answer", async () => {
    env.request.mockRejectedValueOnce(new Error("No answer"));
    await openReview(article);
    await run(() => review.set({ decision: "publish", reason: "Clear." }));
    await run(() => review.setConfirmed(true));
    await run(() => review.send());
    expect(review).toMatchObject({ unknown: true, locked: true });
    await run(() => review.send());
    expect(sent()[1]).toEqual(sent()[0]);
    expect(committed).toHaveBeenCalledWith("publish");
    expect(env.sent).toHaveBeenCalledTimes(1);
  });
});

describe("a form that closes and opens again, while somebody else saved a newer version", () => {
  const newer = { ...article, version: 4, title: "Their title", body: "1. Their step." };
  const reopen = async (page: () => Promise<void>) => {
    await act(async () => root.unmount());
    root = createRoot(document.createElement("div"));
    await page();
  };

  it.each(["send again", "discard"])("keeps the guide and its version, then: %s", async (way) => {
    env.request.mockRejectedValueOnce(new Error("No answer"));
    await openForm(article);
    await run(() => form.set({ title: "My title" }));
    await reopen(() => openForm(newer));
    expect(form).toMatchObject({ changed: true, confirmed: false });
    expect(form.shown).toMatchObject({ title: "My title", body: article.body });
    await run(() => form.setConfirmed(true));
    await run(() => form.save());
    expect(sent()[0].body).toMatchObject({ title: "My title", expectedVersion: 3 });

    await reopen(() => openForm(newer));
    expect(form).toMatchObject({ unknown: true, locked: true });
    expect(form.shown.title).toBe("My title");
    if (way === "send again") {
      await run(() => form.save());
      expect(sent()).toHaveLength(2);
      expect(sent()[1]).toEqual(sent()[0]);
      expect(form.shown.title).toBe("Their title");
      return;
    }
    await run(() => form.discard());
    expect(sent()).toHaveLength(1);
    expect(form).toMatchObject({ unknown: false, locked: false, changed: false });
    expect(form.shown).toMatchObject({ title: "Their title", body: "1. Their step." });
    await run(() => form.setConfirmed(true));
    await run(() => form.save());
    expect(sent()[1].body.expectedVersion).toBe(4);
    expect(sent()[1].body.retryKey).not.toBe(sent()[0].body.retryKey);
  });

  it.each(["send again", "discard"])("keeps the decision and the text that was read, then: %s", async (way) => {
    env.request.mockRejectedValueOnce(new Error("No answer"));
    await openReview(article);
    await run(() => review.set({ reason: "Add a photo." }));
    await reopen(() => openReview(newer));
    expect(review).toMatchObject({ changed: true, confirmed: false });
    expect(review.article).toMatchObject({ version: 3, body: article.body });
    await run(() => review.setConfirmed(true));
    await run(() => review.send());
    expect(sent()[0].body).toMatchObject({ reason: "Add a photo.", expectedVersion: 3 });

    await reopen(() => openReview(newer));
    expect(review).toMatchObject({ unknown: true, locked: true });
    expect(review.article.version).toBe(3);
    if (way === "send again") {
      await run(() => review.send());
      expect(sent()).toHaveLength(2);
      expect(sent()[1]).toEqual(sent()[0]);
      expect(review.shown.reason).toBe("");
      expect(review.article.version).toBe(4);
      return;
    }
    await run(() => review.discard());
    expect(sent()).toHaveLength(1);
    expect(review).toMatchObject({ unknown: false, locked: false, changed: false });
    expect(review.shown.reason).toBe("");
    expect(review.article.version).toBe(4);
    await run(() => review.set({ reason: "Clear now." }));
    await run(() => review.setConfirmed(true));
    await run(() => review.send());
    expect(sent()[1].body.expectedVersion).toBe(4);
    expect(sent()[1].body.retryKey).not.toBe(sent()[0].body.retryKey);
  });
});

it("names the readers", () => {
  const people = ["Rahul", "Asha", "Dev", "Meera"].map((name) => ({ id: name.toLowerCase(), name }));
  const words = (readerIds: string[]) => guideReaders({ audience: "selected", readerIds }, "the reviewer", people);
  expect(words([])).toBe("only you and the reviewer");
  expect(words(["rahul"])).toBe("you, the reviewer and Rahul");
  expect(words(["rahul", "asha"])).toBe("you, the reviewer, Rahul and Asha");
  expect(words(["rahul", "asha", "dev", "meera"])).toBe("you, the reviewer and 4 chosen people");
  expect(guideReaders({ audience: "company", readerIds: [] }, "the writer", people)).toBe("everybody in the company");
});
