// @vitest-environment happy-dom
// C-CHAT-16: a row of the chat list.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NavSpace } from "../../../../../shared/communication/spaces";
import { clearAllDrafts, writeDraft } from "../../../conversationDrafts";
import type { ChatSummary } from "../logic/useChatList";
import { ChatRow, type ChatRowProps } from "./ChatRow";
import { chatRowInfo, listChats, type AnyChat } from "./chatRows";

vi.mock("../../../client", () => ({ client: { endpoint: "https://one.test", generation: 1 } }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({}) }));
vi.mock("expo-router", () => ({ useFocusEffect: () => {} }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => await vi.importActual("react-native-web"));

const scope = { serverOrigin: "https://one.test", companyId: "c", userId: "me" };
const people = [{ id: "me", name: "Asha Verma" }, { id: "u2", name: "Meera Iyer" }];
const spaces: NavSpace[] = [
  { id: "s1", name: "Tower", kind: "project", position: 0 },
  { id: "s2", name: "Buying", kind: "department", position: 1 },
];
const info = (chat: Partial<AnyChat>, summary?: Partial<ChatSummary>) =>
  chatRowInfo({ id: "a", title: "Site team", kind: "group", ...chat }, {
    people, me: "me", spaces, summary: summary && { conversationId: "a", unread: 0, ...summary },
  });

let root: Root;
let host: HTMLElement;
const show = (props: Partial<ChatRowProps> = {}) =>
  act(async () => root.render(<ChatRow chat={info({})} scope={scope} onPress={() => {}} {...props} />));
const words = () => host.textContent ?? "";
const icon = () => host.querySelector("[data-testid^='chat-mark'] [data-icon]")?.getAttribute("data-icon");
const spoken = () => host.querySelector('[data-testid="chat-row"]')?.getAttribute("aria-label");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearAllDrafts();
});

it("has no empty place without a time, and never says zero for a number that is not known", async () => {
  await show();
  expect(words()).toBe("Site teamGroup chat");
  expect(host.querySelector('[data-testid="chat-new"]')).toBeNull();
  expect(spoken()).toBe("Site team, Group chat");
  await show({ chat: info({}, { unread: 0 }) });
  expect(words()).not.toContain("0");
  await show({ chat: info({}, { unread: 3, latestSenderId: "u2", latestText: "The  slab\nis ready" }) });
  expect(words()).toBe("Site teamMeera: The slab is ready3 new");
  expect(spoken()).toBe("Site team, 3 new messages, Meera: The slab is ready");
  await show({ chat: info({}, { unread: 120 }), time: "10:42" });
  expect(words()).toContain("10:4299+ new");
});

it("shows Draft in front of the unsent text", async () => {
  await show({ chat: info({}, { latestSenderId: "me", latestText: "Yes" }) });
  expect(words()).toContain("You: Yes");
  await act(async () => writeDraft({ ...scope, conversationId: "a" }, { body: "I come at 9" }));
  expect(words()).toContain("Draft: I come at 9");
  expect(words()).not.toContain("You: Yes");
  await act(async () => writeDraft({ ...scope, conversationId: "a" }, { body: " " }));
  expect(words()).toContain("You: Yes");
});

it("has the right picture for a person, a group, a channel and a project", async () => {
  await show({ chat: info({ kind: "dm", title: "", peerId: "u2" }) });
  expect(words()).toContain("MI");
  expect(words()).toContain("Meera Iyer");
  await show();
  expect(icon()).toBe("people");
  await show({ chat: info({ spaceId: "s2" }) });
  expect(icon()).toBe("people");
  await show({ chat: info({ spaceId: "s1" }) });
  expect(icon()).toBe("place");
  await show({ chat: info({ kind: "channel" }) });
  expect(words()).toContain("#");
  await show({ chat: info({ kind: "channel", spaceId: "s1", icon: "🏗️" }) });
  expect(words()).toContain("🏗️");
  expect(words()).not.toContain("#");
});

it("puts new messages first, and keeps a chat with an unknown number under Unread", () => {
  const chats = [
    { id: "a", title: "A", kind: "dm" },
    { id: "b", title: "B", kind: "channel" },
    { id: "c", title: "C", kind: "group" },
  ];
  const known = new Map([["a", 0], ["c", 2]]);
  const unread = (id: string) => known.get(id);
  const ids = (filter: Parameters<typeof listChats>[1]) => listChats(chats, filter, unread).map(({ id }) => id);
  expect(ids("all")).toEqual(["c", "a", "b"]);
  expect(ids("unread")).toEqual(["c", "b"]);
  expect(ids("people")).toEqual(["a"]);
  expect(ids("groups")).toEqual(["c", "b"]);
});
