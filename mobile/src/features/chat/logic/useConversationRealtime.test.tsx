// @vitest-environment happy-dom
// U-CHAT-03: live updates, and what happens without them.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POLL_MS, useConversationRealtime } from "./useConversationRealtime";
import type { OpenChat } from "./useSourceGuard";

const env = vi.hoisted(() => ({
  client: { endpoint: "https://fixture.test", token: "token", generation: 1 },
  lease: null as unknown,
  delivered: null as null | ((item: { companyId: string; conversationId: string }) => void),
}));
vi.mock("../../../client", () => ({ client: env.client }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => env.lease }));
vi.mock("../../../../../shared/communication/offline", () => ({
  offlineStore: {
    onDelivered: (listener: typeof env.delivered) => {
      env.delivered = listener;
      return () => {
        env.delivered = null;
      };
    },
  },
}));

class FakeSocket {
  static all: FakeSocket[] = [];
  onmessage?: (e: { data: string }) => void;
  onclose?: (e: { code: number }) => void;
  onerror?: () => void;
  closed = false;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  close() {
    this.closed = true;
  }
}
function fakeLease(status = "open", sync?: object) {
  const rooms = new Map<string, (hint: object) => void>();
  const statuses = new Set<(status: string) => void>();
  const syncs = new Set<(sync: object) => void>();
  const release = vi.fn();
  const listen = <T,>(set: Set<T>) => (listener: T) => {
    set.add(listener);
    return () => set.delete(listener);
  };
  env.lease = {
    release,
    connection: {
      status,
      sync,
      onSync: listen(syncs),
      onStatus: listen(statuses),
      subscribe: (id: string, listener: (hint: object) => void) => {
        rooms.set(id, listener);
        return () => rooms.delete(id);
      },
    },
  };
  return { rooms, statuses, syncs, release };
}

const CHAT: OpenChat = { company: "c", conversation: "chat", userId: "me", foreground: true };
const history = { reload: vi.fn(), refetch: vi.fn(), leave: vi.fn() };
const onReceipts = vi.fn();
let root: Root;
function Probe({ chat }: { chat: OpenChat }) {
  useConversationRealtime({ chat, history, onReceipts });
  return null;
}
const show = async (over: Partial<OpenChat> = {}) => {
  await act(async () => root.render(<Probe chat={{ ...CHAT, ...over }} />));
  vi.clearAllMocks();
};
const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("WebSocket", FakeSocket);
  FakeSocket.all = [];
  env.lease = null;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("reads the chat when it opens, and not in the background", async () => {
  fakeLease();
  await act(async () => root.render(<Probe chat={{ ...CHAT, foreground: false }} />));
  expect(history.reload).not.toHaveBeenCalled();
  await act(async () => root.render(<Probe chat={CHAT} />));
  expect(history.reload).toHaveBeenCalledOnce();
});

it("stays connected during a short absence, and reads once after the return", async () => {
  const live = fakeLease();
  await show();
  await act(async () => root.render(<Probe chat={{ ...CHAT, onScreen: false }} />));
  expect(history.leave).not.toHaveBeenCalled();
  expect(live.release).not.toHaveBeenCalled();
  expect(history.reload).not.toHaveBeenCalled();
  await act(async () => root.render(<Probe chat={{ ...CHAT, onScreen: true }} />));
  expect(history.reload).toHaveBeenCalledOnce();
});

it("asks every 15 seconds without a live connection, also who has seen what", async () => {
  await show();
  await wait(POLL_MS * 2);
  expect(history.reload).toHaveBeenCalledTimes(2);
  expect(onReceipts).toHaveBeenCalledTimes(2);
});

it("does not ask who has seen what while the live connection tells it, and asks again when it is lost", async () => {
  const live = fakeLease();
  await show();
  await wait(POLL_MS);
  expect(onReceipts).not.toHaveBeenCalled();
  await act(async () => live.statuses.forEach((tell) => tell("unavailable")));
  await wait(POLL_MS);
  expect(onReceipts).toHaveBeenCalledOnce();
});

it("reads after a sign of this chat, once for each change, and never for another chat", async () => {
  const live = fakeLease();
  await show();
  const tell = (hint: object) => act(async () => live.rooms.get("chat")!({ conversationId: "chat", ...hint }));
  await tell({ kind: "changed", eventSequence: 3 });
  await tell({ kind: "changed", eventSequence: 3 });
  await tell({ kind: "changed", eventSequence: 2 });
  await tell({ kind: "changed", conversationId: "other", eventSequence: 9 });
  await tell({ kind: "something" });
  expect(history.reload).toHaveBeenCalledOnce();
  await tell({ kind: "refetch_required" });
  expect(history.refetch).toHaveBeenCalledOnce();
});

it("follows what another phone of this person has read, and new receipts", async () => {
  const live = fakeLease("open", { readRevision: 1, receiptRevision: 1 });
  await show();
  const tell = (readRevision: number, receiptRevision: number) =>
    act(async () => live.syncs.forEach((listener) => listener({ readRevision, receiptRevision })));
  await tell(1, 1);
  expect([history.reload.mock.calls.length, onReceipts.mock.calls.length]).toEqual([0, 0]);
  await tell(2, 1);
  expect([history.reload.mock.calls.length, onReceipts.mock.calls.length]).toEqual([1, 0]);
  await tell(2, 2);
  expect([history.reload.mock.calls.length, onReceipts.mock.calls.length]).toEqual([1, 1]);
});

it("uses the stream of the chat when the server has no company socket, and connects again", async () => {
  const live = fakeLease("unavailable");
  await act(async () => root.render(<Probe chat={CHAT} />));
  expect(live.release).toHaveBeenCalledOnce();
  history.reload.mockClear();
  expect(FakeSocket.all.map((s) => s.url)).toEqual(["wss://fixture.test/api/companies/c/conversations/chat/stream"]);
  const [first] = FakeSocket.all;
  first.onmessage?.({ data: "no json" });
  first.onmessage?.({ data: JSON.stringify({ kind: "ready", conversationId: "chat" }) });
  expect(history.reload).toHaveBeenCalledOnce();
  first.onclose?.({ code: 1006 });
  expect(history.refetch).not.toHaveBeenCalled();
  await wait(2000);
  expect(FakeSocket.all).toHaveLength(2);
  // 1008: the server ended it because the rights changed.
  FakeSocket.all[1].onclose?.({ code: 1008 });
  expect(history.refetch).toHaveBeenCalledOnce();
});

it("reads when a waiting message of this chat was sent", async () => {
  await show();
  env.delivered!({ companyId: "c", conversationId: "other" });
  expect(history.reload).not.toHaveBeenCalled();
  env.delivered!({ companyId: "c", conversationId: "chat" });
  expect(history.reload).toHaveBeenCalledOnce();
});

it("lets go of everything when the chat closes", async () => {
  const live = fakeLease();
  await show();
  await act(async () => live.statuses.forEach((tell) => tell("unavailable")));
  await act(async () => root.render(null));
  expect(history.leave).toHaveBeenCalledOnce();
  expect(live.release).toHaveBeenCalledOnce();
  expect([live.rooms.size, live.syncs.size, live.statuses.size]).toEqual([0, 0, 0]);
  expect(FakeSocket.all.every((s) => s.closed)).toBe(true);
  FakeSocket.all[0].onclose?.({ code: 1006 });
  await wait(POLL_MS);
  expect(history.reload).not.toHaveBeenCalled();
  expect(FakeSocket.all).toHaveLength(1);
});
