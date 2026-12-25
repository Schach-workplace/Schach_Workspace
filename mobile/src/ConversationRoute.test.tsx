// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ConversationRoute from "./app/chat/[id]";
const state = vi.hoisted(() => ({ focused: true, w: {} as any, params: {} as Record<string, string | undefined> }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: React.ReactNode }) =>
    createElement("div", {}, children),
  Text: ({ children }: { children: unknown }) =>
    createElement("span", {}, children as never),
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => state.params,
  useFocusEffect: (callback: () => void) => {
    const focused = state.focused;
    return useEffect(() => {
      if (focused) return callback();
    }, [callback, focused]);
  },
  Redirect: () => createElement("span", {}, "Redirect"),
  router: { replace: vi.fn() },
}));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => state.w }));
vi.mock("./features/chat/ConversationScreen", () => ({
  ConversationScreen: ({ messageId, recordId }: { messageId?: string; recordId?: string }) =>
    createElement("span", {}, `New chat page ${messageId ?? recordId ?? ""}`),
}));
vi.mock("./features/chat/offline/SavedChatScreen", () => ({
  SavedChatScreen: ({ id }: { id: string }) => createElement("span", {}, `Saved chat ${id}`),
}));
vi.mock("./features/shell/PageFrame", () => ({
  PageFrame: ({ children }: { children: React.ReactNode }) => createElement("main", {}, children),
}));
vi.mock("./ui/icons", () => ({ icons: {} }));
vi.mock("./ui/Loading", () => ({
  Loading: ({ label }: { label: string }) => createElement("span", {}, label),
}));
vi.mock("./ui/ScreenState", () => ({
  ScreenState: ({ title }: { title: string }) => createElement("span", {}, title),
}));
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.focused = true;
  state.params = { id: "chat-a", company: "company" };
  state.w = {
    session: { user: { id: "person" } },
    company: "company",
    foreground: true,
    selected: "chat-a",
    policyEpoch: 0,
    restoring: false,
    select: vi.fn(),
  };
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));
it("does not reopen a conversation after authorization clears its selection", async () => {
  await act(async () => root.render(createElement(ConversationRoute)));
  state.w = { ...state.w, selected: "", policyEpoch: 1 };
  await act(async () => root.render(createElement(ConversationRoute)));
  expect(state.w.select).not.toHaveBeenCalled();
});
it("does not let a retained unfocused route cancel another conversation", async () => {
  state.focused = false;
  state.w.selected = "chat-b";
  await act(async () => root.render(createElement(ConversationRoute)));
  expect(state.w.select).not.toHaveBeenCalled();
});
it.each([
  ["a chat", {}, "New chat page "],
  ["the message of an alert", { messageId: "m1" }, "New chat page m1"],
  ["an old address", { view: "old" }, "New chat page "],
  ["a record of the chat", { recordId: "r1" }, "New chat page r1"],
])("opens %s", async (_name, more, words) => {
  state.params = { ...state.params, ...more };
  await act(async () => root.render(createElement(ConversationRoute)));
  expect(host.textContent).toBe(words);
});
// D-SHELL-01: finding 46 of the phone tests
it("shows the saved chat until the access is checked, then the real one", async () => {
  state.w = { ...state.w, foreground: false, saved: { home: {} }, accessFailure: null };
  await act(async () => root.render(createElement(ConversationRoute)));
  expect(host.textContent).toBe("Saved chat chat-a");
  expect(state.w.select).not.toHaveBeenCalled();
  state.w = { ...state.w, foreground: true };
  await act(async () => root.render(createElement(ConversationRoute)));
  expect(host.textContent).toBe("New chat page ");
});
it.each([
  ["nothing is saved", { saved: null }],
  ["the server refused the access", { saved: { home: {} }, accessFailure: "denied" }],
])("shows no saved chat when %s", async (_name, now) => {
  state.w = { ...state.w, foreground: false, ...now };
  await act(async () => root.render(createElement(ConversationRoute)));
  expect(host.textContent).not.toContain("Saved chat");
});
