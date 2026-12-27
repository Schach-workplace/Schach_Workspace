// @vitest-environment happy-dom
// C-CALL-15: recordings: loading, empty, failed, no right, load more, delete. The cases of the old CallRecordings.test.tsx
// are here too.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RecordingsList, type RecordingsListProps } from "./RecordingsList";

type Hint = { kind: string; conversationId: string; eventKind?: string };
const env = vi.hoisted(() => ({
  requests: [] as { path: string; method?: string }[],
  respond: (_path: string, _method?: string): unknown => ({ recordings: [] }),
  hints: new Set<(hint: { kind: string; conversationId: string; eventKind?: string }) => void>(),
  save: vi.fn(),
  say: vi.fn(),
}));
vi.mock("../../chat/viewer/phoneFile", () => ({ FileGone: class extends Error {}, saveToPhone: env.save }));
vi.mock("../../../ui/Message", async (original) => ({ ...(await original<object>()), useMessage: () => env.say }));
vi.mock("../../../client", () => ({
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
vi.mock("../../../realtime", () => ({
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
vi.mock("../../../ui/VideoPlayer", () => ({
  VideoPlayer: ({ uri, headers, name }: { uri: string; headers?: Record<string, string>; name: string }) =>
    createElement("video", { "data-uri": uri, "data-auth": headers?.Authorization, "aria-label": name }),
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
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = new Date("2026-12-24T12:00:00Z");
const DAY = 86_400_000;
const row = (change: Record<string, unknown> = {}) => ({
  id: "rec-1",
  callId: "call-1",
  conversationId: "room",
  state: "ready",
  reason: "",
  requestedAt: "2026-12-17T10:00:00Z",
  canPlay: true,
  canDelete: false,
  mimeType: "video/mp4",
  expiresAt: new Date(NOW.getTime() + 30 * DAY - 1000).toISOString(),
  ...change,
});
const refuse = (status: number, message: string) => () => {
  throw Object.assign(new Error(message), { status });
};

let root: Root;
let host: HTMLDivElement;
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(500)));
const show = async (props: Partial<RecordingsListProps> = {}) => {
  await act(async () => root.render(<RecordingsList company="c" conversationId="room" {...props} />));
  await settle();
};
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const byLabel = (label: string) =>
  [...host.querySelectorAll<HTMLElement>('[role="button"]')].find(
    (one) => one.getAttribute("aria-label") === label || one.textContent === label,
  );
const press = async (found: HTMLElement | null | undefined, what: string) => {
  if (!found) throw new Error(`No ${what} in ${host.textContent}`);
  await act(async () => found.click());
  await settle();
};
const hint = async (change: Partial<Hint>) => {
  await act(async () => {
    for (const listener of [...env.hints])
      listener({ kind: "changed", conversationId: "room", eventKind: "call_recording_changed", ...change });
  });
  await settle();
};
const deletes = () => env.requests.filter(({ method }) => method === "DELETE").map(({ path }) => path);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  env.requests = [];
  env.respond = () => ({ recordings: [] });
  env.hints.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("says that it loads, then that there are none", async () => {
  let answer: (value: unknown) => void = () => undefined;
  env.respond = () => new Promise((resolve) => (answer = resolve));
  await show();
  expect(host.textContent).toContain("Loading recordings");
  await act(async () => answer({ recordings: [] }));
  await settle();
  expect(host.textContent).toContain("No recordings");
  expect(host.textContent).not.toContain("Loading recordings");
});

it("shows state, length and days left, and plays only through the protected address", async () => {
  env.respond = () => ({
    recordings: [
      row({ durationMs: 120_000 }),
      row({ id: "rec-2", state: "processing", canPlay: false, expiresAt: null, mimeType: "audio/mp4" }),
      row({ id: "rec-3", state: "failed", reason: "consent_declined", canPlay: false, expiresAt: null }),
    ],
  });
  await show();
  expect(env.requests[0].path).toBe("/companies/c/conversations/room/recordings");
  expect(byId("recording-rec-1")!.textContent).toContain("Video recording, 2 min, Deleted in 30 days");
  expect(byId("recording-rec-2")!.textContent).toContain("Voice recording, Processing");
  expect(byId("recording-rec-3")!.textContent).toMatch(/Failed[\s\S]*declined/);
  // Only what may be played is a button, and nobody may delete here
  expect(byId("recording-rec-2")!.getAttribute("role")).not.toBe("button");
  expect(byId("recording-more-rec-2")).toBeNull();
  await press(byId("recording-more-rec-1"), "More");
  expect(byId("recording-delete")).toBeNull();
  await press(host.querySelector<HTMLElement>('[role="dialog"] [aria-label="Close"]'), "Close");
  expect(host.querySelector("video")).toBeNull();
  await press(byId("recording-rec-1"), "row");
  const video = host.querySelector("video")!;
  expect(video.getAttribute("data-uri")).toBe("https://server/api/companies/c/recordings/rec-1/play");
  expect(video.getAttribute("data-auth")).toBe("Bearer session-token");
});

it("saves a recording under the name of its meeting and its day, and says when it did not work", async () => {
  env.respond = () => ({ recordings: [row({ meetingTitle: "Lift plan" })] });
  env.say.mockClear();
  env.save.mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(true);
  await show();
  await press(byId("recording-more-rec-1"), "More");
  expect(byId("recording-save")!.textContent).toContain("Deleted in 30 days");
  await press(byId("recording-save"), "Save");
  expect(env.save).toHaveBeenCalledWith({ path: "/companies/c/recordings/rec-1/play?download=1", name: "Lift plan 2026-12-17.mp4" });
  const failed = env.say.mock.lastCall![0];
  expect(failed).toMatchObject({ kind: "failed", title: "Recording not saved" });
  await act(async () => failed.action.onPress());
  await settle();
  expect(env.say.mock.lastCall![0]).toMatchObject({ kind: "done", title: "Recording saved" });
});

it("asks before it deletes, and only offers it to the person who may", async () => {
  let rows = [row({ canDelete: true }), row({ id: "rec-2" })];
  env.respond = (_path, method) => {
    if (method === "DELETE") rows = rows.slice(1);
    return { recordings: rows };
  };
  await show();
  await press(byId("recording-more-rec-2"), "More");
  expect(byId("recording-delete")).toBeNull();
  await press(host.querySelector<HTMLElement>('[role="dialog"] [aria-label="Close"]'), "Close");
  await press(byId("recording-more-rec-1"), "More");
  await press(byId("recording-delete"), "Delete");
  expect(host.textContent).toContain("Delete this recording?");
  expect(deletes()).toEqual([]);
  await press(byLabel("Delete recording"), "Delete recording");
  expect(deletes()).toEqual(["/companies/c/recordings/rec-1"]);
  expect(byId("recording-rec-1")).toBeNull();
  expect(byId("recording-rec-2")).not.toBeNull();
  expect(host.textContent).not.toContain("Delete this recording?");
});

it("keeps the question open and says why when it was not deleted", async () => {
  env.respond = (_path, method) => {
    if (method === "DELETE") throw Object.assign(new Error("No connection"), { status: 0 });
    return { recordings: [row({ canDelete: true })] };
  };
  await show();
  await press(byId("recording-more-rec-1"), "More");
  await press(byId("recording-delete"), "Delete");
  await press(byLabel("Delete recording"), "Delete recording");
  expect(host.textContent).toContain("Delete this recording?");
  expect(host.textContent).toContain("No internet. The recording was not deleted.");
});

it("reads the list again only when a call of this chat changes", async () => {
  await show();
  env.respond = () => ({ recordings: [row()] });
  await hint({ conversationId: "other" });
  expect(byId("recording-rec-1")).toBeNull();
  await hint({});
  expect(byId("recording-rec-1")).not.toBeNull();
});

it("tells the failures apart and tries again", async () => {
  env.respond = refuse(0, "No connection");
  await show();
  expect(host.textContent).toContain("Recordings need internet");
  env.respond = refuse(503, "Server unavailable.");
  await press(byLabel("Try again"), "Try again");
  expect(host.textContent).toContain("Recordings did not load");
  expect(host.textContent).toContain("Server unavailable.");
  env.respond = () => ({ recordings: [row()] });
  await press(byLabel("Try again"), "Try again");
  expect(byId("recording-rec-1")).not.toBeNull();
});

it("says so without the right", async () => {
  env.respond = refuse(403, "Forbidden");
  await show();
  expect(host.textContent).toContain("You cannot see these");
});

it("loads more, keeps the rows when a read fails, and clears everything when the access ends", async () => {
  env.respond = (path) =>
    path.includes("cursor=older")
      ? { recordings: [row(), row({ id: "rec-2", meetingTitle: "Older title" })] }
      : { recordings: [row({ meetingTitle: "Recent title" })], nextCursor: "older" };
  await show();
  await press(byId("recordings-load-more"), "Load more");
  expect(host.textContent).toContain("Recent title");
  expect(host.textContent).toContain("Older title");
  expect(host.querySelectorAll('[data-testid="recording-rec-1"]')).toHaveLength(1);
  expect(byId("recordings-load-more")).toBeNull();
  await press(byId("recording-rec-2"), "row");
  expect(host.querySelector("video")).not.toBeNull();
  env.respond = refuse(503, "Offline");
  await hint({ kind: "refetch_required" });
  expect(host.textContent).toContain("You see the last one.");
  expect(host.textContent).toContain("Older title");
  env.respond = refuse(403, "Forbidden");
  await hint({ kind: "refetch_required" });
  expect(host.textContent).not.toContain("Recent title");
  expect(host.textContent).not.toContain("Older title");
  expect(host.querySelector("video")).toBeNull();
});

it("lists the recordings of the company for an admin and says what was kept (T044)", async () => {
  env.respond = () => ({
    recordings: [
      row({ access: "admin", meetingTitle: "Budget review", durationMs: 120_000, keptUntil: "2026-12-17T10:05:00Z" }),
      row({ id: "rec-2" }),
    ],
  });
  await show({ conversationId: null });
  expect(env.requests[0].path).toBe("/companies/c/recordings");
  for (const words of [
    "All call recordings",
    "Budget review, Video recording, 2 min",
    "withdrew consent; the rest was deleted",
    "as a company admin",
    "company admins can play recordings",
    "Direct call",
  ])
    expect(host.textContent).toContain(words);
});

it("reads the recordings of one meeting date", async () => {
  await show({ occurrenceId: "date-1" });
  expect(env.requests[0].path).toBe("/companies/c/conversations/room/recordings?occurrenceId=date-1");
});

it("opens the recap of a call only where the page offers it (T046)", async () => {
  env.respond = () => ({ recordings: [row({ callId: "call-9" })] });
  const onRecap = vi.fn();
  await show({ conversationId: null, onRecap });
  await press(byId("recording-more-rec-1"), "More");
  expect(byId("recording-delete")).toBeNull();
  await press(byId("recording-recap"), "Recap");
  expect(onRecap).toHaveBeenCalledWith("call-9");
  await show();
  await press(byId("recording-more-rec-1"), "More");
  expect(byId("recording-save")).not.toBeNull();
  expect(byId("recording-recap")).toBeNull();
});
