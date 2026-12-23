import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  os: "ios",
  client: { endpoint: "https://api.example.test", token: "secret-token", generation: 1 },
}));
const appState = vi.hoisted(() => ({ current: "active", listeners: new Set<(state: string) => void>() }));
vi.mock("react-native", () => ({
  Platform: { get OS() { return state.os; } },
  AppState: {
    get currentState() {
      return appState.current;
    },
    addEventListener(_: string, listener: (state: string) => void) {
      appState.listeners.add(listener);
      return { remove: () => appState.listeners.delete(listener) };
    },
  },
}));
vi.mock("./client", () => ({ client: state.client }));

import { acquireRealtime, onLiveConnection, probeRealtime, realtimeURL, resetRealtime } from "./realtime";
import { nativeClient } from "./clientInfo";

const sockets: { url: string; protocols: unknown; options: unknown }[] = [];
class FakeSocket {
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: (e: { code: number }) => void;
  onerror?: () => void;
  constructor(url: string, protocols?: unknown, options?: unknown) {
    sockets.push({ url, protocols, options });
  }
  send(_data?: string) {}
  close() {}
}

beforeEach(() => {
  sockets.length = 0;
  state.os = "ios";
  Object.assign(state.client, { endpoint: "https://api.example.test", token: "secret-token", generation: 1 });
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => {
  resetRealtime();
  vi.unstubAllGlobals();
});

it("opens one company socket with the bearer token in a header, never in the URL (T015)", () => {
  expect(realtimeURL("c 1")).toBe("wss://api.example.test/api/companies/c%201/connect/v2/stream");
  const a = acquireRealtime("c 1");
  const b = acquireRealtime("c 1");
  expect(a?.connection).toBe(b?.connection);
  expect(sockets).toHaveLength(1);
  expect(sockets[0].url).toBe("wss://api.example.test/api/companies/c%201/connect/v2/stream");
  expect(sockets[0].url).not.toContain("secret-token");
  expect(sockets[0].options).toEqual({
    headers: { Authorization: "Bearer secret-token", "X-Schach-Client": nativeClient },
  });
  a?.release();
  b?.release();
});

it("keys the socket by session generation and refuses without a session (T015)", () => {
  const first = acquireRealtime("c");
  state.client.generation = 2;
  state.client.token = "next-token";
  const second = acquireRealtime("c");
  expect(second?.connection).not.toBe(first?.connection);
  expect(sockets).toHaveLength(2);
  state.client.token = "";
  expect(acquireRealtime("c")).toBeNull();
  vi.stubGlobal("WebSocket", undefined);
  state.client.token = "t";
  expect(acquireRealtime("d")).toBeNull();
});

it("uses a plain browser socket on react-native-web (cookie session) (T015)", () => {
  state.os = "web";
  state.client.endpoint = "http://localhost:8080";
  acquireRealtime("c");
  expect(sockets[0].url).toBe(
    "ws://localhost:8080/api/companies/c/connect/v2/stream?" + new URLSearchParams({ client: nativeClient }),
  );
  expect(sockets[0].options).toBeUndefined();
});

it("probes v2 over HTTP with the bearer header and treats only 404 as unsupported (T015 fix)", async () => {
  const calls: [string, unknown][] = [];
  let status = 404;
  vi.stubGlobal("fetch", async (url: string, init: unknown) => {
    calls.push([url, init]);
    return { status };
  });
  expect(await probeRealtime("c", "secret-token")).toBe("unsupported");
  for (status of [426, 401, 503]) expect(await probeRealtime("c", "secret-token")).toBe("retry");
  expect(calls[0][0]).toBe("https://api.example.test/api/companies/c/connect/v2/stream");
  expect(calls[0][1]).toEqual({
    headers: { Authorization: "Bearer secret-token", "X-Schach-Client": nativeClient },
  });
  state.os = "web";
  await probeRealtime("c", "secret-token");
  expect(calls.at(-1)![1]).toEqual({ credentials: "include" });
});

// M2-T04, G-SHELL-C12: the connection strip follows the live connection.
describe("lost and back", () => {
  let open: FakeSocket[] = [];
  let heard: string[] = [];
  let stop = () => {};
  const hello = () => open.at(-1)!.onmessage!({ data: JSON.stringify({ v: 2, type: "hello" }) });
  const goTo = (now: string) => {
    appState.current = now;
    for (const listener of [...appState.listeners]) listener(now);
  };
  beforeEach(() => {
    vi.useFakeTimers();
    open = [];
    heard = [];
    appState.current = "active";
    vi.stubGlobal("WebSocket", class extends FakeSocket {
      constructor(url: string, protocols?: unknown, options?: unknown) {
        super(url, protocols, options);
        open.push(this);
      }
    });
    stop = onLiveConnection((now) => heard.push(now));
  });
  afterEach(() => {
    resetRealtime();
    stop();
    vi.useRealTimers();
  });

  it("tells once that it is lost, and that it is back", async () => {
    acquireRealtime("c");
    expect(heard).toEqual([]); // the first connection is no trouble
    hello();
    open[0].onclose!({ code: 1006 });
    expect(heard).toEqual(["lost"]);
    // A page that opens now hears it too.
    const late: string[] = [];
    onLiveConnection((now) => late.push(now))();
    expect(late).toEqual(["lost"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(open).toHaveLength(2);
    expect(heard).toEqual(["lost"]);
    hello();
    expect(heard).toEqual(["lost", "back"]);
  });

  it("says nothing when the app closes it: left page, sign-out or company switch", async () => {
    const lease = acquireRealtime("c");
    hello();
    lease?.release();
    await vi.advanceTimersByTimeAsync(1000);
    acquireRealtime("d");
    hello();
    resetRealtime();
    expect(heard).toEqual([]);
  });

  it("does not stay lost when the app closes a lost one", () => {
    acquireRealtime("c");
    hello();
    open[0].onclose!({ code: 1006 });
    resetRealtime();
    expect(heard).toEqual(["lost", "back"]);
  });

  it("says nothing about a break in the background, unless it is still there after the return", async () => {
    acquireRealtime("c");
    hello();
    goTo("background");
    open[0].onclose!({ code: 1006 });
    await vi.advanceTimersByTimeAsync(1000);
    hello();
    goTo("active");
    expect(heard).toEqual([]);

    goTo("background");
    open[1].onclose!({ code: 1006 });
    expect(heard).toEqual([]);
    goTo("active");
    expect(heard).toEqual(["lost"]);
  });
});

// T025: the device reports its presence from the app state on the shared socket.
it("reports foreground and background presence and stops following the app state on reset", () => {
  const sent: Record<string, unknown>[] = [];
  let socket: { onmessage?: (e: { data: string }) => void } | undefined;
  class PresenceSocket extends FakeSocket {
    constructor(url: string, protocols?: unknown, options?: unknown) {
      super(url, protocols, options);
      socket = this;
    }
    send(data?: string) {
      sent.push(JSON.parse(data ?? "{}"));
    }
  }
  vi.stubGlobal("WebSocket", PresenceSocket);
  appState.current = "active";
  const lease = acquireRealtime("company-a");
  expect(lease).not.toBeNull();
  socket!.onmessage!({ data: JSON.stringify({ v: 2, type: "hello" }) });
  expect(sent).toContainEqual({ type: "presence", activity: "active", dnd: false, inCall: false });
  for (const listener of [...appState.listeners]) listener("background");
  expect(sent.at(-1)).toEqual({ type: "presence", activity: "background", dnd: false, inCall: false });
  for (const listener of [...appState.listeners]) listener("active");
  expect(sent.at(-1)).toEqual({ type: "presence", activity: "active", dnd: false, inCall: false });
  resetRealtime();
  expect(appState.listeners.size).toBe(0);
});
