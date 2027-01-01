// @vitest-environment happy-dom
// C-CALL-16: transcripts: correct, a withheld line, delete, the switch of the company. The two transcript cases of
// CallCaptions.test.tsx are here too.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TranscriptsList } from "./TranscriptsList";

const env = vi.hoisted(() => ({
  requests: [] as { path: string; method?: string; body?: unknown }[],
  respond: (_path: string, _method?: string, _body?: unknown): unknown => ({}),
  push: vi.fn(),
  hints: new Set<(hint: { kind: string; conversationId: string; eventKind?: string }) => void>(),
}));
vi.mock("../../../client", () => ({
  client: {
    generation: 1,
    request: async (path: string, method?: string, body?: unknown) => {
      env.requests.push({ path, method, body });
      return env.respond(path, method, body);
    },
  },
}));
vi.mock("../../../realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      onHint(listener: never) {
        env.hints.add(listener);
        return () => env.hints.delete(listener);
      },
    },
    release() {},
  }),
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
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
const refused = () => Object.assign(new Error("denied"), { status: 403 });
const transcript = {
  id: "cap",
  callId: "call",
  startedAt: "2026-12-17T10:00:00Z",
  expiresAt: new Date(NOW.getTime() + 5 * 86_400_000).toISOString(),
  complete: true,
  canDelete: true,
};
const first = { segmentId: "s1", sequence: 1, revision: 4, speakerName: "Asha", startMs: 65000, text: "Bud jet", consentState: "granted", canCorrect: true };
const second = { segmentId: "s2", sequence: 2, revision: 1, speakerName: "Ben", text: "leaked", consentState: "withdrawn", canCorrect: true };
/** A member: one transcript, no settings of the company. */
const member = (path: string): unknown => {
  if (path.endsWith("/transcripts")) return { transcripts: [transcript] };
  if (path === "/companies/c/transcripts/cap") return { transcript, segments: [first, second] };
  if (path.endsWith("/caption-settings")) throw refused();
  return {};
};

let root: Root;
let host: HTMLDivElement;
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(500)));
const show = async () => {
  await act(async () => root.render(<TranscriptsList company="c" conversationId="room" />));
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
const write = (words: string) =>
  act(async () => {
    const input = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, words);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const sent = (method: string) => env.requests.filter((one) => one.method === method);
const refresh = async () => {
  await act(async () => {
    for (const listener of [...env.hints]) listener({ kind: "refetch_required", conversationId: "room" });
  });
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  env.requests = [];
  env.respond = member;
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

it("reads a transcript and never shows a withdrawn line", async () => {
  await show();
  expect(byId("transcript-cap")!.textContent).toContain("Deleted in 5 days");
  await press(byId("transcript-cap"), "row");
  expect(host.textContent).toContain("Written by the computer, it can be wrong.");
  expect(byId("transcript-line-s1")!.textContent).toMatch(/Asha\s+1:05.*Bud jet/);
  expect(byId("transcript-line-s2")!.textContent).toContain("Not kept: this person withdrew their consent.");
  expect(host.textContent).not.toContain("leaked");
  expect(byLabel("Correct what Ben said at 0:00")).toBeUndefined();
});

it("corrects a line, but never with an empty text", async () => {
  await show();
  await press(byId("transcript-cap"), "row");
  await press(byLabel("Correct what Asha said at 1:05"), "Correct");
  expect(host.querySelector("textarea")!.value).toBe("Bud jet");
  await write("  ");
  await press(byId("transcript-save"), "Save");
  expect(sent("POST")).toEqual([]);
  expect(host.textContent).toContain("Write what was said.");
  await write("Budget");
  await press(byId("transcript-save"), "Save");
  expect(sent("POST")).toEqual([
    { path: "/companies/c/transcripts/cap/segments/s1/corrections", method: "POST", body: { revision: 4, text: "Budget" } },
  ]);
  expect(host.querySelector("textarea")).toBeNull();
});

it("keeps the typed text when somebody else was faster", async () => {
  env.respond = (path) => {
    if (path.endsWith("/corrections")) throw Object.assign(new Error("conflict"), { status: 409, code: "version_conflict" });
    return member(path);
  };
  await show();
  await press(byId("transcript-cap"), "row");
  await press(byLabel("Correct what Asha said at 1:05"), "Correct");
  await write("Budget");
  await press(byId("transcript-save"), "Save");
  expect(host.textContent).toContain("Someone changed this line first.");
  expect(host.querySelector("textarea")!.value).toBe("Budget");
});

it("asks before it deletes for everyone", async () => {
  await show();
  await press(byId("transcript-cap"), "row");
  await press(byId("transcript-delete"), "Delete for everyone");
  expect(sent("DELETE")).toEqual([]);
  env.respond = (path) => (path.endsWith("/transcripts") ? { transcripts: [] } : member(path));
  await press(byLabel("Delete transcript"), "Delete transcript");
  expect(sent("DELETE").map(({ path }) => path)).toEqual(["/companies/c/transcripts/cap"]);
  expect(byId("transcript-cap")).toBeNull();
  expect(host.textContent).toContain("No transcripts");
});

it("shows members nothing of the company", async () => {
  await show();
  expect(byId("transcripts-company")).toBeNull();
  expect(byId("transcripts-all")).toBeNull();
});

it("lets an admin switch captions and read every transcript, and says that it is recorded", async () => {
  const row = { ...transcript, id: "cap_9", canDelete: false, access: "admin", roomTitle: "Finance", meetingTitle: "Budget" };
  env.respond = (path, method, body) => {
    if (path === "/companies/c/transcripts") return { transcripts: [row] };
    if (path === "/companies/c/transcripts/cap_9") return { transcript: row, segments: [], next: 0 };
    if (path.endsWith("/caption-settings"))
      return { configured: true, enabled: method === "PUT" ? (body as { enabled: boolean }).enabled : true };
    return { transcripts: [] };
  };
  await show();
  const captions = () => host.querySelector<HTMLElement>('[role="switch"]')!;
  expect(captions().getAttribute("aria-checked")).toBe("true");
  await press(captions(), "switch");
  expect(sent("PUT")[0].body).toEqual({ enabled: false });
  expect(captions().getAttribute("aria-checked")).toBe("false");
  await press(byId("transcripts-all"), "All company transcripts");
  await press(byId("transcript-cap_9"), "row");
  expect(host.textContent).toContain("You read this as a company admin, and that is recorded.");
  expect(byId("transcript-delete")).toBeNull();
});

it("hides the switch where the server cannot write captions", async () => {
  env.respond = (path) => (path.endsWith("/caption-settings") ? { configured: false, enabled: false } : member(path));
  await show();
  expect(host.querySelector('[role="switch"]')).toBeNull();
  expect(byId("transcripts-all")).not.toBeNull();
});

it("has the switch for minutes only where the server knows it, and each switch keeps the other", async () => {
  const settings: Record<string, unknown> = { configured: true, enabled: true };
  env.respond = (path, method, body) => {
    if (!path.endsWith("/caption-settings")) return member(path);
    return method === "PUT" ? { configured: true, enabled: true, ...(body as object) } : settings;
  };
  await show();
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(1);
  expect(host.textContent).not.toContain("minutes");
  await act(async () => root.render(null));
  settings.minutesEnabled = false;
  await show();
  const both = () => [...host.querySelectorAll<HTMLElement>('[role="switch"]')];
  const states = () => both().map((one) => one.getAttribute("aria-checked"));
  expect(states()).toEqual(["true", "false"]);
  expect(host.textContent).toContain("Write minutes of every meeting");
  await press(both()[1], "switch of the minutes");
  expect(sent("PUT").at(-1)?.body).toEqual({ minutesEnabled: true });
  expect(states()).toEqual(["true", "true"]);
  // This answer does not name the minutes
  await press(both()[0], "switch of the captions");
  expect(sent("PUT").at(-1)?.body).toEqual({ enabled: false });
  expect(states()).toEqual(["false", "true"]);
});

it("clears the text at once when the access ends, but not when a read fails", async () => {
  await show();
  await press(byId("transcript-cap"), "row");
  env.respond = () => {
    throw Object.assign(new Error("Server unavailable."), { status: 503 });
  };
  await refresh();
  expect(host.textContent).toContain("Bud jet");
  env.respond = () => {
    throw refused();
  };
  await refresh();
  expect(host.textContent).not.toContain("Bud jet");
  expect(host.textContent).toContain("You cannot see these");
});

it("opens the recap of a call", async () => {
  await show();
  await press([...host.querySelectorAll<HTMLElement>('[role="button"]')].find((one) => one.textContent === "Recap"), "Recap");
  expect(env.push).toHaveBeenLastCalledWith({
    pathname: "/meeting/recap",
    params: { company: "c", call: expect.stringContaining("call"), chat: "room" },
  });
});

it("calls the minutes of a meeting by their name", async () => {
  env.respond = (path) =>
    path.endsWith("/transcripts") ? { transcripts: [{ ...transcript, purpose: "minutes" }] } : member(path);
  await show();
  expect(byId("transcript-cap")?.getAttribute("aria-label")).toContain("written record");
  const words = [...host.querySelectorAll<HTMLElement>('[role="button"]')].map((one) => one.textContent);
  expect(words).toContain("Minutes");
  expect(words).not.toContain("Recap");
  expect(host.textContent).toContain("Minutes can be read by everybody who took part.");
});
