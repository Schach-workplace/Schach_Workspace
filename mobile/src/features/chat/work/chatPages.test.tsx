// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Message } from "../../shell/workspaceTypes";
import { openChatPage, useChatPage, useForgetChatPage } from "./chatPages";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
const Pages = ({ chat }: { chat: string }) => <p>{useChatPage(chat)?.page ?? "chat"}</p>;
/** As in the route: the chat is taken down while another page is in front. */
function Route({ chat, front }: { chat: string; front: boolean }) {
  useForgetChatPage(chat);
  return front ? <Pages chat={chat} /> : null;
}
const show = (chat: string, front = true) => act(async () => root.render(<Route key={chat} chat={chat} front={front} />));
beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

it("comes back with its chat after a task was opened from it", async () => {
  await show("a");
  await act(async () => void openChatPage({ page: "work" }));
  expect(host.textContent).toBe("work");
  await show("a", false);
  expect(openChatPage({ page: "work" })).toBe(false);
  await show("a");
  expect(host.textContent).toBe("work");
});

it("is gone when the person left the chat, and never shows over another chat", async () => {
  await show("a");
  await act(async () => void openChatPage({ page: "boards", conversationId: "a" }));
  await show("b");
  expect(host.textContent).toBe("chat");
  await show("a");
  expect(host.textContent).toBe("chat");
});

it("does not bring back a message that was being made into a task", async () => {
  await show("a");
  await act(async () => void openChatPage({ page: "make", message: { id: "m" } as Message, kind: "task" }));
  expect(host.textContent).toBe("make");
  await show("a", false);
  await show("a");
  expect(host.textContent).toBe("chat");
});
