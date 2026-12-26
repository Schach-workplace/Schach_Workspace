// @vitest-environment happy-dom
// C-CHAT-15: choosing chats, the tick for outside people, files that stay behind, and every refusal in words.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Message } from "../../shell/workspaceTypes";
import { ForwardScreen } from "./ForwardScreen";
import { whyNoForward } from "./forwardWords";

const env = vi.hoisted(() => ({ w: {} as any, say: vi.fn(), request: vi.fn(), key: 0 }));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.key}` }));
vi.mock("../../../client", () => ({ client: { request: env.request } }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../search/useOpenedRows", () => ({ chatWords: () => "" }));
vi.mock("../list/ChatMark", () => ({ ChatMark: () => null }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/Screen", () => ({
  Screen: ({ title, topBar, children, strip }: any) =>
    createElement("main", {}, createElement("h1", {}, title), topBar.subtitle, children, strip),
}));
vi.mock("../../../ui/icons", () => {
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
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
    FlatList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent }: any) =>
      createElement(
        "div", {}, ListHeaderComponent,
        data.length
          ? data.map((item: any, index: number) => createElement("article", { key: item.id }, renderItem({ item, index })))
          : ListEmptyComponent,
      ),
  };
});

const room = (id: string, title: string, more = {}) => ({
  id, title, kind: "group", public: false, archived: false, version: 1, forwarding: "deny", ...more,
});
const message: Message = {
  id: "m1", conversationId: "r", body: "Podium drawings, rev C", sequence: 1, revision: 1, removed: false,
  senderId: "aditi", mediaIds: ["f1"], replyToId: "", createdAt: "2026-12-24T06:00:00Z",
};
const allowed = { allowed: true, omittedAttachments: 0, sourceVisibility: "members" };
const onSent = vi.fn();
let answer: object;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  answer = allowed;
  env.request.mockImplementation(async (_path: string, method?: string) => (method === "POST" ? {} : answer));
  let clock = Date.parse("2026-12-24T08:00:00Z");
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  env.w = {
    company: "c", listMore: false, loadMoreConversations: vi.fn(),
    work: { me: { role: "member" }, people: [{ id: "dev", name: "Dev Kulkarni" }] },
    conversations: [
      room("r", "Here"),
      room("a", "Manufacturing"),
      room("b", "Site partners", { externalShared: true }),
      room("d", "", { kind: "dm", peerId: "dev" }),
      room("old", "Old project", { archived: true }),
      room("news", "Company news", { permissions: { post: false } }),
    ],
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const show = () =>
  act(async () =>
    root.render(
      <ForwardScreen conversation="r" messages={[message]} words="Podium drawings, rev C" onBack={vi.fn()} onSent={onSent} />,
    ),
  );
const press = (start: string) =>
  act(async () => {
    const found = host.querySelector<HTMLElement>(`[aria-label^="${start}"]`);
    if (!found) throw new Error(`Nothing says "${start}" in ${host.innerHTML}`);
    found.click();
  });
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

it("lists only the chats where this person may write", async () => {
  await show();
  const rows = [...host.querySelectorAll('[data-testid="forward-chat"]')].map((row) => row.getAttribute("aria-label"));
  expect(rows).toEqual(["Manufacturing", "Site partners, People outside the company can read this", "Dev Kulkarni"]);
  env.w = { ...env.w, work: { ...env.w.work, me: { role: "viewer" } } };
  await show();
  expect(host.textContent).toContain("No other chat");
});

it("sends to two chats and says so", async () => {
  await show();
  await press("Send");
  expect(env.say).toHaveBeenLastCalledWith({ kind: "missing", title: "Choose a chat first" });
  await press("Manufacturing");
  expect(host.textContent).toContain("1 chat chosen");
  await press("Dev Kulkarni");
  expect(host.textContent).toContain("2 chats chosen");
  await press("Send");
  expect(posts()).toHaveLength(2);
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "done", title: "Forwarded to 2 chats" }));
  expect(onSent).toHaveBeenCalledOnce();
});

it("needs a tick for a chat with outside people", async () => {
  await show();
  await press("Site partners");
  await press("Send");
  expect(posts()).toHaveLength(0);
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "missing", title: "Your tick is missing" }));
  await press("I want people outside the company to read this message");
  await press("Send");
  expect(posts()[0][2]).toMatchObject({ confirmExternal: true });
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Forwarded to Site partners" }));
});

it("counts the files that stay behind, before and after", async () => {
  answer = { ...allowed, omittedAttachments: 1 };
  await show();
  await press("Manufacturing");
  expect(host.textContent).toContain("1 file will not be forwarded");
  await press("Send");
  expect(env.say).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "Forwarded to Manufacturing", detail: "1 file was not forwarded" }),
  );
});

it("tells why a chat refuses, and takes it out of the choice", async () => {
  answer = { ...allowed, allowed: false, reason: "forwarding_not_allowed" };
  await show();
  await press("Manufacturing");
  expect(env.say).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: "refused", detail: "The owner of this chat does not allow forwarding." }),
  );
  expect(host.textContent).toContain("No chat chosen");
});

it("names the chat that failed, and tries it once more", async () => {
  await show();
  await press("Manufacturing");
  env.request.mockImplementationOnce(async () => {
    throw Object.assign(new Error("No answer."), { status: 0 });
  });
  await press("Send");
  const card = env.say.mock.lastCall![0];
  expect(card).toMatchObject({ kind: "failed", title: "Not forwarded to Manufacturing", detail: "Check your connection." });
  expect(onSent).not.toHaveBeenCalled();
  await act(async () => card.action.onPress());
  expect(onSent).toHaveBeenCalledOnce();
  const [first, second] = posts().map(([, , body]) => body.clientMessageId);
  expect(second).toBe(first);
});

it("explains itself before the page opens", () => {
  const messages = [message];
  expect(whyNoForward({ messages, offered: true, forwardable: true })).toBeNull();
  expect(whyNoForward({ messages, offered: true, forwardable: false })?.detail).toBe(
    "The owner of this chat does not allow forwarding.",
  );
  expect(whyNoForward({ messages, offered: false, forwardable: false })?.title).toBe("Forwarding does not work right now");
  const invitation = { ...message, format: "meeting-invitation" };
  expect(whyNoForward({ messages: [invitation], offered: true, forwardable: true })?.title).toBe(
    "An invitation cannot be forwarded",
  );
});
