// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  requests: [] as { path: string; method?: string }[],
  respond: (_path: string, _method?: string): any => ({ recordings: [] }),
  hints: new Set<(hint: { kind: string; conversationId: string; eventKind?: string }) => void>(),
}));
vi.mock("./client", () => ({
  client: {
    generation: 1,
    token: "session-token",
    endpoint: "https://server",
    request: async (path: string, method?: string) => {
      env.requests.push({ path, method });
      return env.respond(path, method);
    },
  },
}));
vi.mock("./realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      status: "open",
      onHint(listener: never) {
        env.hints.add(listener);
        return () => env.hints.delete(listener);
      },
    },
    release() {},
  }),
}));
vi.mock("./GluestackUI", () => ({
  Box: ({ children, accessibilityRole, accessibilityLabel }: any) =>
    createElement("div", { role: accessibilityRole, "aria-label": accessibilityLabel }, children),
  Text: ({ children, accessibilityRole }: any) => createElement("span", { role: accessibilityRole }, children),
}));
vi.mock("./ConnectUI", () => ({
  Action: ({ title, onPress, disabled, accessibilityLabel }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel ?? title }, title),
}));
vi.mock("./RecordingVideo", () => ({
  default: ({ uri, headers, name }: any) =>
    createElement("video", { "data-uri": uri, "data-auth": headers?.Authorization, "aria-label": name }),
}));

import CallRecordings from "./CallRecordings";

const day = 86_400_000;
const row = (overrides: Record<string, unknown>) => ({
  id: "rec-1",
  callId: "call-1",
  conversationId: "room",
  state: "ready",
  reason: "",
  requestedBy: "host",
  requestedAt: "2026-12-17T10:00:00Z",
  version: 3,
  myConsent: "granted",
  pendingUserIds: [],
  consentRequired: 2,
  consentGranted: 2,
  capturing: false,
  canStop: false,
  canPlay: true,
  canDelete: false,
  mimeType: "video/mp4",
  expiresAt: new Date(Date.now() + 30 * day - 1000).toISOString(),
  ...overrides,
});

let root: Root;
let container: HTMLDivElement;
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
async function press(label: string) {
  const found = button(label);
  if (!found) throw new Error(`Missing button ${label}: ${container.textContent}`);
  await act(async () => found.click());
  await flush();
}
async function render() {
  await act(async () => root.render(createElement(CallRecordings, { company: "c", conversationId: "room" })));
  await flush();
}

beforeEach(() => {
  env.requests = [];
  env.hints.clear();
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("lists recordings with their state and days until deletion and plays only through the authorized route", async () => {
  env.respond = () => ({
    recordings: [
      row({}),
      row({ id: "rec-2", state: "processing", canPlay: false, expiresAt: null, mimeType: "audio/mp4" }),
      row({ id: "rec-3", state: "failed", reason: "consent_declined", canPlay: false, expiresAt: null }),
    ],
  });
  await render();
  expect(env.requests[0].path).toBe("/companies/c/conversations/room/recordings");
  expect(container.textContent).toContain("Video recording");
  expect(container.textContent).toContain("Ready");
  expect(container.textContent).toContain("Deleted in 30 days");
  expect(container.textContent).toContain("Processing");
  expect(container.textContent).toContain("Failed");
  expect(container.textContent).toMatch(/declined/);
  // Only the playable one offers Play; nothing offers Delete without canDelete.
  expect(container.querySelectorAll("button[aria-label^='Play']")).toHaveLength(1);
  expect(container.querySelector("button[aria-label^='Delete']")).toBeNull();
  await press("Play video recording");
  const video = container.querySelector("video")!;
  expect(video.getAttribute("data-uri")).toBe("https://server/api/companies/c/recordings/rec-1/play");
  expect(video.getAttribute("data-auth")).toBe("Bearer session-token");
});

it("lets the host delete a finished recording after confirming", async () => {
  let rows = [row({ canDelete: true })];
  env.respond = (path, method) => {
    if (method === "DELETE") {
      rows = [];
      return { recording: row({ state: "deleted", canPlay: false }) };
    }
    return { recordings: rows };
  };
  await render();
  await press("Delete video recording");
  expect(env.requests.some((r) => r.method === "DELETE")).toBe(false);
  await press("Confirm delete");
  expect(env.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual(["/companies/c/recordings/rec-1"]);
  expect(container.textContent).not.toContain("Video recording");
});

it("re-reads the list when a recording of this room changes", async () => {
  let rows: unknown[] = [];
  env.respond = () => ({ recordings: rows });
  await render();
  expect(container.textContent).toBe("");
  rows = [row({})];
  await act(async () => {
    for (const listener of [...env.hints]) listener({ kind: "changed", conversationId: "other", eventKind: "call_recording_changed" });
  });
  await flush();
  expect(container.textContent).toBe("");
  await act(async () => {
    for (const listener of [...env.hints]) listener({ kind: "changed", conversationId: "room", eventKind: "call_recording_changed" });
  });
  await flush();
  expect(container.textContent).toContain("Video recording");
});

it("shows nothing on an older server and explains other failures", async () => {
  env.respond = () => {
    throw Object.assign(new Error("Not found."), { status: 404, code: "not_found" });
  };
  await render();
  expect(container.textContent).toBe("");
  env.respond = () => {
    throw Object.assign(new Error("Server unavailable."), { status: 503, code: "unavailable" });
  };
  await act(async () => root.unmount());
  root = createRoot(container);
  await render();
  expect(container.textContent).toContain("Could not load recordings");
  env.respond = () => ({ recordings: [row({})] });
  await press("Retry");
  expect(container.textContent).toContain("Video recording");
});

it("loads older recordings, retains labelled stale results, and removes them on denied access", async () => {
  env.respond = (path) => path.includes("cursor=older")
    ? { recordings: [row({ id: "rec-2", meetingTitle: "Older title" })] }
    : { recordings: [row({ meetingTitle: "Recent title" })], nextCursor: "older" };
  await render();
  await press("Load more recordings");
  expect(container.textContent).toContain("Recent title");
  expect(container.textContent).toContain("Older title");
  env.respond = () => { throw Object.assign(new Error("Offline"), { status: 503 }); };
  await act(async () => {
    for (const listener of [...env.hints]) listener({ kind: "refetch_required", conversationId: "room" });
  });
  await flush();
  expect(container.textContent).toContain("Showing the last loaded results");
  expect(container.textContent).toContain("Older title");
  env.respond = () => { throw Object.assign(new Error("Forbidden"), { status: 403 }); };
  await press("Retry");
  expect(container.textContent).not.toContain("Recent title");
  expect(container.textContent).not.toContain("Older title");
});

// Fix round 1: company admins see every recording of the company.
it("lists the company's recordings for an admin and says what was kept (T044)", async () => {
  env.respond = (path) =>
    path === "/companies/c1/recordings"
      ? { recordings: [row({ access: "admin", meetingTitle: "Budget review", durationMs: 120000, keptUntil: "2026-12-17T10:05:00Z" })] }
      : { recordings: [] };
  const host = document.createElement("div");
  const admin = createRoot(host);
  await act(async () => admin.render(createElement(CallRecordings, { company: "c1", conversationId: null })));
  expect(env.requests.some((r) => r.path === "/companies/c1/recordings")).toBe(true);
  for (const text of [/All call recordings/, /Budget review/, /2 min/, /withdrew consent; the rest was deleted/, /as a company admin/, /company admins can play recordings/])
    expect(host.textContent).toMatch(text);
  await act(async () => admin.unmount());
});

it("opens a call's meeting recaps from the company list only when asked to (T046)", async () => {
  env.respond = () => ({ recordings: [row({ id: "rec-9", callId: "call-9", access: "admin", meetingTitle: "Budget review" })] });
  const opened: string[] = [];
  await act(async () => root.render(createElement(CallRecordings, { company: "c1", conversationId: null, onRecap: (id: string) => opened.push(id) })));
  await flush();
  await press("Meeting recaps of this video recording");
  expect(opened).toEqual(["call-9"]);
  await act(async () => root.render(createElement(CallRecordings, { company: "c1", conversationId: "room" })));
  await flush();
  expect(container.textContent).not.toContain("Recaps");
});
