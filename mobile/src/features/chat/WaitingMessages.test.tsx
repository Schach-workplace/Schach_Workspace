// @vitest-environment happy-dom
// M7-T06.3 and .4: messages that wait, a message that was not sent, and the words when all were sent.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSentNotice } from "./logic/useSentNotice";
import { WaitingMessages } from "./WaitingMessages";

const env = vi.hoisted(() => ({
  waiting: {} as any,
  draft: {} as any,
  sends: [] as any[],
  delivered: undefined as undefined | ((item: any) => void),
  say: vi.fn(),
}));
vi.mock("../shell/useWaitingItems", () => ({ useWaitingItems: () => env.waiting }));
vi.mock("../../conversationDrafts", () => ({ subscribeDraft: () => () => {}, readDraft: () => env.draft }));
vi.mock("../../../../shared/communication/offline", () => ({
  offlineStore: {
    items: () => env.sends,
    onDelivered: (listener: (item: any) => void) => {
      env.delivered = listener;
      return () => {};
    },
  },
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children }: { open: boolean; title: string; children: ReactNode }) =>
    open ? createElement("section", { role: "dialog" }, createElement("h2", {}, title), children) : null,
}));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});

const scope = { serverOrigin: "https://fixture.test", companyId: "c", userId: "me", conversationId: "r" };
const row = (more: object) => ({
  id: "q1", text: "First", status: "", failed: false, words: "Waiting for internet", clock: true,
  canCancel: true, canRetry: false, canEdit: true, canDiscard: false, ...more,
});
function Page() {
  useSentNotice("r");
  return <WaitingMessages scope={scope} />;
}
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.sends = [];
  env.draft = { body: "", error: "", busy: false, pendingPayload: null };
  env.waiting = { items: [], problem: "", share: vi.fn(), edit: vi.fn(), retry: vi.fn(), cancel: vi.fn(), discard: vi.fn() };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const show = () => act(async () => root.render(<Page />));
const press = (start: string) =>
  act(async () => {
    const found = [...host.querySelectorAll<HTMLElement>("[aria-label]")]
      .find((one) => one.getAttribute("aria-label")!.startsWith(start));
    if (!found) throw new Error(`Nothing says "${start}" in ${host.innerHTML}`);
    found.click();
  });

it("shows what waits, and deletes it", async () => {
  env.waiting.items = [row({})];
  await show();
  expect(host.textContent).toContain("Waiting for internet");
  await press("You: First");
  expect(host.querySelector("[role=dialog]")?.textContent).toContain("This message is waiting");
  expect(host.textContent).not.toContain("Try again");
  await press("Delete");
  expect(env.waiting.cancel).toHaveBeenCalledWith("q1");
});

it("tries the same message again after it was refused", async () => {
  env.waiting.items = [row({ failed: true, canRetry: true, canCancel: false, canDiscard: true, words: "Not sent. You cannot write." })];
  await show();
  expect(host.textContent).toContain("Not sent");
  await press("You: First");
  await press("Try again");
  expect(env.waiting.retry).toHaveBeenCalledWith("q1");
});

it("shows a message without an answer as not sent, not while it is on its way", async () => {
  env.draft = { body: "Hi", error: "", busy: true, pendingPayload: { body: "Hi there" } };
  await show();
  expect(host.textContent).not.toContain("Hi there");
  env.draft = { ...env.draft, busy: false, error: "No connection" };
  await show();
  expect(host.textContent).toContain("Hi there");
  expect(host.textContent).toContain("Not sent");
});

it("tells once how many waiting messages were sent", async () => {
  await show();
  env.sends = [{ state: "queued" }];
  act(() => env.delivered!({ conversationId: "r" }));
  act(() => env.delivered!({ conversationId: "other" }));
  expect(env.say).not.toHaveBeenCalled();
  env.sends = [];
  act(() => env.delivered!({ conversationId: "r" }));
  expect(env.say.mock.calls).toEqual([[{ kind: "done", title: "2 waiting messages sent" }]]);
});

it("offers no Edit on a page without a message box", async () => {
  env.waiting.items = [row({})];
  for (const box of [true, false]) {
    await act(async () => root.render(createElement(WaitingMessages, { key: String(box), scope, box })));
    await act(async () => host.querySelector<HTMLElement>('[data-testid="chat-waiting"] [role="button"], [data-testid="chat-waiting"][role="button"]')!.click());
    expect(host.querySelector('[role="dialog"]')!.textContent!.includes("Edit")).toBe(box);
  }
});
