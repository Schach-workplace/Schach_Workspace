// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RealtimeConnection, type RealtimeSocket } from "../../shared/communication/realtime";

// T025: the conversation's live line on mobile, over a fake v2 socket.
class FakeSocket implements RealtimeSocket {
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  sent: Record<string, unknown>[] = [];
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {}
  server(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify({ v: 2, ...frame }) });
  }
  drop(code = 1006) {
    this.onclose?.({ code });
  }
}

const live = vi.hoisted(() => ({
  socket: null as FakeSocket | null,
  connection: null as RealtimeConnection | null,
  available: true,
}));
vi.mock("./realtime", () => ({
  acquireRealtime: () => (live.available && live.connection ? { connection: live.connection, release: () => {} } : null),
}));

import { ConversationActivity } from "./presence";
import { clearAllDrafts, writeDraft } from "./conversationDrafts";

const scope = { serverOrigin: "https://one.test", companyId: "c1", userId: "me", conversationId: "room" };
let root: Root | null = null;
let host: HTMLElement;

function mount(peerId?: string) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(createElement(ConversationActivity, { company: "c1", room: "room", draftScope: scope, names: { alex: "Alex" }, peerId }));
  });
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  live.connection?.close();
  live.connection = null;
  live.available = true;
  clearAllDrafts();
});

it("shows presence and typing for the open DM and sends typing from the draft", async () => {
  live.connection = new RealtimeConnection({
    open: () => {
      live.socket = new FakeSocket();
      return live.socket;
    },
  });
  live.socket!.server({ type: "hello" });
  mount("alex");
  await act(async () => {
    live.socket!.server({ type: "presence", snapshot: true, users: [{ userId: "alex", status: "away" }] });
    live.socket!.server({ type: "typing", conversationId: "room", userId: "alex", state: "start", ttlMs: 6000 });
  });
  expect(host.textContent).toBe("Alex · Away · Alex is typing…");
  expect(host.querySelector('[data-testid="conversation-typing-indicator"]')?.children).toHaveLength(3);
  await act(async () => {
    live.socket!.server({ type: "typing", conversationId: "room", userId: "alex", state: "stop" });
  });
  expect(host.textContent).toBe("Alex · Away");
  expect(host.querySelector('[data-testid="conversation-typing-indicator"]')).toBeNull();
  await act(async () => {
    writeDraft(scope, { body: "On my way" });
    writeDraft(scope, { body: "" });
  });
  expect(live.socket!.sent.filter((f) => f.type === "typing")).toEqual([
    { type: "typing", conversationId: "room", state: "start" },
    { type: "typing", conversationId: "room", state: "stop" },
  ]);
});

it("renders nothing without the v2 socket", () => {
  live.available = false;
  mount("alex");
  expect(host.textContent).toBe("");
});

it("hides the peer presence while the socket is not open, so a dropped connection never shows a stale status", async () => {
  live.connection = new RealtimeConnection({
    open: () => {
      live.socket = new FakeSocket();
      return live.socket;
    },
  });
  live.socket!.server({ type: "hello" });
  mount("alex");
  await act(async () => {
    live.socket!.server({ type: "presence", snapshot: true, users: [{ userId: "alex", status: "online" }] });
  });
  expect(host.textContent).toBe("Alex · Online");
  const first = live.socket!;
  await act(async () => {
    first.drop(1006);
  });
  expect(host.textContent).toBe("");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1100));
  });
  expect(live.socket).not.toBe(first);
  await act(async () => {
    live.socket!.server({ type: "hello" });
  });
  expect(host.textContent).toBe("");
  await act(async () => {
    live.socket!.server({ type: "presence", snapshot: true, users: [{ userId: "alex", status: "away" }] });
  });
  expect(host.textContent).toBe("Alex · Away");
  await act(async () => {
    live.socket!.server({ type: "presence", snapshot: true, users: [{ userId: "alex", status: "offline" }] });
  });
  expect(host.textContent).toBe("Alex · Offline");
});
