// @vitest-environment happy-dom
// T045: captions, consent, display choices and transcripts on the native
// client, at parity with the web client.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  requests: [] as { path: string; method?: string; body?: any }[],
  respond: (_path: string, _method?: string, _body?: any): any => ({}),
  captions: new Set<(caption: any) => void>(),
  hints: new Set<(hint: any) => void>(),
  stored: new Map<string, string>(),
}));
vi.mock("./client", () => ({
  client: {
    generation: 1,
    request: async (path: string, method?: string, body?: unknown) => {
      env.requests.push({ path, method, body });
      return env.respond(path, method, body);
    },
  },
}));
vi.mock("./realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      onHint: (listener: any) => (env.hints.add(listener), () => env.hints.delete(listener)),
      onCaption: (listener: any) => (env.captions.add(listener), () => env.captions.delete(listener)),
    },
    release() {},
  }),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => env.stored.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void env.stored.set(key, value),
  deleteItemAsync: async (key: string) => void env.stored.delete(key),
}));
const flat = (style: any): any => (Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : (style ?? {}));
vi.mock("react-native", () => ({
  ScrollView: ({ children, accessibilityLabel, accessibilityRole, style }: any) =>
    createElement("div", { "aria-label": accessibilityLabel, role: accessibilityRole, "data-background": flat(style).backgroundColor }, children),
}));
vi.mock("./GluestackUI", () => ({
  TextInput: ({ value, onChangeText, accessibilityLabel }: any) =>
    createElement("textarea", { value, "aria-label": accessibilityLabel, onChange: (e: any) => onChangeText(e.target.value) }),
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children, accessibilityLabel, accessibilityLiveRegion, accessibilityLanguage, style }: any) =>
    createElement("span", { "aria-label": accessibilityLabel, "data-live": accessibilityLiveRegion, lang: accessibilityLanguage, "data-size": flat(style).fontSize }, children),
}));
vi.mock("./ConnectUI", () => ({
  Action: ({ title, onPress, disabled, accessibilityLabel }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel ?? title }, title),
}));

import { useCallCaptionsPanel } from "./CallCaptions";
import CallTranscripts from "./CallTranscripts";
import { captionDisplay } from "../../shared/communication/callCaptions";

const CAPTIONS = "/companies/c/calls/call/captions";
const session = (over = {}) => ({ id: "cap", callId: "call", conversationId: "room", state: "active", myConsent: "granted", version: 1, consentGranted: 1, retentionDays: 90, ...over });
const line = (sequence: number, text: string, language = "en") => ({ id: `s${sequence}`, sequence, revision: 1, speakerName: "Asha", language, text });
let status: any;
let container: HTMLElement;
let root: Root;

function Panel() {
  const captions = useCallCaptionsPanel("c", "call", "room");
  return createElement("div", {}, captions.panel, captions.controls);
}
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
async function render(element: ReactElement = createElement(Panel)) {
  await act(async () => root.render(element));
  await flush();
}
const button = (name: string) =>
  [...container.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")!.startsWith(name)) as HTMLButtonElement | undefined;
async function press(name: string) {
  const target = button(name);
  if (!target) throw new Error(`No button ${name}: ${container.innerHTML}`);
  await act(async () => target.click());
  await flush();
}
const sent = (path: string) => env.requests.filter((r) => r.path === path && r.method === "POST").map((r) => r.body);

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  env.requests.length = 0;
  status = { session: null, available: true, canStart: false, live: true, languages: ["hi", "en"], captions: [] };
  env.respond = () => status;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  captionDisplay.reset();
});

it("shows live captions with speaker and language and follows caption hints", async () => {
  status = { ...status, session: session(), captions: [line(1, "Good morning"), line(2, "नमस्ते", "hi")] };
  await render();
  expect(container.textContent).toContain("Asha: Good morning");
  expect(container.querySelector("[lang=hi]")!.getAttribute("aria-label")).toBe("Asha: नमस्ते");
  expect(container.querySelectorAll("[lang][data-live=polite]")).toHaveLength(0);
  status = { ...status, captions: [line(3, "Next item")] };
  await act(async () => env.captions.forEach((listener) => listener({ callId: "call", sequence: 3 })));
  await flush();
  expect(env.requests.at(-1)!.path).toBe(`${CAPTIONS}?after=2`);
  expect(container.textContent).toContain("Next item");
});

it("asks for consent without blocking, and withdraws", async () => {
  status = { ...status, session: session({ myConsent: "pending" }) };
  env.respond = (path, _method, body) => {
    if (path.endsWith("/consent")) status = { ...status, session: session({ myConsent: body.decision }) };
    return status;
  };
  await render();
  expect(container.textContent).toContain("you stay in the call");
  await press("Agree to captions");
  await press("Stop captioning me");
  expect(container.textContent).toContain("Your speech is not captioned.");
  expect(sent(`${CAPTIONS}/consent`)).toEqual([
    { sessionId: "cap", decision: "granted" },
    { sessionId: "cap", decision: "declined" },
  ]);
});

it("changes size, contrast and announcements, and remembers them", async () => {
  status = { ...status, session: session(), captions: [line(1, "One"), line(2, "Two")] };
  await render();
  await press("Caption text size: Medium");
  await press("Caption colors: Standard");
  await press("Read new captions aloud");
  expect(container.querySelector("[lang=en]")!.getAttribute("data-size")).toBe("28");
  expect(container.querySelector("[aria-label='Live captions']")!.getAttribute("data-background")).toBe("#000000");
  // Only the newest caption is announced.
  expect([...container.querySelectorAll("[lang=en]")].map((n) => n.getAttribute("data-live"))).toEqual(["none", "polite"]);
  expect(JSON.parse(env.stored.get("schach.captionDisplay")!)).toMatchObject({ size: "large", contrast: "high", announce: true });
  await press("Hide captions");
  expect(container.querySelector("[aria-label='Live captions']")).toBeNull();
});

it("lets the host choose a supported language and turn captions on and off", async () => {
  status = { ...status, canStart: true };
  env.respond = (path, method) => {
    if (path === CAPTIONS && method === "POST") status = { ...status, canStart: false, session: session({ canStop: true }) };
    return status;
  };
  await render();
  await press("Turn on captions");
  expect(sent(CAPTIONS)).toEqual([]);
  await press("Hindi");
  await press("Agree and turn on");
  expect(sent(CAPTIONS)).toEqual([{ retryKey: "key", language: "hi" }]);
  await press("Turn off captions");
  expect(sent(`${CAPTIONS}/stop`)).toEqual([{ sessionId: "cap" }]);
});

it("reads, corrects and deletes a transcript; withdrawn text stays hidden", async () => {
  const transcript = { id: "cap", callId: "call", startedAt: "2026-12-17T10:00:00Z", expiresAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), complete: true, canDelete: true };
  env.respond = (path) => {
    if (path.endsWith("/transcripts")) return { transcripts: [transcript] };
    if (path === "/companies/c/transcripts/cap")
      return {
        transcript,
        segments: [
          { segmentId: "s1", sequence: 1, revision: 4, speakerName: "Asha", startMs: 65000, text: "Bud jet", consentState: "granted", canCorrect: true },
          { segmentId: "s2", sequence: 2, revision: 1, speakerName: "Ben", text: "leaked", consentState: "withdrawn" },
        ],
      };
    if (path.endsWith("/caption-settings")) throw Object.assign(new Error("denied"), { status: 403 });
    return {};
  };
  await render(createElement(CallTranscripts, { company: "c", conversationId: "room" }));
  expect(container.textContent).not.toContain("in this company");
  await press("Open transcript from");
  expect(container.textContent).toContain("withdrew their consent");
  expect(container.textContent).not.toContain("leaked");
  await press("Correct what Asha said at 1:05");
  const input = container.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, "Budget");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Save correction");
  expect(sent("/companies/c/transcripts/cap/segments/s1/corrections")).toEqual([{ revision: 4, text: "Budget" }]);
  await press("Delete transcript");
  expect(env.requests.some((r) => r.method === "DELETE")).toBe(false);
  await press("Delete permanently");
  expect(env.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual(["/companies/c/transcripts/cap"]);
});

it("lists and opens every company transcript for an admin, and says reads are recorded", async () => {
  const row = { id: "cap_9", callId: "call", startedAt: "2026-12-17T10:00:00Z", complete: true, access: "admin", roomTitle: "Finance", meetingTitle: "Budget" };
  env.respond = (path) => {
    if (path === "/companies/c/transcripts") return { transcripts: [row] };
    if (path === "/companies/c/transcripts/cap_9") return { transcript: row, segments: [], next: 0 };
    if (path.endsWith("/caption-settings")) return { enabled: true, configured: true };
    return { transcripts: [] };
  };
  await render(createElement(CallTranscripts, { company: "c", conversationId: "room" }));
  await press("All company transcripts");
  await press("Open transcript of Budget from");
  expect(container.textContent).toContain("You read this as a company admin, and that is recorded.");
  expect(button("Delete transcript")).toBeUndefined();
});
