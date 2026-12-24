// @vitest-environment happy-dom
// C-KNOW-02: the strip asks for a person or says who can read it. Also what was typed, a lost answer, archive, and the
// check of the reviewer. With the real hooks; only the server is not there.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import type { KnowledgeArticle } from "../../../../shared/knowledge/types";
import { clearAllDrafts } from "../../conversationDrafts";
import { GuideFormScreen } from "./GuideFormScreen";
import { GuideReviewSheet } from "./GuideReviewSheet";

const env = vi.hoisted(() => ({
  w: {} as any,
  request: vi.fn(),
  say: vi.fn(),
  close: vi.fn(),
  committed: vi.fn(),
  back: undefined as undefined | (() => void),
  strip: null as null | { state: string },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: async () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, children, strip, onBack }: any) =>
    createElement(
      "main",
      {},
      createElement("h1", {}, title),
      createElement("button", { "aria-label": "Back", onClick: onBack }),
      children,
      createElement("footer", {}, strip),
    ),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const article: KnowledgeArticle = {
  id: "k1",
  ownerId: "me",
  pilot: "field",
  title: "Formwork check",
  body: "1. Look at the drawing.",
  reviewerId: "vikram",
  audience: "selected",
  readerIds: ["rahul"],
  state: "draft",
  reviewDueDate: "2027-03-03",
  version: 3,
  createdAt: "2026-12-01T06:00:00Z",
  updatedAt: "2026-12-12T06:00:00Z",
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.request.mockReset().mockResolvedValue({ id: "k1", version: 4 });
  env.strip = null;
  const person = (id: string, name: string, more = {}) => ({ id, name, title: "", active: true, role: "member", ...more });
  const people = [
    person("me", "Ananya"),
    person("vikram", "Vikram"),
    person("rahul", "Rahul"),
    person("looks", "Leela", { role: "viewer" }),
    person("left", "Farid", { active: false }),
  ];
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me" } },
    refresh: async () => {},
    work: { readBasis: "one", me: people[0], company: { id: "c", timezone: "Asia/Kolkata" }, people, departments: [] },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.useRealTimers();
});

const draw = (page: ReactNode) => act(async () => root.render(page));
const showForm = (opened?: KnowledgeArticle) =>
  draw(<GuideFormScreen article={opened} onClose={env.close} onCommitted={env.committed} />);
const showCheck = (opened: KnowledgeArticle) =>
  draw(<GuideReviewSheet article={opened} onClose={env.close} onCommitted={env.committed} />);
const strip = () => host.querySelector("footer")?.textContent ?? "";
/** The last one: a sheet lies over the page. */
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label)).at(-1);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500); // two taps close together are one
  });
const write = (label: string, words: string) =>
  act(async () => {
    const input = find(label) as HTMLInputElement | HTMLTextAreaElement;
    const kind = input.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(input, words);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const bodies = () => env.request.mock.calls.map(([, , body]) => body);

async function fillAll() {
  await write("Title", "Handover");
  await write("Text", "1. Call the site.");
  await press("Who checks it");
  await press("Vikram");
  await press("In a week");
}

describe("the form of a guide", () => {
  it("C-KNOW-02: the strip asks for what is missing, then says who can read it", async () => {
    await showForm();
    expect(strip()).toContain("5 things are left");
    await press("Save draft");
    expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "missing", detail: "Give the guide a title." }));
    expect(host.textContent).toContain("Choose who checks the guide.");
    expect(env.request).not.toHaveBeenCalled();

    await write("Title", "Handover");
    await write("Text", "1. Call the site.");
    await press("In a week");
    await press("I looked who can read it");
    expect(strip()).toContain("Reviewer is missing");
    await press("Who checks it");
    await press("Vikram");
    // Another reviewer is another reader
    expect(strip()).toContain("1 check left");
    await press("I looked who can read it");
    expect(strip()).toContain("Only you and the reviewer");

    await press("Readers");
    await press("Rahul");
    await press("Done");
    await press("I looked who can read it");
    expect(strip()).toContain("You, the reviewer and Rahul");
    expect(host.textContent).toContain("Then you, the reviewer and Rahul can read it.");
    await press("Save draft");
    expect(bodies()).toEqual([
      expect.objectContaining({ title: "Handover", reviewerId: "vikram", audience: "selected", readerIds: ["rahul"], state: "draft" }),
    ]);
    expect(env.committed).toHaveBeenCalledWith({ id: "k1", change: "saved" });
  });

  it("never offers the writer, a viewer or somebody who left as the reviewer, and no Publish", async () => {
    await showForm();
    await press("Who checks it");
    const dialog = host.querySelector('[role="dialog"]')!;
    expect([...dialog.querySelectorAll('[role="radio"]')].map((one) => one.getAttribute("aria-label"))).toEqual(["Vikram", "Rahul"]);
    expect(host.textContent).not.toContain("Publish");
  });

  it("locks the form after a lost answer, and tries again with the same guide", async () => {
    env.request.mockRejectedValueOnce(new Error("No answer"));
    await showForm();
    await fillAll();
    await press("I looked who can read it");
    await press("Save draft");
    expect(host.textContent).toContain("We do not know if the guide was saved.");
    expect(strip()).toContain("No answer yet");
    await press("Try again");
    expect(bodies()).toHaveLength(2);
    expect(bodies()[1]).toEqual(bodies()[0]);
  });

  it("sends nothing without internet, and keeps the text", async () => {
    env.strip = { state: "off" };
    await showForm();
    await fillAll();
    await press("I looked who can read it");
    await press("Save draft");
    expect(env.request).not.toHaveBeenCalled();
    expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "failed", title: "Not saved yet" }));
    expect((find("Title") as HTMLInputElement).value).toBe("Handover");
  });

  it("asks before what was typed is lost", async () => {
    await showForm();
    await press("Back");
    expect(env.close).toHaveBeenCalledTimes(1);
    await write("Title", "Half a guide");
    await press("Back");
    expect(env.close).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Leave this form?");
    await press("Leave");
    expect(env.close).toHaveBeenCalledTimes(2);
    expect((find("Title") as HTMLInputElement).value).toBe("");
  });

  it("archives only after the question, and restores", async () => {
    await showForm({ ...article, state: "published" });
    await press("Archive guide");
    expect(env.request).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Archive this guide?");
    await press("Archive guide");
    expect(bodies()[0]).toMatchObject({ state: "archived", title: "Formwork check", expectedVersion: 3 });

    await showForm({ ...article, id: "k2", state: "archived" });
    await press("Restore guide");
    expect(bodies()[1]).toMatchObject({ state: "draft" });
  });

  it("says when somebody else changed it, and keeps the text", async () => {
    await showForm(article);
    await write("Title", "My title");
    await showForm({ ...article, version: 4, title: "Their title" });
    expect(host.textContent).toContain("Somebody changed this guide after you began.");
    await press("Go on with my text");
    expect((find("Title") as HTMLInputElement).value).toBe("My title");
  });
});

describe("the check of the reviewer", () => {
  const waiting = { ...article, ownerId: "rahul", reviewerId: "me", readerIds: [] };

  it("sends the guide back with a reason, and publishes nothing without one", async () => {
    await showCheck(waiting);
    expect(host.textContent).toContain("Version 3, written by Rahul");
    expect(host.textContent).toContain("only you and the writer can read it");
    await press("Send back");
    // The row and the button say the same word: the button is the last one
    expect(env.request).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Write why you decide so.");
    await write("Reason", "Add a photo.");
    await press("I read the guide");
    await press("Send back");
    expect(env.request.mock.calls[0][0]).toBe("/companies/c/knowledge/k1/review");
    expect(bodies()[0]).toMatchObject({ decision: "return", reason: "Add a photo.", expectedVersion: 3 });
    expect(env.committed).toHaveBeenCalledWith("return");
  });

  it("does not publish after the day of the next check, and says who must change it", async () => {
    await showCheck({ ...waiting, reviewDueDate: "2026-12-01" });
    await press("Publish, Others can read it at once");
    expect(host.textContent).toContain("Rahul must set a new day before you can publish.");
    await write("Reason", "Clear.");
    await press("I read the guide");
    await press("Publish");
    expect(env.request).not.toHaveBeenCalled();
  });
});
