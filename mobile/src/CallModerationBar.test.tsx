// @vitest-environment happy-dom
// T039 on mobile: in the call, a muted person sees why and turns their own
// microphone back on; it comes on only once the call provider allows it.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  request: vi.fn(),
  permissions: { canPublish: true, canPublishSources: [1] as number[] },
  participant: { setMicrophoneEnabled: vi.fn(async () => {}), setCameraEnabled: vi.fn(async () => {}) },
}));
vi.mock("@livekit/react-native", () => ({
  useLocalParticipantPermissions: () => h.permissions,
  useLocalParticipant: () => ({ localParticipant: h.participant }),
}));
vi.mock("./client", () => ({ NativeApiError: class extends Error {}, client: { request: h.request } }));
vi.mock("./realtime", () => ({ acquireRealtime: () => null }));
vi.mock("./GluestackUI", () => ({
  Text: ({ children }: any) => createElement("span", {}, children),
  Box: ({ children, accessibilityLabel }: any) => createElement("div", { "aria-label": accessibilityLabel }, children),
}));
vi.mock("./ConnectUI", () => ({ Action: ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title) }));
import { CallModerationBar } from "./CallModerationBar";

const view = (me: object) => ({ meetingId: "m", occurrenceId: "o", me: { role: "participant", ...me }, participants: [] });
let container: HTMLElement;
let root: ReturnType<typeof createRoot>;
const show = () => act(async () => root.render(createElement(CallModerationBar, { company: "co", meetingId: "m", occurrenceId: "o" })));
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  h.request.mockReset();
});
afterEach(() => act(async () => root.unmount()));

it("unmutes by the person's own press, once the provider allows it", async () => {
  h.request.mockImplementation((_path: string, method?: string) =>
    Promise.resolve(method === "POST" ? { changed: true, moderation: view({}) } : view({ audioMuted: true, canUnmute: true })),
  );
  await show();
  expect(container.textContent).toContain("The host muted you.");
  await act(async () => container.querySelector("button")!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m/occurrences/o/moderation", "POST", { action: "unmute_self" });
  expect(container.textContent).toBe("");
  expect(h.participant.setMicrophoneEnabled).not.toHaveBeenCalled();
  h.permissions = { canPublish: true, canPublishSources: [1, 2] };
  await show();
  expect(h.participant.setMicrophoneEnabled).toHaveBeenCalledExactlyOnceWith(true);
});

it("shows the audio lock without a button", async () => {
  h.request.mockResolvedValue(view({ audioMuted: true, canUnmute: false }));
  await show();
  expect(container.textContent).toContain("not allowed participants to unmute");
  expect(container.querySelector("button")).toBeNull();
});
