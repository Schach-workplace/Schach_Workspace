import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  os: "ios",
  client: { endpoint: "https://api.example.test", token: "secret-token", generation: 1 },
}));
vi.mock("react-native", () => ({ Platform: { get OS() { return state.os; } } }));
vi.mock("./client", () => ({ client: state.client }));

import { acquireRealtime, realtimeURL, resetRealtime } from "./realtime";

const sockets: { url: string; protocols: unknown; options: unknown }[] = [];
class FakeSocket {
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: (e: { code: number }) => void;
  onerror?: () => void;
  constructor(url: string, protocols?: unknown, options?: unknown) {
    sockets.push({ url, protocols, options });
  }
  send() {}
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
  expect(sockets[0].options).toEqual({ headers: { Authorization: "Bearer secret-token" } });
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
  expect(sockets[0].url).toBe("ws://localhost:8080/api/companies/c/connect/v2/stream");
  expect(sockets[0].options).toBeUndefined();
});
